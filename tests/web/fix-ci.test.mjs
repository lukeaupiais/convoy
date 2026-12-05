import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const stub = (code) => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
const imports = {
  'lucide-react': stub('export const GitMerge = () => null;'),
  react: stub('export const useState = (value) => [value, () => {}];'),
  'react/jsx-runtime': stub('export const jsx = () => null, jsxs = () => null, Fragment = null;'),
  '../../shared/api/runtime': stub('export const command = async () => ({});'),
  '../../shared/lib/error': stub('export const errorMessage = (error) => error.message;'),
  '../../shared/lib/models': stub("export const defaultModel = () => 'm';"),
};
const source = await readFile(new URL('../../apps/web/src/features/review/FixCi.tsx', import.meta.url), 'utf8');
const js = ts
  .transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  })
  .outputText.replace(/from ['"]([^'"]+)['"]/g, (match, name) => (imports[name] ? `from '${imports[name]}'` : match));
const { fixCiStatus } = await import(stub(js));

const watch = (fields) => ({ autoMerge: { status: 'watching', since: '', model: 'm', attempts: [], ...fields } });
const attempt = { sha: 'a', checks: ['system', 'web'], sessionId: 'chat-1', at: '' };

test('Fix CI and merge says what it is doing in words', () => {
  assert.equal(fixCiStatus({}), undefined);
  assert.deepEqual(fixCiStatus(watch({ status: 'fixing', attempts: [attempt] })), {
    tone: 'working',
    title: 'Fixing CI',
    text: 'The agent is fixing system, web, attempt 1 of 3. Merges when every check passes.',
  });
  assert.equal(fixCiStatus(watch({})).text, 'Merges when every check passes; fixes failed checks first.');
  assert.match(fixCiStatus(watch({ attempts: [attempt] })).text, /^The fix is pushed\./);
  assert.equal(fixCiStatus(watch({ message: 'It’s a draft.' })).text, 'It’s a draft.');
  assert.equal(fixCiStatus(watch({ status: 'merged' })).tone, 'done');
  assert.deepEqual(fixCiStatus(watch({ status: 'stopped', message: 'Checks still fail after 3 fixes.' })), {
    tone: 'stopped',
    title: 'Fix CI and merge stopped',
    text: 'Checks still fail after 3 fixes.',
  });
});
