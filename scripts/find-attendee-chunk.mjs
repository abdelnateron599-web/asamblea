import { readdir, readFile } from 'node:fs/promises';
import { resolve, basename } from 'node:path';

const buildDirectory = resolve(process.argv[2] || 'dist/asamblea-app/browser');
const files = (await readdir(buildDirectory)).filter((name) => /^chunk-[A-Z0-9]+\.js$/.test(name));
const signature = 'anonymous-cookie';
const matches = [];
for (const file of files) {
  const source = await readFile(resolve(buildDirectory, file), 'utf8');
  if (source.includes(signature)) matches.push(`/${basename(file)}`);
}
if (matches.length !== 1) {
  throw new Error(`Se esperaba un chunk diferido único de /attendee con la firma ${signature}; coincidencias: ${matches.length}.`);
}
process.stdout.write(matches[0]);
