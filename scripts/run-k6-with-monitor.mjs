import { spawn } from 'node:child_process';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { cpus, freemem, hostname, totalmem } from 'node:os';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const args = process.argv.slice(2).filter((arg, index, list) => !(index === 0 && arg === '--'));
if (args.length === 0) {
  console.error('Uso: npm run load:k6 -- run scripts/voting-load.js');
  process.exit(2);
}

const timestamp = new Date().toISOString().replaceAll(':', '-');
const qrTest = args.some((arg) => arg.endsWith('qr-entry-load.js'));
const key = process.env.K6_QUESTION_KEY || (qrTest ? 'qr_entry' : 'scenario');
const users = process.env.K6_USERS || (qrTest ? process.env.K6_ENTRY_COUNT || '500' : '500');
const mode = process.env.K6_SEND_MODE || (qrTest ? 'entry' : 'flow');
const windowsK6 = 'C:\\Program Files\\k6\\k6.exe';
const k6Binary = process.env.K6_BIN || (process.platform === 'win32' && existsSync(windowsK6) ? windowsK6 : 'k6');
process.env.K6_RUN_UUID ||= randomUUID();
process.env.K6_GENERATOR ||= 'local';
process.env.K6_SUMMARY_FILE ||= `.load-test-artifacts/${key}-${users}-${mode}-${timestamp}.summary.json`;
try {
  const { stdout, stderr } = await execFileAsync(k6Binary, ['version'], { windowsHide: true, timeout: 5000 });
  process.env.K6_VERSION = `${stdout || stderr}`.trim();
} catch {
  process.env.K6_VERSION ||= 'unknown';
}
if (!process.env.K6_ENTRY_ROUTE_CHUNKS) {
  const { stdout } = await execFileAsync(process.execPath, ['scripts/find-attendee-chunk.mjs']);
  process.env.K6_ENTRY_ROUTE_CHUNKS = stdout.trim();
}
const monitorFile = process.env.K6_MONITOR_FILE || `.load-test-artifacts/${key}-${users}-${mode}-${timestamp}.resources.json`;
await mkdir(dirname(monitorFile), { recursive: true });

const resources = {
  startedAt: new Date().toISOString(),
  generator: { hostname: hostname(), cpuCores: cpus().length, totalMemoryBytes: totalmem() },
  scenario: { questionKey: key, users: Number(users), mode },
  samples: [],
};
let previousCpuSeconds = null;
let previousSampleAt = null;
let sampleInProgress = false;
const child = spawn(k6Binary, args, { stdio: 'inherit', windowsHide: true });

async function sampleProcess() {
  if (sampleInProgress || !child.pid) return;
  sampleInProgress = true;
  try {
    let cpuSeconds;
    let workingSetBytes;
    if (process.platform === 'win32') {
      const psScript = `$p=Get-Process -Id ${child.pid} -ErrorAction Stop; [pscustomobject]@{cpuSeconds=$p.CPU;workingSetBytes=$p.WorkingSet64}|ConvertTo-Json -Compress`;
      const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-Command', psScript], { windowsHide: true, timeout: 5000 });
      const result = JSON.parse(stdout.trim());
      cpuSeconds = Number(result.cpuSeconds || 0);
      workingSetBytes = Number(result.workingSetBytes || 0);
    } else {
      const { stdout } = await execFileAsync('ps', ['-p', String(child.pid), '-o', '%cpu=,rss='], { timeout: 5000 });
      const [cpuPercent, rssKb] = stdout.trim().split(/\s+/).map(Number);
      cpuSeconds = Number.isFinite(cpuPercent) ? cpuPercent / 100 : 0;
      workingSetBytes = Number.isFinite(rssKb) ? rssKb * 1024 : 0;
    }
    const now = Date.now();
    const sample = {
      at: new Date(now).toISOString(),
      cpuSeconds,
      workingSetBytes,
      freeMemoryBytes: freemem(),
    };
    if (previousCpuSeconds !== null && previousSampleAt !== null) {
      const elapsedSeconds = (now - previousSampleAt) / 1000;
      const cpuPercentOneCore = elapsedSeconds > 0 ? Math.max(0, (cpuSeconds - previousCpuSeconds) / elapsedSeconds * 100) : 0;
      sample.cpuPercentOneCore = cpuPercentOneCore;
      sample.cpuPercentMachine = cpuPercentOneCore / cpus().length;
    }
    previousCpuSeconds = cpuSeconds;
    previousSampleAt = now;
    resources.samples.push(sample);
  } catch {
    // A sample can fail if k6 exits between the interval and the OS query.
  } finally {
    sampleInProgress = false;
  }
}

const sampleTimer = setInterval(sampleProcess, 1000);
child.once('spawn', () => void sampleProcess());
child.once('error', async (error) => {
  clearInterval(sampleTimer);
  console.error(`No se pudo iniciar k6 (${error.message}). Instala Grafana k6 y vuelve a ejecutar el comando.`);
  resources.finishedAt = new Date().toISOString();
  resources.exitCode = 127;
  await writeFile(monitorFile, `${JSON.stringify(resources, null, 2)}\n`);
  process.exitCode = 127;
});
child.once('close', async (code, signal) => {
  clearInterval(sampleTimer);
  await sampleProcess();
  resources.finishedAt = new Date().toISOString();
  resources.exitCode = code ?? 1;
  resources.signal = signal;
  resources.peakWorkingSetBytes = Math.max(0, ...resources.samples.map((sample) => sample.workingSetBytes));
  resources.peakCpuPercentOneCore = Math.max(0, ...resources.samples.map((sample) => sample.cpuPercentOneCore || 0));
  await writeFile(monitorFile, `${JSON.stringify(resources, null, 2)}\n`);
  console.log(`Supervisión del generador guardada en ${monitorFile}.`);
  process.exitCode = code ?? 1;
});
