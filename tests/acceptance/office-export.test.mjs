import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createContextFiles } from '../../apps/daemon/src/adapters/persistence/context-files.mjs';
import { officeText } from '../../apps/daemon/src/adapters/persistence/office-text.mjs';
import { splitSheets } from '../../apps/daemon/src/adapters/office-export.mjs';

const artifact = async (files, s, name, text) =>
  files.add(s, { name, mime: 'text/plain', data: Buffer.from(text).toString('base64') }, 'artifact', { exactUtf8Snapshot: true });

test('artifacts download as Word, PowerPoint and Excel files that read back', async () => {
  const files = createContextFiles(await mkdtemp(join(tmpdir(), 'convoy-office-')));
  const s = { id: 'chat-1' };
  const word = await artifact(files, s, 'artifact-a-v1.md', '# Board notes\n\nWe **agreed**.\n\n- Hire 3\n\n| Region | Q3 |\n|---|---|\n| EMEA | 508 |\n');
  const slides = await artifact(files, s, 'artifact-b-v1.md', '# Q3 review\n\nMonday\n\n---\n\n# Highlights\n\n- Revenue up 18%\n\nNotes: Say it slowly\n');
  const sheet = await artifact(files, s, 'artifact-c-v1.csv', '# Sheet: Revenue\nRegion,Q3,Share\n"North, America","497,000",12.5%\nTotal,=SUM(B2:B2),100%\n# Sheet: Notes\nDraft\n');

  const docx = await files.export(s, word.id, 'docx');
  assert.match(docx.mime, /wordprocessingml/);
  assert.equal(officeText(docx.bytes, 'docx').text, 'Board notes\nWe agreed.\n• Hire 3\n| Region | Q3 |\n| EMEA | 508 |');

  const pptx = await files.export(s, slides.id, 'pptx');
  const deck = officeText(pptx.bytes, 'pptx');
  assert.equal(deck.parts, 2);
  assert.match(deck.text, /Slide 1\nQ3 review\nMonday\n\nSlide 2\nHighlights\nRevenue up 18%\nNotes: Say it slowly/);

  const xlsx = await files.export(s, sheet.id, 'xlsx');
  assert.deepEqual(officeText(xlsx.bytes, 'xlsx'), {
    text: 'Sheet: Revenue\nRegion,Q3,Share\n"North, America",497000,0.125\nTotal,=SUM(B2:B2),1\n\nSheet: Notes\nDraft',
    parts: 2,
  });
  await assert.rejects(files.export(s, word.id, 'odt'), /docx, pptx or xlsx/);
});

test('one CSV is one sheet; repeated sheet names stay distinct', () => {
  assert.deepEqual(splitSheets('a,b\n1,2\n'), [{ name: 'Sheet1', rows: [['a', 'b'], ['1', '2']] }]);
  assert.deepEqual(
    splitSheets('# Sheet: Q3\nx\n# Sheet: q3\ny').map((sheet) => sheet.name),
    ['Q3', 'q3 2'],
  );
});
