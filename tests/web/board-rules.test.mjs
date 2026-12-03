import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
const source = await readFile(new URL('../../apps/web/src/features/workflows/board-rules.ts', import.meta.url), 'utf8');
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { boardRules, ruleSentence, sentenceText } = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));

const board = { id: 'b', projectIds: ['p'], columns: [{ id: 'doing', name: 'In progress' }, { id: 'review', name: 'In review' }] };
const rule = (id, when, extra = {}) => ({ id, projectId: 'p', when, if: [], then: { action: 'start_workflow', workflowId: 'w', workflowVersion: 1 }, enabled: true, ...extra });
const state = {
  workflows: [{ id: 'w', name: 'Team delivery' }],
  automationCapabilities: { events: [{ id: 'ticket_imported', label: 'Ticket imported' }] },
  automations: [
    rule('enter', { event: 'work.ticket_moved', boardId: 'b', columnId: 'doing' }),
    rule('bug', { event: 'ticket_created' }, { if: [{ field: 'workType', operator: 'equals', value: 'Bug' }] }),
    rule('other-board', { event: 'ticket_moved', boardId: 'x', columnId: 'doing' }),
    rule('other-project', { event: 'ticket_created' }, { projectId: 'q' }),
    rule('gone', { event: 'ticket_created' }, { deleted: true }),
  ],
};

test('a board shows its own and its project’s rules; a column only the rules that start there', () => {
  assert.deepEqual(boardRules(state, board).map(value => value.id), ['enter', 'bug']);
  assert.deepEqual(boardRules(state, board, 'doing').map(value => value.id), ['enter']);
  assert.deepEqual(boardRules(state, board, 'review'), []);
});

test('rules read as one sentence naming the column, condition and workflow', () => {
  assert.equal(sentenceText(ruleSentence(state, board, state.automations[0])), 'When a ticket enters In progress, start Team delivery');
  assert.equal(sentenceText(ruleSentence(state, board, state.automations[1])), 'When a ticket is created and its type is Bug, start Team delivery');
  const strong = ruleSentence(state, board, state.automations[0]).filter(part => part.strong).map(part => part.text);
  assert.deepEqual(strong, ['In progress', 'Team delivery']);
});

test('other events use their own label, and a missing workflow says so', () => {
  const imported = rule('i', { event: 'ticket_imported' }, { then: { action: 'start_workflow', workflowId: 'gone', workflowVersion: 1 } });
  assert.equal(sentenceText(ruleSentence(state, board, imported)), 'When Ticket imported, start an unavailable workflow');
});
