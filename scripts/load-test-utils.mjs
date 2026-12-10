import { createClient } from '@supabase/supabase-js';
import { readFile } from 'node:fs/promises';

export function assertIsolatedSupabaseTarget() {
  const rawUrl = process.env.SUPABASE_URL || '';
  const projectRef = process.env.ASAMBLEA_ISOLATED_PROJECT_REF || '';
  const approval = process.env.ASAMBLEA_LOAD_APPROVAL || '';
  let target;

  try {
    target = new URL(rawUrl);
  } catch {
    throw new Error('SUPABASE_URL no es una URL válida.');
  }

  const localHost = ['127.0.0.1', 'localhost', '::1'].includes(target.hostname);
  if (localHost) {
    if (approval !== 'LOCAL_ISOLATED_STACK_ONLY' || projectRef !== 'local' || target.protocol !== 'http:') {
      throw new Error('La base local requiere ASAMBLEA_LOAD_APPROVAL=LOCAL_ISOLATED_STACK_ONLY y ASAMBLEA_ISOLATED_PROJECT_REF=local.');
    }
  } else if (target.protocol !== 'https:'
    || target.hostname !== `${projectRef}.supabase.co`
    || !/^[a-z0-9-]{10,30}$/.test(projectRef)
    || approval !== 'SYNTHETIC_ISOLATED_PROJECT_ONLY'
    || process.env.ASAMBLEA_CONFIRM_ISOLATED_DB !== 'YES_ISOLATED_ONLY') {
    throw new Error('La base remota exige un ref exacto, aprobación explícita y confirmación de que es desechable y aislada.');
  }

  const anonKey = process.env.SUPABASE_ANON_KEY || '';
  if (!anonKey) throw new Error('Falta SUPABASE_ANON_KEY.');
  return { url: target.origin, anonKey, projectRef, localHost };
}

export async function signInLoadAdmin({ url, anonKey }) {
  const email = process.env.LOAD_TEST_ADMIN_EMAIL || '';
  const password = process.env.LOAD_TEST_ADMIN_PASSWORD || '';
  if (!email || !password) throw new Error('Configura LOAD_TEST_ADMIN_EMAIL y LOAD_TEST_ADMIN_PASSWORD para la cuenta de pruebas administradora.');

  const client = createClient(url, anonKey, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw new Error(`No se pudo autenticar la cuenta administradora de pruebas: ${error.message}`);
  const { data: isAdmin, error: adminError } = await client.rpc('app_is_admin');
  if (adminError || isAdmin !== true) throw new Error('La cuenta sintética no está habilitada como administradora en esta base aislada.');
  return client;
}

export async function readFixtureManifest(filePath = process.env.LOAD_TEST_FIXTURES_FILE || '.load-test-artifacts/fixtures.json') {
  const text = await readFile(filePath, 'utf8');
  const manifest = JSON.parse(text);
  if (manifest.version !== 2
    || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(manifest.assemblyId || '')
    || !manifest.target?.projectRef
    || !manifest.questions || typeof manifest.questions !== 'object') {
    throw new Error('El manifiesto no contiene la asamblea sintética, el destino aislado y las preguntas de la versión 2.');
  }
  return { filePath, manifest };
}
