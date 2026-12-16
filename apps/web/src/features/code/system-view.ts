/**
 * The System view: a system viewer the runner's owner runs beside the runner and declares as
 * its `system-view` service (CONVOY_RUNNER_SERVICES), framed beside the code. It speaks a
 * small window-message protocol, so any viewer that serves it can be shown:
 * the viewer asks to open a file at a line, and Code tells it where the cursor is.
 * DeepThought's viewer serves it at /embedded/index.html (`deepthought-graph view`); told
 * the workspace's folder, it shows that repository's system, indexing it the first time
 * (`deepthought-graph view --workspaces DIR`).
 */
export const SYSTEM_VIEW_PATH = '/embedded/index.html';
/** The runner service the System view opens. */
export const SYSTEM_VIEW_SERVICE = 'system-view';

/** The viewer's page in the workspace, told which page frames it and which folder is open. */
export function systemViewPath(host: string, workspace?: string) {
  return `${SYSTEM_VIEW_PATH}?${new URLSearchParams({ host, ...(workspace ? { workspace } : {}) })}`;
}

export type SystemViewMessage = { type: 'ready' } | { type: 'open'; path: string; line?: number };

/** A message from the viewer, or undefined for anything else posted to the page. */
export function readSystemViewMessage(data: unknown): SystemViewMessage | undefined {
  if (!data || typeof data !== 'object') return undefined;
  const message = data as { type?: unknown; path?: unknown; line?: unknown };
  if (message.type === 'deepthought.ready') return { type: 'ready' };
  if (message.type !== 'deepthought.openFile' || typeof message.path !== 'string') return undefined;
  const path = message.path.replace(/^\.?\/+/, '');
  if (!path || path.split('/').includes('..')) return undefined;
  const line = Number(message.line);
  return { type: 'open', path, ...(Number.isInteger(line) && line > 0 ? { line } : {}) };
}

/** What Code tells the viewer when the cursor moves. */
export const cursorMessage = (path: string, line: number) => ({
  type: 'deepthought.cursor',
  path,
  line,
});
