import { assertIsolatedSupabaseTarget, readFixtureManifest, signInLoadAdmin } from './load-test-utils.mjs';

const questionKey = process.argv[2] || process.env.K6_QUESTION_KEY || '';
const target = assertIsolatedSupabaseTarget();
const { manifest } = await readFixtureManifest();
const question = manifest.questions?.[questionKey];
if (!question) throw new Error(`Pregunta sintética desconocida: ${questionKey || '(falta clave)'}`);
if (manifest.target?.projectRef !== target.projectRef || !manifest.assemblyId) {
  throw new Error('El archivo de fixtures no coincide con el proyecto Supabase aislado configurado.');
}

const client = await signInLoadAdmin(target);
const { error } = await client.rpc('admin_activate_question', {
  p_assembly_id: manifest.assemblyId,
  p_question_id: question.questionId,
});
if (error) throw new Error(`No se pudo activar ${questionKey}: ${error.message}`);
console.log(`Pregunta sintética activa: ${questionKey} (${question.questionId}).`);
