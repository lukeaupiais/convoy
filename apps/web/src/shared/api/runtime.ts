import { useEffect, useState } from 'react';
import type {
  CommandEnvelope,
  RuntimeAction,
  RuntimeCommandInputMap,
  RuntimeCommandResultMap,
  RuntimeState,
  Session,
} from '../../../../../packages/contracts/src';
import { client, reconnectLive, watchRuntime } from './live';

export type * from '../../../../../packages/contracts/src';
export { client } from './live';
let contextGeneration = 0;

export class RuntimeApiError extends Error {
  readonly code?: string;
  readonly status?: number;
  constructor(message: string, code?: string, status?: number) {
    super(message);
    this.name = 'RuntimeApiError';
    this.code = code;
    this.status = status;
  }
}

export async function api<T = unknown>(path: string, input?: object): Promise<T> {
  const response = await fetch(
    path,
    input
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Convoy-Client': client },
          body: JSON.stringify(input),
        }
      : { headers: { 'X-Convoy-Client': client } },
  );
  let value;
  try {
    value = await response.json();
  } catch (error) {
    if (!response.ok && response.status < 500 && response.status !== 409)
      throw new RuntimeApiError('Request failed.', undefined, response.status);
    throw error;
  }
  if (!response.ok)
    throw new RuntimeApiError(value?.error || 'Request failed', value?.code, response.status);
  return value as T;
}

export async function command<Action extends RuntimeAction>(
  action: Action,
  input: RuntimeCommandInputMap[Action],
) {
  if (action === 'claim') {
    const target = input as RuntimeCommandInputMap['claim'];
    const sessionId = target.sessionId ?? target.taskId;
    if (sessionId !== undefined) {
      const generation = contextGeneration;
      const snapshot = await api<RuntimeState>(
        `/api/runtime/${encodeURIComponent(String(sessionId))}`,
      );
      const session = snapshot.sessions.find((value) => String(value.id) === String(sessionId));
      if (session?.workflowRunId) {
        const run = (await command('getWorkflowRun', { workflowRunId: session.workflowRunId }))
          .result;
        if (generation !== contextGeneration)
          throw new RuntimeApiError(
            'You switched project or team while this was loading. Try again.',
          );
        if (
          run.independent &&
          !(run.lease?.ownedByCurrentCaller && run.lease.expiresAt > Date.now())
        )
          await command('claimWorkflowRun', { workflowRunId: run.id, label: target.label });
      }
      if (generation !== contextGeneration)
        throw new RuntimeApiError(
          'You switched project or team while this was loading. Try again.',
        );
    }
  }
  const fileMutation = [
    'saveSkillSource',
    'createSkillSource',
    'provisionSkillSnapshot',
    'saveStoredSkillToFolder',
  ].includes(action);
  let result: CommandEnvelope<RuntimeCommandResultMap[Action]>;
  try {
    result = await api<CommandEnvelope<RuntimeCommandResultMap[Action]>>('/api/runtime', {
      action,
      client,
      ...input,
    });
    if (fileMutation && result?.result == null)
      throw new RuntimeApiError(
        'We couldn’t tell whether this saved. Check it before trying again.',
        'UNCERTAIN',
      );
  } catch (error) {
    // A lost or unreadable reply cannot establish whether the runner committed files.
    // Known rejections retain their normal handling; never replay an unknown outcome.
    if (
      fileMutation &&
      (!(error instanceof RuntimeApiError) ||
        (error.status !== undefined && error.status >= 500) ||
        (error.status === 409 && !['CONFLICT', 'UNCERTAIN'].includes(error.code ?? '')))
    )
      throw new RuntimeApiError(
        'We couldn’t tell whether this saved. Check it before trying again.',
        'UNCERTAIN',
      );
    throw error;
  }
  if (action === 'selectActiveContext') {
    contextGeneration++;
    reconnectLive();
  }
  return result;
}

/** A pushed runtime view; the daemon sends changes, so nothing polls. */
export function useRuntime(
  taskId?: number | string,
  overview: boolean | 'attention' = false,
  enabled = true,
) {
  const view = taskId
    ? `session:${taskId}`
    : overview === 'attention'
      ? 'attention'
      : overview
        ? 'overview'
        : 'full';
  const [current, setCurrent] = useState<{
    view: string;
    state: RuntimeState | null;
    failed: boolean;
  }>({ view: '', state: null, failed: false });
  const [isRefreshing, setIsRefreshing] = useState(false);

  useEffect(() => {
    if (!enabled) {
      setIsRefreshing(false);
      return;
    }
    return watchRuntime(view, (state, failed) => {
      setCurrent({ view, state, failed });
      if (state && !failed) setIsRefreshing(false);
    });
  }, [view, enabled]);

  const failed = enabled && current.view === view && current.failed;
  const refresh = () => {
    if (!enabled) return;
    setIsRefreshing(true);
    reconnectLive();
  };
  return {
    state: current.state,
    error: failed
      ? 'Connection lost. Existing work may still be running. Reconnect before sending another command.'
      : '',
    isStale: !enabled || !current.state || current.view !== view || failed || isRefreshing,
    isRefreshing,
    refresh,
  };
}

export function owns(session?: Session) {
  return session?.lease?.client === client && session.lease.expiresAt > Date.now();
}
