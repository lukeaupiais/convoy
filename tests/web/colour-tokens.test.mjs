import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';

const root = new URL('../../apps/web/src/', import.meta.url);
const tokens = 'shared/styles/tokens.css';
// A hex colour, or the named colours white and black used as values.
const literal = /#[0-9a-f]{3,8}\b|:\s*(?:white|black)\s*;|\s(?:white|black)\s*;/i;

test('web styles take colours from tokens.css', async () => {
  const files = (await readdir(root, { recursive: true })).filter(
    (file) => file.endsWith('.css') && file !== tokens,
  );
  assert.ok(files.length > 10);
  const offenders = [];
  for (const file of files) {
    const lines = (await readFile(new URL(file, root), 'utf8')).split('\n');
    lines.forEach((line, index) => {
      if (literal.test(line)) offenders.push(`${file}:${index + 1}: ${line.trim()}`);
    });
  }
  assert.deepEqual(offenders, [], 'Use a token from shared/styles/tokens.css instead.');
});
