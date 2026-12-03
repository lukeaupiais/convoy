import type { Session } from '../api/runtime';

export const readable = (value: unknown) =>
  typeof value === 'string' ? value : JSON.stringify(value, null, 2);

/** The lines that differ between two texts, with up to three unchanged lines around them. */
export function lineDiff(before: string, after: string) {
  const a = before.split('\n'),
    b = after.split('\n');
  let start = 0,
    end = 0;
  while (start < Math.min(a.length, b.length) && a[start] === b[start]) start++;
  while (
    end < Math.min(a.length - start, b.length - start) &&
    a[a.length - 1 - end] === b[b.length - 1 - end]
  )
    end++;
  return [
    ...a.slice(Math.max(0, start - 3), start).map((text) => ({ kind: 'context', text })),
    ...a.slice(start, a.length - end).map((text) => ({ kind: 'remove', text })),
    ...b.slice(start, b.length - end).map((text) => ({ kind: 'add', text })),
    ...b.slice(b.length - end, b.length - end + 3).map((text) => ({ kind: 'context', text })),
  ];
}

/** The file after an apply_patch's exact edits, or undefined when they can't be applied. */
export function patchPreview(before: string | undefined, value: unknown) {
  if (before === undefined || !Array.isArray(value)) return undefined;
  let next = before;
  for (const edit of value) {
    if (
      !edit ||
      typeof edit !== 'object' ||
      typeof (edit as { oldText?: unknown }).oldText !== 'string' ||
      typeof (edit as { newText?: unknown }).newText !== 'string'
    )
      return undefined;
    const { oldText, newText } = edit as { oldText: string; newText: string };
    const at = next.indexOf(oldText);
    if (at < 0 || next.indexOf(oldText, at + 1) >= 0) return undefined;
    next = next.slice(0, at) + newText + next.slice(at + oldText.length);
  }
  return next;
}

/**
 * What a file held when the agent last read it, if the write or patch awaiting `approvalId` is
 * based on that read. It lets an approval show a diff instead of the whole new file.
 */
export function contentBefore(events: Session['events'], approvalId: string) {
  const request = events.find(
    (e) => e.type === 'approval_requested' && e.approval?.id === approvalId,
  );
  const args = (request?.approval?.args ?? {}) as Record<string, unknown>;
  const reads = new Map<string, unknown>();
  let before: string | undefined;
  for (const e of events) {
    if (e === request) break;
    if (e.agentSessionId !== request?.agentSessionId) continue;
    if (e.type === 'tool_requested' && e.callId && e.tool === 'read_file')
      reads.set(e.callId, (e.args as Record<string, unknown> | undefined)?.path);
    if (e.type !== 'tool_result' || !e.callId || reads.get(e.callId) !== args.path) continue;
    const output = e.output as { text?: string; sha256?: string } | undefined;
    if (typeof output?.text === 'string' && output.sha256 === args.expectedHash)
      before = output.text;
  }
  return before;
}
