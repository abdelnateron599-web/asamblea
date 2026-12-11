const {
  UUID_PATTERN,
  callSupabaseRpc,
  hasSameOrigin,
  logServerFailure,
  readJsonBody,
  sendJson,
  setNoStoreHeaders,
  verifyParticipantCookie,
} = require('./_lib/voter-session');

module.exports = async function submitVote(req, res) {
  setNoStoreHeaders(res);
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return sendJson(res, 405, { error: 'method_not_allowed' });
  }
  if (!hasSameOrigin(req, true)) return sendJson(res, 403, { error: 'origin_not_allowed' });
  if (!String(req.headers['content-type'] || '').toLowerCase().startsWith('application/json')) {
    return sendJson(res, 415, { error: 'content_type_not_supported' });
  }

  let participantId;
  let payload;
  try {
    participantId = verifyParticipantCookie(req);
    if (!participantId) return sendJson(res, 401, { error: 'voter_session_required' });
    payload = await readJsonBody(req);
  } catch (error) {
    return sendJson(res, error?.message === 'BODY_TOO_LARGE' ? 413 : 400, { error: 'invalid_request' });
  }

  const questionId = payload?.p_question_id;
  const optionId = payload?.p_option_id;
  const requestId = payload?.p_request_id;
  if (![questionId, optionId, requestId].every((value) => typeof value === 'string' && UUID_PATTERN.test(value))) {
    return sendJson(res, 400, { error: 'invalid_request' });
  }

  try {
    const result = await callSupabaseRpc('submit_anonymous_ballot', {
      p_participant_id: participantId,
      p_question_id: questionId,
      p_option_id: optionId,
      p_request_id: requestId,
    });
    if (!result || typeof result !== 'object' || typeof result.status !== 'string') {
      return sendJson(res, 502, { error: 'invalid_database_response' });
    }
    if (result.status === 'rate_limited') return sendJson(res, 429, result);
    return sendJson(res, 200, result);
  } catch (error) {
    logServerFailure('submit-vote', error);
    return sendJson(res, 503, { error: 'voting_temporarily_unavailable' });
  }
};
