import http from 'k6/http';
import { check } from 'k6';
import { Counter, Trend } from 'k6/metrics';
import { parseHttpUrl, resolveHttpUrl } from './k6-url.js';

const approval = __ENV.ASAMBLEA_QR_LOAD_APPROVAL;
const entryUrl = __ENV.K6_ENTRY_URL || '';
const authorizedHost = (__ENV.ASAMBLEA_AUTHORIZED_WEB_HOST || '').toLowerCase();
const entries = Number(__ENV.K6_ENTRY_COUNT || 500);
const windowSeconds = Number(__ENV.K6_ENTRY_WINDOW_SECONDS || 10);
const routeChunkPaths = (__ENV.K6_ENTRY_ROUTE_CHUNKS || '').split(',').map((path) => path.trim()).filter(Boolean);
const confirmedEntries = new Counter('qr_entries_confirmed');
const failedEntries = new Counter('qr_entries_with_errors');
const entryDuration = new Trend('qr_entry_duration', true);
const entryStartOffset = new Trend('qr_entry_start_offset_ms');

let target;
try {
  target = parseHttpUrl(entryUrl);
} catch (error) {
  throw new Error(`K6_ENTRY_URL debe ser /attendee en la app local aislada o el staging aprobado: ${String(error)}`);
}

const localHost = ['localhost', '127.0.0.1', '[::1]'].includes(target.hostname);
if ((localHost && (approval !== 'LOCAL_TEST_APP_ONLY' || target.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(authorizedHost.split(':')[0])))
  || (!localHost && (approval !== 'AUTHORIZED_VERCEL_STAGING_ONLY' || target.protocol !== 'https:' || target.host.toLowerCase() !== authorizedHost))
  || target.host.toLowerCase() !== authorizedHost
  || target.pathname !== '/attendee'
  || target.search !== ''
  || target.hash !== ''
  || !/^[a-z0-9.-]+(?::[0-9]+)?$/i.test(authorizedHost)
  || routeChunkPaths.length === 0
  || routeChunkPaths.some((path) => !/^\/chunk-[A-Z0-9]+\.js$/.test(path))
  || ![50, 100, 250, 500, 750, 1000].includes(entries)
  || ![1, 5, 10, 30].includes(windowSeconds)) {
  throw new Error('QR load requires explicit local/staging approval, an exact host match, /attendee, and supported counts/timing.');
}

export const options = {
  summaryTrendStats: ['avg', 'min', 'med', 'max', 'p(90)', 'p(95)', 'p(99)'],
  scenarios: {
    qr_entries: {
      executor: 'constant-arrival-rate',
      rate: entries,
      timeUnit: `${windowSeconds}s`,
      duration: `${windowSeconds * 1000 - 1}ms`,
      preAllocatedVUs: entries,
      maxVUs: entries,
    },
  },
  thresholds: {
    http_req_failed: ['rate==0'],
    dropped_iterations: ['count==0'],
    qr_entries_confirmed: [`count==${entries}`],
    qr_entries_with_errors: ['count==0'],
    qr_entry_start_offset_ms: [`max<${windowSeconds * 1000}`],
  },
};

const requestParams = {
  headers: { Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' },
  timeout: '20s',
  redirects: 0,
  tags: { test: 'synthetic-qr-entry' },
};

function sameOriginAssets(html) {
  const assets = new Set();
  const tagPattern = /<(?:script|link)\b[^>]*>/gi;
  let tagMatch;

  while ((tagMatch = tagPattern.exec(html)) !== null) {
    const attrMatch = tagMatch[0].match(/\b(?:src|href)\s*=\s*["']([^"']+)["']/i);
    if (!attrMatch) continue;

    try {
      const asset = parseHttpUrl(resolveHttpUrl(attrMatch[1], target.href));
      if (asset.origin === target.origin && asset.protocol === target.protocol) assets.add(asset.href);
    } catch {
      // Ignore malformed optional links; the page and required app bundles are checked below.
    }
  }

  return [...assets];
}

function responseIsAsset(response, url) {
  if (response.status !== 200 || !response.body) return false;
  const path = parseHttpUrl(url).pathname.toLowerCase();
  const contentType = String(response.headers['Content-Type'] || '').toLowerCase();
  if (path.endsWith('.js')) return /javascript|ecmascript/.test(contentType);
  if (path.endsWith('.css')) return contentType.includes('text/css');
  if (/\.(svg|png|jpe?g|webp|gif)$/.test(path)) return contentType.startsWith('image/');
  if (/\.woff2?$/.test(path)) return contentType.startsWith('font/') || contentType.includes('woff');
  return true;
}

function fetchRouteChunks(alreadyRequested) {
  const seen = new Set(alreadyRequested);
  let pending = routeChunkPaths.map((path) => resolveHttpUrl(path, `${target.origin}/`));
  let loadedCount = 0;
  let allOk = true;
  let depth = 0;

  while (pending.length > 0) {
    pending = [...new Set(pending)].filter((url) => !seen.has(url));
    if (pending.length === 0) break;
    if (depth >= 6 || loadedCount + pending.length > 48) return false;

    pending.forEach((url) => seen.add(url));
    loadedCount += pending.length;
    const current = pending;
    pending = [];
    const responses = http.batch(current.map((url) => ({ method: 'GET', url, params: requestParams })));
    const batchOk = responses.length === current.length
      && responses.every((response, index) => responseIsAsset(response, current[index]));
    check(responses, {
      'all attendee route chunks return HTTP 200 with JavaScript content': (results) => results.length === current.length
        && results.every((response, index) => responseIsAsset(response, current[index])),
    });
    allOk = allOk && batchOk;

    responses.forEach((response, index) => {
      const chunkPattern = /["'](?:\.\/)?(chunk-[A-Z0-9]+\.js)["']/g;
      let match;
      while ((match = chunkPattern.exec(response.body || '')) !== null) {
        const dependency = parseHttpUrl(resolveHttpUrl(match[1], current[index]));
        if (dependency.origin === target.origin) pending.push(dependency.href);
      }
    });
    depth += 1;
  }

  return allOk;
}

export function setup() {
  return { startedAt: Date.now() };
}

export default function (setupData) {
  entryStartOffset.add(Date.now() - setupData.startedAt);
  const startedAt = Date.now();
  const page = http.get(entryUrl, requestParams);
  const pageOk = check(page, {
    'QR destination returns HTTP 200': (response) => response.status === 200,
    'QR destination serves the Angular app shell': (response) => /<app-root\b/i.test(response.body || ''),
  });
  if (!pageOk) {
    failedEntries.add(1);
    entryDuration.add(Date.now() - startedAt);
    return;
  }

  const assetUrls = sameOriginAssets(page.body || '');
  if (assetUrls.length === 0) {
    failedEntries.add(1);
    entryDuration.add(Date.now() - startedAt);
    return;
  }

  const responses = http.batch(assetUrls.map((url) => ({ method: 'GET', url, params: requestParams })));
  const pageAssetsOk = responses.length === assetUrls.length
    && responses.every((response, index) => responseIsAsset(response, assetUrls[index]));
  check(responses, {
    'all same-origin initial page assets return HTTP 200 with matching content types': (results) => results.length === assetUrls.length
      && results.every((response, index) => responseIsAsset(response, assetUrls[index])),
  });
  const routeChunksOk = fetchRouteChunks(assetUrls);

  entryDuration.add(Date.now() - startedAt);
  if (pageAssetsOk && routeChunksOk) confirmedEntries.add(1);
  else failedEntries.add(1);
}

export function handleSummary(data) {
  const summaryFile = __ENV.K6_SUMMARY_FILE || '.load-test-artifacts/qr-entry-summary.json';
  return {
    [summaryFile]: JSON.stringify({
      metadata: {
        recordedAt: new Date().toISOString(),
        questionKey: 'qr_entry',
        users: entries,
        sendMode: 'entry',
        profileSeconds: windowSeconds,
        webHost: target.host,
        projectRef: __ENV.ASAMBLEA_ISOLATED_PROJECT_REF || 'local',
      },
      data,
    }, null, 2),
  };
}
