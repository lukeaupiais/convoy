import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ts from 'typescript';

const source = await readFile(
  new URL('../../apps/web/src/features/code/original.ts', import.meta.url),
  'utf8',
);
const js = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { originalText } = await import(
  'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
);

// Real git diffs: each case commits `before`, writes `after`, and rebuilds `before`.
const cases = [
  ['a middle line changes', 'one\ntwo\nthree\n', 'one\n2\nthree\n'],
  [
    'lines are added and removed far apart',
    [...Array(30)].map((_, i) => `l${i}\n`).join(''),
    [...Array(30)].map((_, i) => (i === 3 ? '' : i === 25 ? `x\nl${i}\n` : `l${i}\n`)).join(''),
  ],
  ['the last newline is removed', 'a\nb\n', 'a\nb'],
  ['a last newline is added', 'a\nb', 'a\nb\n'],
  ['the file is emptied', 'a\nb\n', ''],
  ['a removed line starts with dashes', 'a\n-- b\nc\n', 'a\nc\n'],
];

test('the original of a changed file is rebuilt from git diff HEAD', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'convoy-original-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      cwd: root,
      encoding: 'utf8',
    });
  git('init', '-q');
  for (const [name, before, after] of cases) {
    const file = join(root, 'f.txt');
    await writeFile(file, before);
    git('add', '.');
    git('commit', '-q', '--allow-empty', '-m', name);
    await writeFile(file, after);
    const diff = git('diff', '--no-ext-diff', 'HEAD', '--', '.');
    assert.equal(originalText(diff, 'f.txt', after), before, name);
  }
  assert.equal(originalText('', 'f.txt', 'x'), undefined);
  assert.equal(
    originalText(git('diff', 'HEAD'), 'f.txt', 'stale\n'),
    undefined,
    'a diff that no longer fits the text',
  );
});
