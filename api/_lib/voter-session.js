const { createHmac, randomUUID, timingSafeEqual } = require('node:crypto');

const COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 7;
const UUID_PATTERN = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

function getSigningSecret() {
  const secret = process.env.VOTER_COOKIE_SECRET || '';
  if (Buffer.byteLength(secret, 'utf8') < 32) throw new Error('VOTER_COOKIE_SECRET is not configured');
  return secret;
}

function isSecureRequest(req) {
  const forwarded = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return forwarded === 'https' || Boolean(req.socket?.encrypted);
}

function cookieName(req) {
  return isSecureRequest(req) ? '__Host-zathcor-voter' : 'zathcor-voter';
}

function signParticipantId(participantId) {
  return createHmac('sha256', getSigningSecret()).update(participantId, 'utf8').digest('base64url');
}

function getCookieValue(req, name) {
  const header = String(req.headers.cookie || '');
  for (const item of header.split(';')) {
    const separator = item.indexOf('=');
    if (separator < 0 || item.slice(0, separator).trim() !== name) continue;
    return item.slice(separator + 1).trim();
  }
  return '';
}

function verifyParticipantCookie(req) {
  const value = getCookieValue(req, cookieName(req));
  const separator = value.lastIndexOf('.');
  if (separator < 0) return null;
  const participantId = value.slice(0, separator);
  const suppliedSignature = value.slice(separator + 1);
  if (!UUID_PATTERN.test(participantId) || !/^[\da-zA-Z_-]{43}$/.test(suppliedSignature)) return null;
  const expectedSignature = signParticipantId(participantId);
  const supplied = Buffer.from(suppliedSignature);
  const expected = Buffer.from(expectedSignature);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected) ? participantId : null;
}

function setParticipantCookie(req, res, participantId) {
  const secure = isSecureRequest(req);
  const name = cookieName(req);
  const value = `${participantId}.${signParticipantId(participantId)}`;
  const attributes = [
    `${name}=${value}`,
    'Path=/',
    `Max-Age=${COOKIE_MAX_AGE_SECONDS}`,
    'HttpOnly',
    'SameSite=Lax',
  ];
  if (secure) attributes.push('Secure');
  res.setHeader('Set-Cookie', attributes.join('; '));
}

function getOrCreateParticipant(req, res) {
  const existing = verifyParticipantCookie(req);
  if (existing) return { participantId: existing, created: false };
  const participantId = randomUUID();
  setParticipantCookie(req, res, participantId);
  return { participantId, created: true };
}

function setNoStoreHeaders(res) {
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Vary', 'Cookie');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
}

function sendJson(res, statusCode, body) {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

function hasSameOrigin(req, required = false) {
  const originHeader = req.headers.origin;
  if (!originHeader) return !required;
  const host = String(req.headers.host || '').toLowerCase();
  try {
    const origin = new URL(originHeader);
    if (origin.host.toLowerCase() !== host) return false;
    const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
    if (forwardedProto && origin.protocol !== `${forwardedProto}:`) return false;
    return ['http:', 'https:'].includes(origin.protocol);
  } catch {
    return false;
  }
}

async function readJsonBody(req, maxBytes = 8_192) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    if (Buffer.byteLength(JSON.stringify(req.body), 'utf8') > maxBytes) throw new Error('BODY_TOO_LARGE');
    return req.body;
  }
  if (typeof req.body === 'string') {
    if (Buffer.byteLength(req.body, 'utf8') > maxBytes) throw new Error('BODY_TOO_LARGE');
    return JSON.parse(req.body);
  }
  if (Buffer.isBuffer(req.body)) {
    if (req.body.byteLength > maxBytes) throw new Error('BODY_TOO_LARGE');
    return JSON.parse(req.body.toString('utf8'));
  }

  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > maxBytes) throw new Error('BODY_TOO_LARGE');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function callSupabaseRpc(functionName, payload) {
  const supabaseUrl = process.env.SUPABASE_URL || '';
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!supabaseUrl || !serviceRoleKey) throw new Error('SERVER_DATABASE_CONFIGURATION_MISSING');
  const base = new URL(supabaseUrl);
  const localHost = ['localhost', '127.0.0.1', '::1'].includes(base.hostname);
  if ((localHost && base.protocol !== 'http:')
    || (!localHost && (base.protocol !== 'https:' || !/^[a-z0-9-]+\.supabase\.co$/i.test(base.hostname)))
    || base.pathname !== '/' || base.search || base.hash) {
    throw new Error('SERVER_DATABASE_CONFIGURATION_INVALID');
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6_000);
  try {
    const response = await fetch(`${base.origin}/rest/v1/rpc/${functionName}`, {
      method: 'POST',
      cache: 'no-store',
      signal: controller.signal,
      headers: {
        apikey: serviceRoleKey,
        Authorization: `Bearer ${serviceRoleKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'Cache-Control': 'no-store',
      },
      body: JSON.stringify(payload),
    });
    const responseText = await response.text();
    let data;
    try {
      data = responseText ? JSON.parse(responseText) : null;
    } catch {
      throw new Error('DATABASE_INVALID_RESPONSE');
    }
    if (!response.ok) throw new Error(`DATABASE_REQUEST_FAILED_${response.status}`);
    return data;
  } finally {
    clearTimeout(timeout);
  }
}

function classifyServerFailure(error) {
  const message = String(error?.message || '');
  if (message === 'VOTER_COOKIE_SECRET is not configured') return 'cookie_secret_missing';
  if (message === 'SERVER_DATABASE_CONFIGURATION_MISSING') return 'supabase_server_config_missing';
  if (message === 'SERVER_DATABASE_CONFIGURATION_INVALID') return 'supabase_url_invalid';
  if (message === 'DATABASE_INVALID_RESPONSE') return 'supabase_invalid_response';
  const httpStatus = message.match(/^DATABASE_REQUEST_FAILED_(\d{3})$/);
  if (httpStatus) return `supabase_http_${httpStatus[1]}`;
  if (error?.name === 'AbortError') return 'supabase_timeout';
  if (error instanceof TypeError) return 'supabase_network_error';
  return 'internal_error';
}

function logServerFailure(route, error) {
  console.error(`[${route}] ${classifyServerFailure(error)}`);
}

module.exports = {
  classifyServerFailure,
  UUID_PATTERN,
  callSupabaseRpc,
  getOrCreateParticipant,
  hasSameOrigin,
  logServerFailure,
  readJsonBody,
  sendJson,
  setNoStoreHeaders,
  verifyParticipantCookie,
};
