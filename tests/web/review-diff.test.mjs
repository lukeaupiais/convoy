import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(
  new URL('../../apps/web/src/features/review/review-diff.ts', import.meta.url),
  'utf8',
);
const js = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { reviewFiles } = await import(
  'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
);

const diff = `diff --git a/src/auth/redirect.ts b/src/auth/redirect.ts
index 1111111..2222222 100644
--- a/src/auth/redirect.ts
+++ b/src/auth/redirect.ts
@@ -12,3 +12,4 @@ export function returnPath(request: Request) {
   const url = new URL(request.url);
-  return '/';
+  const next = url.searchParams.get('next');
+  return next ?? '/';
 }
diff --git a/old.ts b/renamed.ts
similarity index 90%
rename from old.ts
rename to renamed.ts
@@ -1 +1 @@
-a
+b
\\ No newline at end of file
`;

test('a diff splits into files with counts and numbered lines', () => {
  const files = reviewFiles({ status: ' M src/auth/redirect.ts', diff });
  assert.deepEqual(
    files.map((file) => [file.path, file.additions, file.deletions, file.untracked]),
    [
      ['src/auth/redirect.ts', 2, 1, false],
      ['renamed.ts', 1, 1, false],
    ],
  );
  const [hunk] = files[0].hunks;
  assert.match(hunk.header, /^@@ -12,3 \+12,4 @@/);
  assert.deepEqual(
    hunk.lines.map((line) => [line.kind, line.oldLine, line.newLine]),
    [
      ['context', 12, 12],
      ['delete', 13, undefined],
      ['add', undefined, 13],
      ['add', undefined, 14],
      ['context', 14, 15],
    ],
  );
});

test('new files git only lists are kept, without repeating diffed ones', () => {
  const files = reviewFiles({
    status: ' M src/auth/redirect.ts\n?? tests/new.test.ts\n?? renamed.ts',
    diff,
  });
  assert.deepEqual(
    files.map((file) => [file.path, file.untracked]),
    [
      ['src/auth/redirect.ts', false],
      ['renamed.ts', false],
      ['tests/new.test.ts', true],
    ],
  );
  assert.deepEqual(reviewFiles(undefined), []);
});
