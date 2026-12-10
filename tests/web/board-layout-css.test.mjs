import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const css = (
  await Promise.all(
    ['studio.css', 'tickets.css', 'board-theme.css'].map((file) =>
      readFile(new URL(`../../apps/web/src/features/board/${file}`, import.meta.url), 'utf8'),
    ),
  )
).join('\n');
const rule = (selector) =>
  [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, head]) => head.split(',').some((part) => part.trim() === selector))
    .map(([, , body]) => body)
    .join('\n');

test('board columns sit side by side in a grid', () => {
  assert.match(rule('.board-columns'), /display:\s*grid/);
});

test('the Configure board panel keeps its two-column form layout', () => {
  assert.match(rule('.board-settings-grid'), /display:\s*grid/);
  assert.match(rule('.board-column-editor'), /display:\s*flex/);
});
