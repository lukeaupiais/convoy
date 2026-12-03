import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const load = async (path) => {
  const source = await readFile(new URL(path, import.meta.url), 'utf8');
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  return import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));
};
const { localAddresses, portScanner } = await load('../../apps/web/src/features/code/ports.ts');

test('Code finds the local addresses dev servers print', () => {
  assert.deepEqual(localAddresses('  \x1b[32m➜\x1b[39m  Local:   \x1b[36mhttp://localhost:\x1b[1m5173\x1b[22m/\x1b[39m'), [
    { port: 5173, path: '/' },
  ]);
  assert.deepEqual(localAddresses('Serving HTTP on 0.0.0.0 port 8080 (http://0.0.0.0:8080/) ...'), [
    { port: 8080, path: '/' },
  ]);
  assert.deepEqual(localAddresses('ready on http://127.0.0.1:3000/app?x=1 and https://[::1]:8443'), [
    { port: 3000, path: '/app?x=1' },
    { port: 8443, path: '/' },
  ]);
  assert.deepEqual(localAddresses('see https://example.com:8080/ and http://localhost:99999/'), []);
});

test('An address cut across two pieces of output is still found, once', () => {
  const found = [];
  const scan = portScanner((address) => found.push(address));
  const bytes = (text) => new TextEncoder().encode(text);
  scan(bytes('Local: http://local'));
  scan(bytes('host:5173/\nagain http://localhost:5173/\n'));
  scan(bytes('http://localhost:4000'));
  assert.deepEqual(found, [{ port: 5173, path: '/' }]);
  scan(bytes('/\n'));
  assert.deepEqual(found, [{ port: 5173, path: '/' }, { port: 4000, path: '/' }]);
});
