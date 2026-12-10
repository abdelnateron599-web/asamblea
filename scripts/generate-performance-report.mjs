import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const artifactDir = resolve(process.argv[2] || '.load-test-artifacts');
const outputPath = resolve(process.argv[3] || 'PERFORMANCE_REPORT.html');
let names = [];
try {
  names = await readdir(artifactDir);
} catch {
  // Create a useful no-runs report when no local execution has produced artifacts yet.
}

async function readJson(name) {
  try { return JSON.parse(await readFile(join(artifactDir, name), 'utf8')); }
  catch { return null; }
}

const [summaryFiles, verificationFiles, resourceFiles, e2eFiles] = await Promise.all([
  Promise.all(names.filter((name) => name.endsWith('.summary.json')).map(readJson)),
  Promise.all(names.filter((name) => name.endsWith('.reconciliation.json')).map(readJson)),
  Promise.all(names.filter((name) => name.endsWith('.resources.json')).map(readJson)),
  Promise.all(names.filter((name) => name.startsWith('e2e-') && name.endsWith('.json')).map(readJson)),
]);
const verifications = verificationFiles.filter(Boolean);
const resources = resourceFiles.filter(Boolean);
const e2eMetrics = e2eFiles.filter(Boolean);
const reports = summaryFiles.filter(Boolean).map((summary, index) => {
  const data = summary.data || {};
  const metrics = data.metrics || {};
  const values = (name) => metrics[name]?.values || {};
  const thresholds = Object.values(metrics).flatMap((metric) => Object.values(metric.thresholds || {}));
  const metadata = summary.metadata || {};
  const isEntryTest = metadata.sendMode === 'entry';
  const isSoakTest = metadata.sendMode === 'soak';
  const verification = verifications.find((item) => item.questionId === metadata.questionId);
  const matchingResources = resources.filter((item) => item.scenario?.questionKey === metadata.questionKey
    && Number(item.scenario?.users) === Number(metadata.users)
    && item.scenario?.mode === metadata.sendMode);
  const recordedAt = Date.parse(metadata.recordedAt || '');
  const resource = matchingResources.sort((a, b) => {
    const startA = Date.parse(a.startedAt || '');
    const startB = Date.parse(b.startedAt || '');
    const distanceA = Number.isFinite(recordedAt) && Number.isFinite(startA) ? Math.abs(recordedAt - startA) : Number.MAX_SAFE_INTEGER;
    const distanceB = Number.isFinite(recordedAt) && Number.isFinite(startB) ? Math.abs(recordedAt - startB) : Number.MAX_SAFE_INTEGER;
    return distanceA - distanceB;
  })[0] || resources[index] || null;
  return {
    metadata,
    maxActiveVUs: values('vus').max ?? values('vus').value ?? null,
    maxConfiguredVUs: values('vus_max').max ?? values('vus_max').value ?? null,
    requests: values('http_reqs').count || 0,
    rps: values('http_reqs').rate || 0,
    httpErrorsPct: (values('http_req_failed').rate || 0) * 100,
    httpLatencyAvg: values('http_req_duration').avg ?? null,
    httpLatencyP95: values('http_req_duration')['p(95)'] ?? null,
    httpLatencyP99: values('http_req_duration')['p(99)'] ?? null,
    entryAvg: values('qr_entry_duration').avg ?? null,
    entryP95: values('qr_entry_duration')['p(95)'] ?? null,
    entryP99: values('qr_entry_duration')['p(99)'] ?? null,
    voteAvg: values('vote_confirmation_duration').avg ?? null,
    voteP95: values('vote_confirmation_duration')['p(95)'] ?? null,
    voteP99: values('vote_confirmation_duration')['p(99)'] ?? null,
    acceptedVotes: isEntryTest || isSoakTest ? null : values('accepted_votes').count || 0,
    unexpectedVotes: values('unexpected_vote_statuses').count || 0,
    droppedIterations: values('dropped_iterations').count || 0,
    appEntryP95: values('application_entry_duration')['p(95)'] ?? null,
    thresholdsPassed: thresholds.length > 0 && thresholds.every((threshold) => threshold === true || threshold?.ok === true),
    verification: isEntryTest ? { notApplicable: true } : verification || null,
    resource: resource ? {
      peakWorkingSetBytes: resource.peakWorkingSetBytes ?? null,
      peakCpuPercentOneCore: resource.peakCpuPercentOneCore ?? null,
      totalMemoryBytes: resource.generator?.totalMemoryBytes ?? null,
      cpuCores: resource.generator?.cpuCores ?? null,
    } : null,
  };
}).sort((a, b) => Number(a.metadata.users || 0) - Number(b.metadata.users || 0));

const model = {
  generatedAt: new Date().toISOString(),
  reportFiles: names.filter((name) => name.endsWith('.summary.json') || name.endsWith('.reconciliation.json') || name.endsWith('.resources.json') || name.startsWith('e2e-')),
  runs: reports,
  verifications: verifications.length,
  e2eMetrics,
};
const embedded = JSON.stringify(model).replaceAll('<', '\\u003c');
const html = `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Informe de rendimiento de votaciones</title>
<style>
:root{color-scheme:light;--ink:#17212b;--muted:#647383;--red:#b4232c;--line:#dce3e9;--panel:#fff;--bg:#f4f6f8;--green:#13764b;--amber:#956200}*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 system-ui,-apple-system,Segoe UI,sans-serif}main{max-width:1200px;margin:auto;padding:28px 20px 64px}h1{font-size:clamp(1.8rem,3vw,2.7rem);margin:4px 0 4px}h2{font-size:1.25rem;margin:0 0 16px}.muted{color:var(--muted)}.top{display:flex;justify-content:space-between;gap:20px;align-items:center;margin-bottom:24px}.badge{border:1px solid #e8b9bd;background:#fff4f4;color:var(--red);padding:8px 12px;border-radius:999px;font-weight:700}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(205px,1fr));gap:14px;margin:18px 0}.card,.section{background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:18px;box-shadow:0 2px 8px #14253508}.card strong{display:block;font-size:1.55rem;margin-top:6px}.section{margin-top:16px}.tools{display:flex;gap:12px;flex-wrap:wrap;align-items:center;margin:10px 0 18px}select,input{font:inherit;padding:8px 10px;border:1px solid var(--line);border-radius:8px;background:#fff}canvas{width:100%;height:310px;display:block}.scroll{overflow:auto}table{width:100%;border-collapse:collapse;min-width:900px}th,td{text-align:left;padding:10px 9px;border-bottom:1px solid var(--line);white-space:nowrap}th{font-size:.8rem;color:var(--muted);text-transform:uppercase;letter-spacing:.04em}.pass{color:var(--green);font-weight:700}.fail{color:var(--red);font-weight:700}.pending{color:var(--amber);font-weight:700}.note{padding:12px 14px;background:#fff9e9;border:1px solid #eed99a;border-radius:10px;color:#694d0a;margin:10px 0}.small{font-size:.88rem}.empty{padding:28px;text-align:center;background:#fff;border:1px dashed var(--line);border-radius:12px;color:var(--muted)}@media(max-width:600px){main{padding:18px 12px 40px}.top{align-items:flex-start;flex-direction:column}.section{padding:14px}}
</style></head><body><main><header class="top"><div><div class="muted">Asamblea · pruebas sintéticas</div><h1>Informe de rendimiento</h1><div class="muted" id="generated"></div></div><div class="badge">No apto hasta conciliar pruebas reales</div></header>
<div class="note">Este informe solo presenta artefactos producidos por k6, Playwright y la conciliación administrativa. Un espacio vacío significa «no medido»; el renderizado local no demuestra capacidad de Supabase/Vercel.</div>
<section class="grid" id="cards"></section>
<section class="section"><h2>Comparación interactiva</h2><div class="tools"><label for="metric">Métrica</label><select id="metric"><option value="entryP95">Entrada a la app p95 (ms)</option><option value="voteP95">Latencia del voto p95 (ms)</option><option value="voteP99">Latencia del voto p99 (ms)</option><option value="rps">Solicitudes/s (k6)</option><option value="httpErrorsPct">Errores HTTP (%)</option></select><label for="filter">Filtro</label><input id="filter" type="search" placeholder="Escenario o tamaño"></div><canvas id="chart" aria-label="Gráfica comparativa de rendimiento"></canvas></section>
<section class="section"><h2>Resultados k6 y conciliación</h2><div class="scroll"><table><thead><tr><th>Escenario</th><th>Objetivo</th><th>VUs activos máx.</th><th>VUs configurados</th><th>Solicitudes</th><th>RPS</th><th>Errores</th><th>HTTP avg / p95 / p99</th><th>Voto avg / p95 / p99</th><th>Aceptados</th><th>DB resumen / opciones</th><th>Entrada avg / p95 / p99</th><th>CPU máx.</th><th>Memoria k6 máx.</th><th>Checks</th></tr></thead><tbody id="runs"></tbody></table></div></section>
<section class="section"><h2>Playwright móvil</h2><div id="e2e"></div></section><section class="section"><h2>Archivos usados</h2><div class="small muted" id="files"></div></section></main>
<script>const report=${embedded};const $=s=>document.querySelector(s);const fmt=(n,d=1)=>n==null?'no medido':Number(n).toFixed(d);$('#generated').textContent='Generado '+new Date(report.generatedAt).toLocaleString('es');
const runs=report.runs;const totalUsers=Math.max(0,...runs.map(r=>Number(r.metadata.users)||0));const exact= runs.filter(r=>r.verification?.passed).length;const e2eLatency=report.e2eMetrics.flatMap(x=>Array.isArray(x)?x:[x]).map(x=>x.adminPropagationMs).filter(Number.isFinite);const peakCpu=Math.max(0,...runs.map(r=>Number(r.resource?.peakCpuPercentOneCore)||0));const peakMemory=Math.max(0,...runs.map(r=>Number(r.resource?.peakWorkingSetBytes)||0));$('#cards').innerHTML=[['Ejecuciones k6',runs.length],['Mayor objetivo configurado',totalUsers||'no medido'],['Conciliaciones correctas',exact+'/'+report.verifications],['Actualización admin',e2eLatency.length?fmt(Math.max(...e2eLatency))+' ms':'no medido'],['CPU k6 pico',peakCpu?fmt(peakCpu)+'% de un núcleo':'no medido'],['Memoria k6 pico',peakMemory?(peakMemory/1048576).toFixed(1)+' MiB':'no medido']].map(([a,b])=>'<article class="card"><span class="muted">'+a+'</span><strong>'+b+'</strong></article>').join('');
function renderRows(){const query=$('#filter').value.toLowerCase();$('#runs').innerHTML=runs.filter(r=>(r.metadata.questionKey+' '+r.metadata.users).toLowerCase().includes(query)).map(r=>{const v=r.verification;const integrity=v?.notApplicable?'<span class="muted">no aplica</span>':v?(v.passed?'<span class="pass">'+v.administrativeTotal+' / '+v.optionTotal+'</span>':'<span class="fail">'+v.administrativeTotal+' / '+v.optionTotal+'</span>'):'<span class="pending">sin conciliar</span>';const check=r.thresholdsPassed?'<span class="pass">PASS</span>':'<span class="pending">revisar</span>';const accepted=r.acceptedVotes==null?'no aplica':Math.round(r.acceptedVotes)+' / '+r.metadata.users;const http=fmt(r.httpLatencyAvg)+' / '+fmt(r.httpLatencyP95)+' / '+fmt(r.httpLatencyP99);const vote=r.metadata.sendMode==='entry'?'no aplica':fmt(r.voteAvg)+' / '+fmt(r.voteP95)+' / '+fmt(r.voteP99);const entry=fmt(r.entryAvg)+' / '+fmt(r.entryP95)+' / '+fmt(r.entryP99);const cpu=r.resource?.peakCpuPercentOneCore==null?'no medido':fmt(r.resource.peakCpuPercentOneCore)+'%';const memory=(r.resource?.peakWorkingSetBytes||0)?(r.resource.peakWorkingSetBytes/1048576).toFixed(1)+' MiB':'no medido';const objective=r.metadata.users+(r.metadata.sendMode==='entry'?' entradas':' VUs');return '<tr><td>'+r.metadata.questionKey+' · '+r.metadata.sendMode+'</td><td>'+objective+'</td><td>'+fmt(r.maxActiveVUs,0)+'</td><td>'+fmt(r.maxConfiguredVUs,0)+'</td><td>'+Math.round(r.requests)+'</td><td>'+fmt(r.rps,2)+'</td><td>'+fmt(r.httpErrorsPct,2)+'%</td><td>'+http+'</td><td>'+vote+'</td><td>'+accepted+'</td><td>'+integrity+'</td><td>'+entry+'</td><td>'+cpu+'</td><td>'+memory+'</td><td>'+check+'</td></tr>'}).join('')||'<tr><td colspan="15">Sin ejecuciones que coincidan.</td></tr>'}
$('#filter').addEventListener('input',renderRows);renderRows();function draw(){const canvas=$('#chart'),rect=canvas.getBoundingClientRect(),ratio=devicePixelRatio||1;canvas.width=rect.width*ratio;canvas.height=310*ratio;const c=canvas.getContext('2d');c.scale(ratio,ratio);const metric=$('#metric').value;const vals=runs.map(r=>Number(r[metric])).filter(Number.isFinite);const max=Math.max(1,...vals);const pad={l:54,r:16,t:18,b:46},w=rect.width-pad.l-pad.r,h=310-pad.t-pad.b;c.clearRect(0,0,rect.width,310);c.strokeStyle='#dce3e9';c.fillStyle='#647383';c.font='12px system-ui';for(let i=0;i<=4;i++){const y=pad.t+h*i/4;c.beginPath();c.moveTo(pad.l,y);c.lineTo(pad.l+w,y);c.stroke();c.fillText((max*(1-i/4)).toFixed(metric==='rps'?1:0),6,y+4)}c.strokeStyle='#b4232c';c.lineWidth=2;c.beginPath();const points=runs.map((r,i)=>({r,x:pad.l+(runs.length===1?.5:i/(runs.length-1))*w,y:pad.t+h-(Number(r[metric])||0)/max*h}));points.forEach((p,i)=>{if(i)c.lineTo(p.x,p.y);else c.moveTo(p.x,p.y)});c.stroke();points.forEach(p=>{c.fillStyle='#b4232c';c.beginPath();c.arc(p.x,p.y,4,0,Math.PI*2);c.fill();c.fillStyle='#17212b';c.fillText(String(p.r.metadata.users)+(p.r.metadata.sendMode==='entry'?' entradas':' VUs'),p.x-19,pad.t+h+23)});if(!runs.length)c.fillText('No hay ejecuciones k6 guardadas todavía.',pad.l,pad.t+32)}$('#metric').addEventListener('change',draw);window.addEventListener('resize',draw);draw();
$('#e2e').innerHTML=report.e2eMetrics.length?report.e2eMetrics.map(x=>'<div class="small">'+JSON.stringify(x)+'</div>').join(''):'<div class="muted">Sin mediciones de navegador móvil.</div>';$('#files').textContent=report.reportFiles.join(' · ')||'No hay artefactos de pruebas en '+${JSON.stringify(artifactDir)}+'.';</script></body></html>`;

await writeFile(outputPath, html, 'utf8');
console.log(`Informe HTML generado: ${outputPath}`);
console.log(`Ejecuciones k6 incluidas: ${reports.length}; conciliaciones disponibles: ${verifications.length}.`);
