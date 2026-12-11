const {
  UUID_PATTERN,
  callSupabaseRpc,
  getOrCreateParticipant,
  hasSameOrigin,
  logServerFailure,
  sendJson,
  setNoStoreHeaders,
} = require('./_lib/voter-session');

module.exports = async function voterContext(req, res) {
  setNoStoreHeaders(res);
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return sendJson(res, 405, { error: 'method_not_allowed' });
  }
  if (!hasSameOrigin(req)) return sendJson(res, 403, { error: 'origin_not_allowed' });

  let assemblyId = '';
  try {
    assemblyId = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`).searchParams.get('assembly') || '';
  } catch {
    return sendJson(res, 400, { error: 'invalid_assembly' });
  }
  if (!UUID_PATTERN.test(assemblyId)) return sendJson(res, 400, { error: 'invalid_assembly' });

  try {
    const { participantId } = getOrCreateParticipant(req, res);
    const context = await callSupabaseRpc('get_anonymous_voter_context', {
      p_assembly_id: assemblyId,
      p_participant_id: participantId,
    });
    if (!context || typeof context !== 'object' || typeof context.status !== 'string') {
      return sendJson(res, 502, { error: 'invalid_database_response' });
    }
    if (context.status === 'rate_limited') {
      return sendJson(res, 429, context);
    }
    return sendJson(res, 200, context);
  } catch (error) {
    logServerFailure('voter-context', error);
    return sendJson(res, 503, { error: 'voting_temporarily_unavailable' });
  }
};
