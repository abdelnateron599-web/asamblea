const assert = require('node:assert/strict');
const test = require('node:test');
const voterContext = require('./voter-context');
const submitVote = require('./submit-vote');
const { classifyServerFailure, readJsonBody } = require('./_lib/voter-session');

const assemblyId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const questionId = '11111111-1111-4111-8111-111111111111';
const optionId = '22222222-2222-4222-8222-222222222222';
const requestId = '33333333-3333-4333-8333-333333333333';

test('classifies backend failures without returning sensitive details', () => {
  assert.equal(classifyServerFailure(new Error('SERVER_DATABASE_CONFIGURATION_MISSING')), 'supabase_server_config_missing');
  assert.equal(classifyServerFailure(new Error('DATABASE_REQUEST_FAILED_401')), 'supabase_http_401');
  assert.equal(classifyServerFailure(new Error('DATABASE_REQUEST_FAILED_404')), 'supabase_http_404');
  assert.equal(classifyServerFailure(new Error('DATABASE_REQUEST_FAILED_401 service-role-secret')), 'internal_error');
});

function configureServer() {
  process.env.SUPABASE_URL = 'https://isolated-project.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'synthetic-service-role-secret';
  process.env.VOTER_COOKIE_SECRET = '0123456789abcdef0123456789abcdef';
}

function request(method, url, headers = {}, body = undefined) {
  return { method, url, headers, body, socket: {} };
}

function response() {
  return {
    statusCode: 0,
    headers: {},
    body: '',
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
    end(body = '') { this.body = body; },
  };
}

function parseBody(res) {
  return JSON.parse(res.body);
}

test('issues a signed HttpOnly cookie once and reuses the same identity', async () => {
  configureServer();
  const rpcPayloads = [];
  global.fetch = async (url, init) => {
    rpcPayloads.push({ url: String(url), payload: JSON.parse(init.body) });
    return { ok: true, status: 200, text: async () => JSON.stringify({ status: 'ready' }) };
  };

  const first = response();
  await voterContext(request('GET', `/api/voter-context?assembly=${assemblyId}`, {
    host: 'vote.example.test', origin: 'https://vote.example.test', 'x-forwarded-proto': 'https',
  }), first);
  assert.equal(first.statusCode, 200);
  assert.equal(parseBody(first).status, 'ready');
  const setCookie = first.headers['set-cookie'];
  assert.match(setCookie, /^__Host-zathcor-voter=/);
  assert.match(setCookie, /; Path=\//);
  assert.match(setCookie, /; HttpOnly/);
  assert.match(setCookie, /; Secure/);
  assert.match(setCookie, /; SameSite=Lax/);
  const cookiePair = setCookie.split(';', 1)[0];

  const second = response();
  await voterContext(request('GET', `/api/voter-context?assembly=${assemblyId}`, {
    host: 'vote.example.test', origin: 'https://vote.example.test', 'x-forwarded-proto': 'https', cookie: cookiePair,
  }), second);
  assert.equal(second.statusCode, 200);
  assert.equal(second.headers['set-cookie'], undefined);
  assert.equal(rpcPayloads.length, 2);
  assert.equal(rpcPayloads[0].url, 'https://isolated-project.supabase.co/rest/v1/rpc/get_anonymous_voter_context');
  assert.equal(rpcPayloads[0].payload.p_participant_id, rpcPayloads[1].payload.p_participant_id);
});

test('rejects cross-origin vote submission before calling Supabase', async () => {
  configureServer();
  let called = false;
  global.fetch = async () => { called = true; throw new Error('must not call'); };
  const res = response();
  await submitVote(request('POST', '/api/submit-vote', {
    host: 'vote.example.test', origin: 'https://attacker.example.test', 'x-forwarded-proto': 'https',
    'content-type': 'application/json',
  }, { p_question_id: questionId, p_option_id: optionId, p_request_id: requestId }), res);
  assert.equal(res.statusCode, 403);
  assert.equal(called, false);
});

test('rejects an altered or missing signed cookie', async () => {
  configureServer();
  const res = response();
  await submitVote(request('POST', '/api/submit-vote', {
    host: 'vote.example.test', origin: 'https://vote.example.test', 'x-forwarded-proto': 'https',
    'content-type': 'application/json', cookie: '__Host-zathcor-voter=not-a-valid-signature',
  }, { p_question_id: questionId, p_option_id: optionId, p_request_id: requestId }), res);
  assert.equal(res.statusCode, 401);
  assert.equal(parseBody(res).error, 'voter_session_required');
});

test('enforces the request-size cap after Vercel has parsed the JSON body', async () => {
  await assert.rejects(readJsonBody({ body: { padding: 'x'.repeat(8_192) } }), /BODY_TOO_LARGE/);
});

test('submits only validated identifiers to the server-side RPC with the service key', async () => {
  configureServer();
  let rpcUrl = '';
  let rpcPayload;
  let authorization = '';
  global.fetch = async (url, init) => {
    rpcUrl = String(url);
    rpcPayload = JSON.parse(init.body);
    authorization = init.headers.Authorization;
    return { ok: true, status: 200, text: async () => JSON.stringify({ status: 'accepted' }) };
  };
  const cookieResponse = response();
  await voterContext(request('GET', `/api/voter-context?assembly=${assemblyId}`, {
    host: 'vote.example.test', origin: 'https://vote.example.test', 'x-forwarded-proto': 'https',
  }), cookieResponse);
  const cookiePair = cookieResponse.headers['set-cookie'].split(';', 1)[0];

  const res = response();
  await submitVote(request('POST', '/api/submit-vote', {
    host: 'vote.example.test', origin: 'https://vote.example.test', 'x-forwarded-proto': 'https',
    'content-type': 'application/json', cookie: cookiePair,
  }, { p_question_id: questionId, p_option_id: optionId, p_request_id: requestId }), res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(parseBody(res), { status: 'accepted' });
  assert.equal(rpcUrl, 'https://isolated-project.supabase.co/rest/v1/rpc/submit_anonymous_ballot');
  assert.equal(rpcPayload.p_question_id, questionId);
  assert.equal(rpcPayload.p_option_id, optionId);
  assert.equal(rpcPayload.p_request_id, requestId);
  assert.match(rpcPayload.p_participant_id, /^[\da-f-]{36}$/i);
  assert.equal(authorization, 'Bearer synthetic-service-role-secret');
  assert.doesNotMatch(res.body, /synthetic-service-role-secret/);
});
