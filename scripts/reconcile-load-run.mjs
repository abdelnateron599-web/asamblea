import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { assertIsolatedSupabaseTarget, readFixtureManifest, signInLoadAdmin } from './load-test-utils.mjs';

const target = assertIsolatedSupabaseTarget();
const { filePath, manifest } = await readFixtureManifest();
const questionKey = process.env.K6_QUESTION_KEY || '';
const question = manifest.questions?.[questionKey];
const expected = Number(process.env.K6_EXPECTED_ACCEPTED || process.env.K6_USERS || '500');
if (!question || !Number.isInteger(expected) || expected < 0 || expected > 1000) {
  throw new Error('Configura K6_QUESTION_KEY y K6_EXPECTED_ACCEPTED (o K6_USERS) con el escenario sintético que acaba de terminar.');
}
if (manifest.target?.projectRef !== target.projectRef) throw new Error('El manifiesto corresponde a otro proyecto; no se consultaron resultados.');

const client = await signInLoadAdmin(target);
const { data, error } = await client.rpc('admin_get_assembly_results', { p_assembly_id: manifest.assemblyId });
if (error) throw new Error(`La RPC administrativa rechazó la conciliación o no está disponible: ${error.message}`);
const rows = Array.isArray(data) ? data : [];
const result = rows.find((row) => row.id === question.questionId);
if (!result) throw new Error('La pregunta de prueba no apareció en el resumen administrativo autenticado.');
const optionTotal = Array.isArray(result.options)
  ? result.options.reduce((total, option) => total + Number(option.count || 0), 0)
  : NaN;
const actual = Number(result.total_votes);
const passed = actual === expected && optionTotal === expected;
const verification = {
  recordedAt: new Date().toISOString(),
  projectRef: target.projectRef,
  fixtureFile: filePath,
  assemblyId: manifest.assemblyId,
  questionKey,
  questionId: question.questionId,
  expectedVotes: expected,
  administrativeTotal: actual,
  optionTotal,
  reconciliation: 'admin_get_assembly_results returned successfully; SQL checks equality of consumed voting rights, secret ballots, and valid option totals for every question in this assembly.',
  passed,
};
const outputPath = process.env.K6_RECONCILIATION_FILE
  || `.load-test-artifacts/${questionKey}-${Date.now()}.reconciliation.json`;
await mkdir(dirname(outputPath), { recursive: true });
await writeFile(outputPath, `${JSON.stringify(verification, null, 2)}\n`, { mode: 0o600 });
console.log(`Conciliación ${passed ? 'PASS' : 'FAIL'}: esperados=${expected}, resumen=${actual}, suma_opciones=${optionTotal}.`);
console.log(`Verificación guardada: ${outputPath}.`);
if (!passed) process.exitCode = 1;
