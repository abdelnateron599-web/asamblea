import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter, Trend } from 'k6/metrics';

const approval = __ENV.ASAMBLEA_LOAD_APPROVAL;
if (approval !== 'SYNTHETIC_ISOLATED_PROJECT_ONLY') {
  throw new Error('Set ASAMBLEA_LOAD_APPROVAL only after authorizing a disposable synthetic Supabase project.');
}

const baseUrl = (__ENV.SUPABASE_URL || '').replace(/\/$/, '');
const projectRef = __ENV.ASAMBLEA_ISOLATED_PROJECT_REF || '';
const apiKey = __ENV.SUPABASE_ANON_KEY || '';
const codesFile = __ENV.K6_CODES_FILE || '';
const runUuid = __ENV.K6_RUN_UUID || '';
const users = Number(__ENV.K6_USERS || 500);
const profileSeconds = Number(__ENV.K6_PROFILE_SECONDS || 0);
const duplicateMode = __ENV.K6_DUPLICATE_MODE || 'none';
const sendMode = __ENV.K6_SEND_MODE || 'flow';
const acceptedVotes = new Counter('accepted_votes');
const unexpectedVotes = new Counter('unexpected_vote_statuses');
const submitLatency = new Trend('vote_confirmation_duration', true);
const burstStartOffset = new Trend('burst_start_offset_ms');

if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(baseUrl)
  || baseUrl.split('/')[2].split('.')[0] !== projectRef
  || !apiKey || !codesFile
  || !/^\w{8}-\w{4}-[1-8]\w{3}-[89abAB]\w{3}-\w{12}$/.test(runUuid)
  || ![500, 750, 1000].includes(users)
  || ![0, 10, 15, 30].includes(profileSeconds)
  || !['flow', 'burst'].includes(sendMode)
  || (sendMode === 'burst' && profileSeconds !== 0)
  || !['none', 'same-request', 'same-code'].includes(duplicateMode)) {
  throw new Error('Target, project ref, run UUID, code file, user count, timing profile, or duplicate mode is invalid.');
}

const codes = JSON.parse(open(codesFile));
const requiredCodes = duplicateMode === 'none' ? users : 1;
if (!Array.isArray(codes) || codes.length < requiredCodes
  || codes.slice(0, requiredCodes).some((code) => typeof code !== 'string' || !/^[A-Z0-9]{20,32}$/.test(code))) {
  throw new Error(`The synthetic code file must contain at least ${requiredCodes} unique, valid codes.`);
}
if (duplicateMode === 'none' && new Set(codes.slice(0, users)).size !== users) {
  throw new Error('Each voter must have a different synthetic code.');
}

const requestPrefix = runUuid.slice(0, 24);
function requestIdForVu(vu) {
  if (duplicateMode === 'same-request') return `${requestPrefix}000000000001`;
  return `${requestPrefix}${vu.toString(16).padStart(12, '0')}`;
}

export const options = {
  scenarios: {
    voters: sendMode === 'burst'
      ? {
          executor: 'constant-arrival-rate',
          rate: users,
          timeUnit: '1s',
          duration: '1s',
          preAllocatedVUs: users,
          maxVUs: users,
        }
      : {
          executor: 'per-vu-iterations',
          vus: users,
          iterations: 1,
          maxDuration: '3m',
        },
  },
  thresholds: {
    vote_confirmation_duration: ['p(95)<2000', 'p(99)<5000'],
    http_req_failed: ['rate<0.01'],
    accepted_votes: [duplicateMode === 'none' ? `count==${users}` : 'count==1'],
    unexpected_vote_statuses: ['count==0'],
    ...(sendMode === 'burst' ? {
      dropped_iterations: ['count==0'],
      burst_start_offset_ms: ['max<1000'],
    } : {}),
  },
};

const params = {
  headers: {
    apikey: apiKey,
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
    Accept: 'application/json',
    'Cache-Control': 'no-store',
  },
  timeout: '20s',
  tags: { test: 'synthetic-voting' },
};

export function setup() {
  if (sendMode !== 'burst') return { questionId: null, optionId: null, burstStartAt: null };

  const context = http.post(
    `${baseUrl}/rest/v1/rpc/get_voter_context`,
    JSON.stringify({ p_access_code: codes[0] }),
    params,
  );
  const contextData = context.json();
  if (context.status !== 200 || contextData?.status !== 'ready' || contextData?.question?.estado !== 'activa') {
    throw new Error('Burst preflight failed: no active question was returned for a synthetic code.');
  }
  const question = contextData.question;
  const optionId = __ENV.K6_OPTION_ID;
  if (!question.opciones.some((option) => option.id === optionId)) {
    throw new Error('Burst preflight failed: K6_OPTION_ID is not an allowed option.');
  }
  return { questionId: question.id, optionId, burstStartAt: Date.now() };
}

export default function (setupData) {
  const vuIndex = __VU - 1;
  const accessCode = duplicateMode === 'none' ? codes[vuIndex] : codes[0];
  let contextData;
  if (sendMode === 'burst') {
    contextData = { question: { id: setupData.questionId, opciones: [{ id: setupData.optionId }] } };
    burstStartOffset.add(Date.now() - setupData.burstStartAt);
  } else {
    const context = http.post(
      `${baseUrl}/rest/v1/rpc/get_voter_context`,
      JSON.stringify({ p_access_code: accessCode }),
      params,
    );
    try {
      contextData = context.json();
    } catch {
      unexpectedVotes.add(1, { stage: 'context' });
      return;
    }
    if (!check(context, {
      'context HTTP 200': (r) => r.status === 200,
      'credential receives open question': () => contextData?.status === 'ready' && contextData?.question?.estado === 'activa',
    })) {
      unexpectedVotes.add(1, { stage: 'context' });
      return;
    }
  }

  const question = contextData.question;
  const optionId = sendMode === 'burst' ? setupData.optionId : __ENV.K6_OPTION_ID;
  if (!question.opciones.some((option) => option.id === optionId)) {
    unexpectedVotes.add(1, { stage: 'option' });
    return;
  }
  if (profileSeconds > 0 && users > 1) sleep((vuIndex / (users - 1)) * profileSeconds);

  const startedAt = Date.now();
  const result = http.post(
    `${baseUrl}/rest/v1/rpc/submit_secret_ballot`,
    JSON.stringify({
      p_access_code: accessCode,
      p_question_id: question.id,
      p_option_id: optionId,
      p_request_id: requestIdForVu(__VU),
    }),
    params,
  );
  submitLatency.add(Date.now() - startedAt);

  let voteData;
  try {
    voteData = result.json();
  } catch {
    unexpectedVotes.add(1, { stage: 'vote' });
    return;
  }
  const status = voteData?.status;
  if (status === 'accepted') acceptedVotes.add(1);
  const allowed = duplicateMode === 'none'
    ? status === 'accepted'
    : duplicateMode === 'same-request'
      ? status === 'accepted' || status === 'already_confirmed'
      : status === 'accepted' || status === 'already_voted';
  if (!check(result, {
    'vote RPC HTTP 200': (r) => r.status === 200,
    'vote result matches test mode': () => allowed,
  })) unexpectedVotes.add(1, { stage: 'vote' });
}
