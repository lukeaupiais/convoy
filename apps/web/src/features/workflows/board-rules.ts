import type { AutomationRule, Board, RuntimeState } from '../../shared/api/runtime';

/** The board events a rule can start from, in the words the rule's sentence uses. */
export const ruleEvents = [
  { id: 'ticket_moved', label: 'a ticket enters' },
  { id: 'ticket_created', label: 'a ticket is created' },
  { id: 'ticket_updated', label: 'a ticket is updated' },
] as const;

/** Fields a rule's "if" can check: what every board event carries. */
export const ruleFields = [
  { id: 'workType', label: 'type' },
  { id: 'status', label: 'status' },
] as const;

/** Events are stored by id or by their `work.` descriptor id; both mean the same event. */
export const eventId = (event: string) => event.replace(/^work\./, '');

/** Rules that act on this board (or on one of its columns), newest last. */
export function boardRules(state: RuntimeState, board: Board, columnId?: string) {
  return (state.automations ?? []).filter(
    (rule) =>
      !(rule as { deleted?: boolean }).deleted &&
      board.projectIds.includes(rule.projectId) &&
      (!rule.when.boardId || rule.when.boardId === board.id) &&
      (!columnId || rule.when.columnId === columnId),
  );
}

/** A piece of a rule's sentence; `strong` pieces name the column, value or workflow. */
export type SentencePart = { text: string; strong?: boolean };

/** The rule as one sentence: "When a ticket enters In progress, start Team delivery". */
export function ruleSentence(
  state: RuntimeState,
  board: Board,
  rule: Pick<AutomationRule, 'when' | 'if' | 'then'>,
): SentencePart[] {
  const event = eventId(rule.when.event);
  const column = board.columns.find((value) => value.id === rule.when.columnId);
  const parts: SentencePart[] = [{ text: 'When ' }];
  const known = ruleEvents.find((value) => value.id === event);
  if (event === 'ticket_moved' && column)
    parts.push({ text: 'a ticket enters ' }, { text: column.name, strong: true });
  else
    parts.push({
      text:
        known?.label.replace(/ enters$/, ' moves') ??
        state.automationCapabilities?.events.find((value) => value.id === rule.when.event)?.label ??
        'something happens',
    });
  rule.if.forEach((condition, index) => {
    const field =
      ruleFields.find((value) => value.id === condition.field)?.label ?? condition.field;
    const verb =
      condition.operator === 'equals'
        ? 'is'
        : condition.operator === 'notEquals'
          ? 'isn’t'
          : condition.operator === 'exists'
            ? 'is set'
            : condition.operator === 'greaterThan'
              ? 'is over'
              : 'is under';
    parts.push({ text: `${index ? ' and' : ' and its'} ${field} ${verb}` });
    if (condition.value !== undefined && condition.operator !== 'exists')
      parts.push({ text: ' ' }, { text: String(condition.value), strong: true });
  });
  const workflow = state.workflows.find((value) => value.id === rule.then.workflowId);
  parts.push(
    { text: ', start ' },
    { text: workflow?.name ?? 'an unavailable workflow', strong: true },
  );
  return parts;
}

export const sentenceText = (parts: SentencePart[]) => parts.map((part) => part.text).join('');
