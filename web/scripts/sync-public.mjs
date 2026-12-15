import { access, cp, mkdir, rm, copyFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const publicDir = path.join(root, 'public');

await rm(publicDir, { recursive: true, force: true });
await mkdir(publicDir, { recursive: true });
for (const file of ['index.html', 'privacy.html', 'account-deletion.html', 'manifest.webmanifest', 'sw.js']) {
  await copyFile(path.join(root, file), path.join(publicDir, file));
}
await cp(path.join(root, 'assets'), path.join(publicDir, 'assets'), { recursive: true });
const wellKnownDir = path.join(root, '.well-known');
try {
  await access(wellKnownDir);
  await cp(wellKnownDir, path.join(publicDir, '.well-known'), { recursive: true });
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}

const pyodideFiles = [
  'pyodide.asm.js',
  'pyodide.asm.wasm',
  'pyodide.js',
  'pyodide-lock.json',
  'python_stdlib.zip',
];
const pyodideDir = path.join(publicDir, 'pyodide');
await mkdir(pyodideDir, { recursive: true });
for (const file of pyodideFiles) {
  await copyFile(path.join(root, 'node_modules', 'pyodide', file), path.join(pyodideDir, file));
}
