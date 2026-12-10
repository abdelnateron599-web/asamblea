import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter, Trend } from 'k6/metrics';
import exec from 'k6/execution';
import { parseHttpUrl, resolveHttpUrl } from './k6-url.js';

const approval = __ENV.ASAMBLEA_LOAD_APPROVAL || '';
const projectRef = __ENV.ASAMBLEA_ISOLATED_PROJECT_REF || '';
const fixturesFile = __ENV.K6_FIXTURES_FILE || '../.load-test-artifacts/fixtures.json';
const webUrl = __ENV.K6_WEB_URL || '';
const authorizedWebHost = (__ENV.ASAMBLEA_AUTHORIZED_WEB_HOST || '').toLowerCase();
const webApproval = __ENV.ASAMBLEA_WEB_LOAD_APPROVAL || '';
const questionKey = __ENV.K6_QUESTION_KEY || '';
const routeChunkPaths = (__ENV.K6_ENTRY_ROUTE_CHUNKS || '').split(',').map((path) => path.trim()).filter(Boolean);
const runUuid = __ENV.K6_RUN_UUID || '';
const users = Number(__ENV.K6_USERS || 500);
const profileSeconds = Number(__ENV.K6_PROFILE_SECONDS || 0);
const duplicateMode = __ENV.K6_DUPLICATE_MODE || 'none';
const sendMode = __ENV.K6_SEND_MODE || 'flow';
const contextErrors = new Counter('voter_context_errors');
const acceptedVotes = new Counter('accepted_votes');
const duplicateVotes = new Counter('duplicate_votes');
const unexpectedVotes = new Counter('unexpected_vote_statuses');
const applicationEntryErrors = new Counter('application_entry_errors');
const appEntryDuration = new Trend('application_entry_duration', true);
const voterContextDuration = new Trend('voter_context_duration', true);
const submitLatency = new Trend('vote_confirmation_duration', true);
const burstStartOffset = new Trend('burst_start_offset_ms');

let databaseTarget;
let webTarget;
const fixtureData = JSON.parse(open(fixturesFile));
const fixtureQuestion = fixtureData.questions?.[questionKey];
const expectedQuestionId = __ENV.K6_EXPECTED_QUESTION_ID || fixtureQuestion?.questionId || '';
const optionIdForTest = __ENV.K6_OPTION_ID || fixtureQuestion?.optionIds?.[0] || '';
try {
  webTarget = parseHttpUrl(webUrl);
  databaseTarget = parseHttpUrl(__ENV.SUPABASE_URL || '');
} catch {
  throw new Error('SUPABASE_URL y K6_WEB_URL deben ser URLs válidas para destinos locales aislados o staging autorizados.');
}
const localDatabase = ['localhost', '127.0.0.1', '[::1]'].includes(databaseTarget.hostname);
const localWeb = ['localhost', '127.0.0.1', '[::1]'].includes(webTarget.hostname);
let assemblyId = fixtureData.assemblyId || '';
const assemblyParam = webTarget.search.match(/[?&]assembly=([^&]*)/);
const routeAssemblyId = assemblyParam ? decodeURIComponent(assemblyParam[1]) : '';
if (!assemblyId) assemblyId = routeAssemblyId;
if (routeAssemblyId !== assemblyId) throw new Error('K6_WEB_URL debe incluir la asamblea sintética del manifiesto como parámetro assembly.');

if (fixtureData.version !== 2 || fixtureData.target?.projectRef !== projectRef
  || (localDatabase && (approval !== 'LOCAL_ISOLATED_STACK_ONLY' || projectRef !== 'local' || databaseTarget.protocol !== 'http:'))
  || (!localDatabase && (databaseTarget.protocol !== 'https:' || databaseTarget.hostname !== `${projectRef}.supabase.co`
    || approval !== 'SYNTHETIC_ISOLATED_PROJECT_ONLY' || __ENV.ASAMBLEA_CONFIRM_ISOLATED_DB !== 'YES_ISOLATED_ONLY'))
  || (localWeb && (webApproval !== 'LOCAL_TEST_APP_ONLY' || webTarget.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(authorizedWebHost.split(':')[0])))
  || (!localWeb && (webTarget.protocol !== 'https:' || webTarget.host.toLowerCase() !== authorizedWebHost
    || webApproval !== 'AUTHORIZED_VERCEL_STAGING_ONLY'))
  || webTarget.pathname !== '/attendee' || webTarget.host.toLowerCase() !== authorizedWebHost
  || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(assemblyId)
  || !questionKey || !fixtureQuestion || !expectedQuestionId || !optionIdForTest
  || !/^[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89abAB][\da-f]{3}-[\da-f]{12}$/i.test(runUuid)
  || ![50, 100, 250, 500, 750, 1000].includes(users)
  || ![0, 10, 15, 30, 1800].includes(profileSeconds)
  || !['flow', 'burst', 'soak'].includes(sendMode)
  || !['none', 'same-request', 'same-identity'].includes(duplicateMode)
  || (sendMode === 'burst' && (profileSeconds !== 0 || users !== 500))
  || (sendMode === 'soak' && profileSeconds !== 1800)
  || (duplicateMode !== 'none' && users > 100)
  || routeChunkPaths.length === 0
  || routeChunkPaths.some((path) => !/^\/chunk-[A-Z0-9]+\.js$/.test(path))) {
  throw new Error('Database/web target, approvals, version-2 fixture, question, route chunks, run UUID, size, timing, or duplicate mode is invalid.');
}

const voterContextUrl = `${webTarget.origin}/api/voter-context?assembly=${encodeURIComponent(assemblyId)}`;
const submitVoteUrl = `${webTarget.origin}/api/submit-vote`;
const requestPrefix = runUuid.slice(0, 24);
function requestIdForIteration(iterationIndex) {
  if (duplicateMode === 'same-request') return runUuid;
  return `${requestPrefix}${(iterationIndex + 1).toString(16).padStart(12, '0')}`;
}

function sameOriginAssets(html) {
  const assets = new Set();
  const tagPattern = /<(?:script|link)\b[^>]*>/gi;
  let tagMatch;
  while ((tagMatch = tagPattern.exec(html)) !== null) {
    const attribute = tagMatch[0].match(/\b(?:src|href)\s*=\s*["']([^"']+)["']/i);
    if (!attribute) continue;
    try {
      const asset = parseHttpUrl(resolveHttpUrl(attribute[1], webTarget.href));
      if (asset.origin === webTarget.origin && asset.protocol === webTarget.protocol) assets.add(asset.href);
    } catch { /* Ignore malformed optional links. */ }
  }
  return [...assets];
}

function validAsset(response, url) {
  if (response.status !== 200 || !response.body) return false;
  const path = parseHttpUrl(url).pathname.toLowerCase();
  const type = String(response.headers['Content-Type'] || '').toLowerCase();
  if (path.endsWith('.js')) return /javascript|ecmascript/.test(type);
  if (path.endsWith('.css')) return type.includes('text/css');
  if (/\.(svg|png|jpe?g|webp|gif)$/.test(path)) return type.startsWith('image/');
  if (/\.woff2?$/.test(path)) return type.startsWith('font/') || type.includes('woff');
  return true;
}

function loadApplicationEntry() {
  const startedAt = Date.now();
  const page = http.get(webUrl, {
    headers: { Accept: 'text/html,application/xhtml+xml' },
    timeout: '20s',
    tags: { test: 'synthetic-app-entry' },
  });
  const shellOk = check(page, {
    'attendee route returns HTTP 200': (response) => response.status === 200,
    'attendee route serves the Angular application shell': (response) => /<app-root\b/i.test(response.body || ''),
  });
  if (!shellOk) {
    applicationEntryErrors.add(1);
    appEntryDuration.add(Date.now() - startedAt);
    return false;
  }

  const assets = sameOriginAssets(page.body || '');
  if (assets.length === 0) {
    applicationEntryErrors.add(1);
    appEntryDuration.add(Date.now() - startedAt);
    return false;
  }
  const responses = http.batch(assets.map((url) => ({ method: 'GET', url, params: { timeout: '20s', tags: { test: 'synthetic-app-assets' } } })));
  let allAssetsOk = responses.length === assets.length && responses.every((response, index) => validAsset(response, assets[index]));
  check(responses, {
    'app shell scripts and styles return HTTP 200 with matching content types': (results) => results.length === assets.length
      && results.every((response, index) => validAsset(response, assets[index])),
  });

  const routeUrls = routeChunkPaths.map((path) => resolveHttpUrl(path, `${webTarget.origin}/`));
  const routeResponses = http.batch(routeUrls.map((url) => ({ method: 'GET', url, params: { timeout: '20s', tags: { test: 'synthetic-attendee-route' } } })));
  const routeOk = routeResponses.length === routeUrls.length
    && routeResponses.every((response, index) => validAsset(response, routeUrls[index]));
  check(routeResponses, {
    'attendee lazy route chunks return HTTP 200 JavaScript': (results) => results.length === routeUrls.length
      && results.every((response, index) => validAsset(response, routeUrls[index])),
  });
  allAssetsOk = allAssetsOk && routeOk;
  appEntryDuration.add(Date.now() - startedAt);
  if (!allAssetsOk) applicationEntryErrors.add(1);
  return allAssetsOk;
}

export const options = {
  summaryTrendStats: ['avg', 'min', 'med', 'max', 'p(90)', 'p(95)', 'p(99)'],
  scenarios: {
    voters: sendMode === 'burst'
      ? {
          executor: 'constant-arrival-rate',
          rate: users,
          timeUnit: '1s',
          duration: '999ms',
          preAllocatedVUs: users,
          maxVUs: users,
        }
      : sendMode === 'soak'
        ? { executor: 'constant-vus', vus: users, duration: '1800s', gracefulStop: '30s' }
        : {
            executor: 'per-vu-iterations',
            vus: users,
            iterations: 1,
            maxDuration: `${Math.max(180, profileSeconds + 120)}s`,
          },
  },
  thresholds: {
    ...(sendMode !== 'soak' ? { vote_confirmation_duration: ['p(95)<2000', 'p(99)<5000'] } : {}),
    http_req_failed: ['rate==0'],
    ...(sendMode !== 'soak' ? { accepted_votes: [duplicateMode === 'none' ? `count==${users}` : 'count==1'] } : {}),
    unexpected_vote_statuses: ['count==0'],
    voter_context_errors: ['count==0'],
    application_entry_errors: ['count==0'],
    ...(sendMode === 'burst' ? {
      dropped_iterations: ['count==0'],
      burst_start_offset_ms: ['p(95)<2000', 'max<3000'],
    } : {}),
  },
};

function originParams(testName) {
  return {
    headers: { Accept: 'application/json', Origin: webTarget.origin, 'Cache-Control': 'no-store' },
    timeout: '20s',
    tags: { test: testName },
  };
}

function getVoterContext() {
  const startedAt = Date.now();
  const response = http.get(voterContextUrl, originParams('voter-context'));
  voterContextDuration.add(Date.now() - startedAt);
  let context;
  try { context = response.json(); } catch { context = null; }
  const ok = check(response, {
    'voter context HTTP 200': (r) => r.status === 200,
    'cookie identity receives the expected open synthetic question': () => context?.status === 'ready'
      && context?.question?.estado === 'activa' && context?.question?.id === expectedQuestionId,
  });
  if (!ok) contextErrors.add(1);
  return ok ? context : null;
}

function submitBallot(iterationIndex, requestId) {
  const startedAt = Date.now();
  const response = http.post(submitVoteUrl, JSON.stringify({
    p_question_id: expectedQuestionId,
    p_option_id: optionIdForTest,
    p_request_id: requestId,
  }), {
    headers: { ...originParams('synthetic-voting').headers, 'Content-Type': 'application/json' },
    timeout: '20s',
    responseCallback: duplicateMode === 'same-identity' ? http.expectedStatuses(200, 429) : undefined,
    tags: { test: 'synthetic-voting' },
  });
  submitLatency.add(Date.now() - startedAt);
  let result;
  try { result = response.json(); } catch { result = null; }
  const status = result?.status;
  if (status === 'accepted') acceptedVotes.add(1);
  if (status === 'already_confirmed' || status === 'already_voted') duplicateVotes.add(1);
  const allowed = duplicateMode === 'none'
    ? status === 'accepted'
    : duplicateMode === 'same-request'
      ? status === 'accepted' || status === 'already_confirmed'
      : status === 'accepted' || status === 'already_voted' || status === 'rate_limited';
  if (!check(response, {
    'vote endpoint returns an expected status': (r) => r.status === 200 || (duplicateMode === 'same-identity' && r.status === 429),
    'database result matches this test mode': () => allowed,
  })) unexpectedVotes.add(1);
}

function installIdentity(cookie) {
  if (!cookie) throw new Error('The duplicate test requires one server-issued signed voter cookie.');
  http.cookieJar().set(webTarget.href, cookie.name, cookie.value, { path: '/', secure: cookie.secure });
}

export function setup() {
  if (sendMode === 'burst') {
    const params = originParams('burst-voter-contexts');
    const responses = http.batch(Array.from({ length: users }, () => ({ method: 'GET', url: voterContextUrl, params })));
    const cookies = [];
    let allContextsReady = responses.length === users;
    for (const response of responses) {
      let context;
      try { context = response.json(); } catch { context = null; }
      const setCookie = String(response.headers['Set-Cookie'] || response.headers['set-cookie'] || '');
      const pair = setCookie.split(';', 1)[0];
      const separator = pair.indexOf('=');
      const valid = response.status === 200 && context?.status === 'ready'
        && context?.question?.estado === 'activa' && context?.question?.id === expectedQuestionId
        && separator > 0;
      if (!valid) allContextsReady = false;
      if (separator > 0) cookies.push({
        name: pair.slice(0, separator),
        value: pair.slice(separator + 1),
        secure: pair.startsWith('__Host-'),
      });
    }
    if (!allContextsReady || cookies.length !== users || new Set(cookies.map((cookie) => cookie.value)).size !== users) {
      throw new Error(`Burst preflight failed: expected ${users} unique server-issued identities for the active isolated question.`);
    }
    return { cookies, burstStartAt: Date.now() };
  }
  if (duplicateMode === 'none') return {};
  const response = http.get(voterContextUrl, originParams('duplicate-test-identity'));
  let context;
  try { context = response.json(); } catch { context = null; }
  if (response.status !== 200 || context?.status !== 'ready' || context?.question?.id !== expectedQuestionId) {
    throw new Error('Duplicate test preflight failed: isolated assembly must have the selected question open.');
  }
  const setCookie = String(response.headers['Set-Cookie'] || response.headers['set-cookie'] || '');
  const pair = setCookie.split(';', 1)[0];
  const separator = pair.indexOf('=');
  if (separator < 1) throw new Error('Context API did not issue its signed anonymous cookie.');
  return { cookie: { name: pair.slice(0, separator), value: pair.slice(separator + 1), secure: pair.startsWith('__Host-') } };
}

export default function (setupData) {
  if (sendMode === 'soak') {
    const context = getVoterContext();
    if (!context) unexpectedVotes.add(1, { stage: 'soak-context' });
    sleep(30);
    return;
  }

  const iterationIndex = sendMode === 'burst' ? exec.scenario.iterationInTest : __VU - 1;
  if (!Number.isInteger(iterationIndex) || iterationIndex < 0 || iterationIndex >= users) {
    unexpectedVotes.add(1, { stage: 'iteration' });
    return;
  }
  if (sendMode === 'burst') {
    installIdentity(setupData.cookies[iterationIndex]);
    burstStartOffset.add(Date.now() - setupData.burstStartAt);
    submitBallot(iterationIndex, requestIdForIteration(iterationIndex));
    return;
  }
  if (duplicateMode !== 'none') installIdentity(setupData.cookie);
  if (!loadApplicationEntry()) return;

  if (duplicateMode === 'none') {
    const context = getVoterContext();
    if (!context) return;
    if (profileSeconds > 0 && users > 1) sleep((iterationIndex / (users - 1)) * profileSeconds);
  }
  submitBallot(iterationIndex, requestIdForIteration(iterationIndex));
}

export function handleSummary(data) {
  const summaryFile = __ENV.K6_SUMMARY_FILE || '.load-test-artifacts/k6-summary.json';
  const report = {
    metadata: {
      recordedAt: new Date().toISOString(),
      projectRef,
      assemblyId,
      questionKey,
      questionId: expectedQuestionId,
      users,
      sendMode,
      profileSeconds,
      duplicateMode,
      webHost: webTarget.host,
      k6Version: __ENV.K6_VERSION || 'see runner output',
      generator: __ENV.K6_GENERATOR || 'local',
    },
    data,
  };
  return { [summaryFile]: JSON.stringify(report, null, 2) };
}
