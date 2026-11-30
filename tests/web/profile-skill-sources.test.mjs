import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
const url = (code) => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
const transpile = async (path, stubs) =>
  ts
    .transpileModule(await readFile(new URL(path, import.meta.url), 'utf8'), {
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX,
      },
    })
    .outputText.replace(
      /from ['"](react\/jsx-runtime|react)['"]/g,
      (_, name) => `from '${import.meta.resolve(name)}'`,
    )
    .replace(/from ['"](\.\.?\/[^'"]+)['"]/g, (match, path) =>
      path in stubs ? `from '${url(stubs[path])}'` : match,
    );
const skillModel = await transpile('../../apps/web/src/features/library/skill-model.ts', {});
const js = await transpile('../../apps/web/src/features/library/ProfileSkillSources.tsx', {
  '../../shared/api/runtime': 'export const command = async () => ({ result: [] });',
  '../../shared/lib/error': 'export const errorMessage = (e) => String(e);',
  '../../shared/ui/Select':
    "import { createElement } from '" +
    import.meta.resolve('react') +
    "'; export const Select = (props) => createElement('select', props);",
  './skill-model': skillModel,
  './useSkillCatalogue':
    'export const useSkillCatalogue = () => ({ catalogue: globalThis.__catalogue, error: "" });',
});
const { ProfileSkillSources } = await import(url(js));

const digest = 'a'.repeat(64);
globalThis.__catalogue = {
  roots: [{ id: 'root-1', path: '/repo/.claude/skills', trusted: true }],
  sources: [
    {
      id: 'src-review',
      name: 'Code review',
      scope: 'project',
      rootId: 'root-1',
      relativeDirectory: 'review',
      instances: [{ runnerId: 'r1', workspaceId: 'w1', state: 'current', path: '/repo' }],
    },
  ],
};
const render = (selections, browsing = false, skillSnapshots = []) =>
  renderToStaticMarkup(
    createElement(ProfileSkillSources, {
      state: { runners: [], capabilities: { skillSnapshots } },
      selections,
      onChange: () => {},
      browsing,
      disabled: false,
    }),
  );

test('a selected skill shows its name and where it lives', () => {
  const html = render([{ mode: 'source-current', sourceId: 'src-review' }]);
  assert.match(html, /checked=""[^>]*\/>Code review<\/label>/);
  assert.match(html, /Project · \/repo\/\.claude\/skills\/review/);
  assert.match(html, /Version · Latest/);
});

test('a kept version shows no digest', () => {
  const html = render([{ mode: 'snapshot-pinned', snapshotId: 'snap-1', digest }], false, [
    { id: 'snap-1', sourceId: 'src-review', name: 'Code review', digest },
  ]);
  assert.match(html, /checked=""[^>]*\/>Code review<\/label>/);
  assert.match(html, /Version · Saved version/);
  assert.doesNotMatch(html, new RegExp(digest));
});

test('a kept version whose source is gone shows its saved name', () => {
  const html = render([{ mode: 'snapshot-pinned', snapshotId: 'snap-2', digest }], false, [
    { id: 'snap-2', sourceId: 'src-gone', name: 'Old review', digest },
  ]);
  assert.match(html, /Old review<\/label>/);
  assert.doesNotMatch(html, /snap-2/);
});

test('a removed source reads plainly instead of showing its id', () => {
  const html = render([{ mode: 'source-current', sourceId: 'src-gone' }]);
  assert.match(html, /Unavailable skill<\/label>/);
  assert.match(html, /No longer found\. Untick to remove it\./);
  assert.doesNotMatch(html, /src-gone/);
});

test('browsing lists unselected sources too', () => {
  const html = render([], true);
  assert.match(html, /All runners/);
  assert.match(html, /Code review<\/label>/);
});
