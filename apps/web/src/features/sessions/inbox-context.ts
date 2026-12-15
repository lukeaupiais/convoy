import type { Session } from '../../shared/api/runtime';
import { toolName } from '../../shared/lib/tool-names';

type Event = Session['events'][number];

/** What the agent last said, so the preview shows why it is asking. */
export function lastMessage(events: Event[]) {
  const said = [...events].reverse().find((e) => e.type === 'assistant' && (e.text ?? '').trim());
  return said?.text?.trim();
}

export type RunStep = { name: string; detail?: string; ok: boolean };

/** The last few things the run did before it stopped to ask, newest last. */
export function recentSteps(events: Event[], limit = 3): RunStep[] {
  const requested = new Map<string, Event>();
  const steps: RunStep[] = [];
  for (const e of events) {
    if (e.type === 'tool_requested' && e.callId) requested.set(e.callId, e);
    if (e.type !== 'tool_result') continue;
    const call = e.callId ? requested.get(e.callId) : undefined;
    const tool = e.tool ?? call?.tool;
    if (!tool || tool === 'request_input' || tool === 'request_access') continue;
    const args = (call?.args ?? {}) as Record<string, unknown>;
    const detail = [args.command, args.path, args.query, args.url].find(
      (value): value is string => typeof value === 'string' && !!value,
    );
    steps.push({ name: toolName(tool), ...(detail ? { detail } : {}), ok: !e.isError });
  }
  return steps.slice(-limit);
}
