/** Shareable hash routes for the app's pages. The Wiki keeps its own `#wiki?` links. */
export type AppPage =
  | 'Inbox'
  | 'My work'
  | 'Project board'
  | 'Chat'
  | 'Review'
  | 'Workflows'
  | 'Code'
  | 'Data'
  | 'Production'
  | 'Agents'
  | 'Memory'
  | 'Project settings'
  | 'Project agents'
  | 'Project secrets'
  | 'Project work types'
  | 'Project boards'
  | 'Project production'
  | 'Integrations'
  | 'Plugins'
  | 'AI apps'
  | 'Notifications'
  | 'Providers'
  | 'Environments';

export type AppRoute = {
  page: AppPage;
  /** Board, Workflows, Code and Data belong to a project: `#/projects/<id>/board`. */
  projectId?: string;
  conversationId?: string;
  /** The chat whose changes the Review page shows: `#/reviews/<id>`. */
  reviewId?: string;
  runId?: string;
  /** The board's view other than Board itself: `#/projects/<id>/board/list`. */
  boardView?: BoardView;
  /** Production's open view: `alerts`, `deploys`, or `errors/<id>` for one error. Errors when empty. */
  productionView?: string;
  ticket?: number;
  /** The memory document Settings › Memory opens: `#/settings/memory?doc=<id>`. */
  memoryId?: string;
};

export type BoardView = 'board' | 'list' | 'backlog' | 'timeline' | 'runs';
const boardViews: BoardView[] = ['list', 'backlog', 'timeline', 'runs'];

const pagePaths: [AppPage, string][] = [
  ['Inbox', 'inbox'],
  ['My work', 'my-work'],
  ['Project board', 'board'],
  ['Chat', 'chat'],
  ['Review', 'reviews'],
  ['Workflows', 'workflows'],
  ['Code', 'code'],
  ['Data', 'data'],
  ['Production', 'production'],
  ['Agents', 'settings/agents'],
  ['Memory', 'settings/memory'],
  ['Project settings', 'settings/project'],
  ['Project agents', 'settings/project/agents'],
  ['Project secrets', 'settings/project/secrets'],
  ['Project work types', 'settings/project/work-types'],
  ['Project boards', 'settings/project/boards'],
  ['Project production', 'settings/project/production'],
  ['Integrations', 'settings/integrations'],
  ['Plugins', 'settings/plugins'],
  ['AI apps', 'settings/ai-apps'],
  ['Notifications', 'settings/notifications'],
  ['Providers', 'settings/providers'],
  ['Environments', 'settings/environments'],
];

export function isAppPage(page: string): page is AppPage {
  return pagePaths.some(([p]) => p === page);
}

export function parseAppRoute(hash: string): AppRoute | null {
  if (!hash.startsWith('#/')) return null;
  const [path, query = ''] = hash.slice(2).split('?', 2);
  let segments: string[];
  try {
    segments = path.split('/').filter(Boolean).map(decodeURIComponent);
  } catch {
    return null;
  }
  let route: AppRoute | null = null;
  let projectId: string | undefined;
  if (
    segments[0] === 'projects' &&
    segments[1] &&
    ['board', 'workflows', 'code', 'data', 'production'].includes(segments[2])
  ) {
    projectId = segments[1];
    segments = segments.slice(2);
  }
  if (segments[0] === 'chat' && segments.length <= 2)
    route = segments[1] ? { page: 'Chat', conversationId: segments[1] } : { page: 'Chat' };
  else if (segments[0] === 'reviews' && segments.length === 2)
    route = { page: 'Review', reviewId: segments[1] };
  else if (
    segments[0] === 'board' &&
    segments.length === 2 &&
    boardViews.includes(segments[1] as BoardView)
  )
    route = { page: 'Project board', boardView: segments[1] as BoardView };
  else if (segments[0] === 'workflows' && segments.length === 3 && segments[1] === 'runs')
    route = { page: 'Workflows', runId: segments[2] };
  else if (
    segments[0] === 'production' &&
    ['alerts', 'deploys'].includes(segments[1]) &&
    segments.length === 2
  )
    route = { page: 'Production', productionView: segments[1] };
  else if (
    segments[0] === 'production' &&
    ['errors', 'deploys'].includes(segments[1]) &&
    segments.length === 3
  )
    route = { page: 'Production', productionView: `${segments[1]}/${segments[2]}` };
  else {
    const match = pagePaths.find(([, p]) => p === segments.join('/'));
    if (match) route = { page: match[0] };
  }
  if (!route) return null;
  if (projectId) route.projectId = projectId;
  const ticket = Number(new URLSearchParams(query).get('ticket'));
  if (Number.isSafeInteger(ticket) && ticket > 0) route.ticket = ticket;
  const doc = new URLSearchParams(query).get('doc');
  if (route.page === 'Memory' && doc) route.memoryId = doc;
  return route;
}

export function appRouteHash(route: AppRoute) {
  let path = pagePaths.find(([p]) => p === route.page)?.[1] ?? 'board';
  if (route.page === 'Chat' && route.conversationId)
    path += '/' + encodeURIComponent(route.conversationId);
  if (route.page === 'Review' && route.reviewId) path += '/' + encodeURIComponent(route.reviewId);
  if (route.page === 'Workflows' && route.runId) path += '/runs/' + encodeURIComponent(route.runId);
  if (route.page === 'Project board' && route.boardView && route.boardView !== 'board')
    path += '/' + route.boardView;
  if (route.page === 'Production' && route.productionView)
    path += '/' + route.productionView.split('/').map(encodeURIComponent).join('/');
  if (
    route.projectId &&
    ['Project board', 'Workflows', 'Code', 'Data', 'Production'].includes(route.page)
  )
    path = `projects/${encodeURIComponent(route.projectId)}/${path}`;
  return (
    '#/' +
    path +
    (route.ticket
      ? `?ticket=${route.ticket}`
      : route.memoryId
        ? `?doc=${encodeURIComponent(route.memoryId)}`
        : '')
  );
}
