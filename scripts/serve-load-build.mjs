import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createGzip } from 'node:zlib';
import { pipeline } from 'node:stream';
import { promisify } from 'node:util';
import { extname, resolve, sep } from 'node:path';
import { createRequire } from 'node:module';

const pipelineAsync = promisify(pipeline);
const root = resolve('dist/asamblea-app/browser');
const host = '127.0.0.1';
const port = Number(process.env.LOAD_TEST_WEB_PORT || 4300);
const require = createRequire(import.meta.url);
const apiHandlers = {
  '/api/voter-context': require('../api/voter-context.js'),
  '/api/submit-vote': require('../api/submit-vote.js'),
};
if (!existsSync(resolve(root, 'index.html'))) throw new Error('No existe dist/asamblea-app/browser/index.html. Ejecuta primero npm run build con configuración local ficticia.');

const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.ico': 'image/x-icon', '.json': 'application/json; charset=utf-8', '.woff': 'font/woff', '.woff2': 'font/woff2',
};

const server = createServer(async (request, response) => {
  const requestPath = new URL(request.url || '/', `http://${host}:${port}`).pathname;
  const apiHandler = apiHandlers[requestPath];
  if (apiHandler) {
    await apiHandler(request, response);
    return;
  }
  if (!['GET', 'HEAD'].includes(request.method || '')) {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  let decodedPath;
  try { decodedPath = decodeURIComponent(new URL(request.url || '/', `http://${host}:${port}`).pathname); }
  catch { response.writeHead(400).end(); return; }
  const candidate = resolve(root, `.${decodedPath}`);
  if (candidate !== root && !candidate.startsWith(`${root}${sep}`)) {
    response.writeHead(403).end();
    return;
  }
  let filePath = candidate;
  if (!existsSync(filePath) || !statSync(filePath).isFile()) filePath = resolve(root, 'index.html');
  const headers = {
    'Content-Type': types[extname(filePath).toLowerCase()] || 'application/octet-stream',
    'Cache-Control': 'public, max-age=0, must-revalidate',
    'X-Content-Type-Options': 'nosniff',
  };
  const shouldCompress = String(request.headers['accept-encoding'] || '').includes('gzip');
  if (shouldCompress) {
    headers['Content-Encoding'] = 'gzip';
    headers.Vary = 'Accept-Encoding';
  }
  if (request.method === 'HEAD') { response.writeHead(200, headers).end(); return; }
  response.writeHead(200, headers);
  const source = createReadStream(filePath);
  if (shouldCompress) {
    try { await pipelineAsync(source, createGzip({ level: 6 }), response); }
    catch { if (!response.headersSent) response.writeHead(500); response.end(); }
  } else {
    try { await pipelineAsync(source, response); }
    catch { if (!response.headersSent) response.writeHead(500); response.end(); }
  }
});

server.listen(port, host, () => console.log(`Build estático local de pruebas en http://${host}:${port}/attendee`));
server.on('error', (error) => { console.error(error.message); process.exitCode = 1; });
process.on('SIGINT', () => server.close(() => process.exit(0)));
