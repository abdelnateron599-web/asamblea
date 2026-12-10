import { existsSync, writeFileSync } from 'node:fs';

if (existsSync('.env') && process.env.ASAMBLEA_IGNORE_ENV_FILE !== '1') {
  process.loadEnvFile('.env');
}

const supabaseUrl = process.env.SUPABASE_URL?.trim() ?? '';
const supabaseAnonKey = process.env.SUPABASE_ANON_KEY?.trim() ?? '';
const requestedPollInterval = Number(process.env.SUMMARY_POLL_INTERVAL_MS ?? 1_000);
const summaryPollIntervalMs = Number.isFinite(requestedPollInterval)
  ? Math.min(60_000, Math.max(1_000, Math.round(requestedPollInterval)))
  : 1_000;

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error('Set SUPABASE_URL and SUPABASE_ANON_KEY before starting or building the app.');
}

const parsedUrl = new URL(supabaseUrl);
const localHost = ['localhost', '127.0.0.1', '[::1]'].includes(parsedUrl.hostname);
if (parsedUrl.protocol !== 'https:' && !localHost) {
  throw new Error('SUPABASE_URL must use HTTPS outside localhost.');
}

const config = JSON.stringify({ supabaseUrl: parsedUrl.origin, supabaseAnonKey, summaryPollIntervalMs });
writeFileSync('public/runtime-config.js', `window.__ASAMBLEA_CONFIG__=${config};\n`, 'utf8');
