/** Results for the ⌘K menu, built only from what the app already has loaded. */
export type CommandTarget =
  | { kind: 'ticket'; id: number }
  | { kind: 'page'; page: string; projectId?: string; view?: 'board' | 'list' | 'runs' }
  | { kind: 'new-ticket'; projectId: string };

export type CommandItem = {
  id: string;
  group: 'Tickets' | 'Go to' | 'Actions';
  /** Short tag shown before the label, such as CVY-12. */
  tag: string;
  label: string;
  meta: string;
  target: CommandTarget;
};

export type CommandSource = {
  tickets: { id: number; title: string; status: string; projectId?: string }[];
  projects: { id: string; name: string }[];
  currentProjectId?: string;
  inboxCount: number;
  /** Runs that need the person, by project id. */
  runsNeedingYou?: Record<string, number>;
};

/** Fewer tickets with nothing typed, so the pages and New ticket stay in view. */
const ticketLimit = (query: string) => (query ? 6 : 4);
const globalPages = ['Inbox', 'My work', 'Chat', 'Workflows', 'Sessions'];
const projectViews = [
  ['Board', 'board'],
  ['List', 'list'],
  ['Runs', 'runs'],
] as const;

export function commandItems(source: CommandSource, query: string): CommandItem[] {
  const q = query.trim().toLowerCase();
  const matches = (text: string) => !q || text.toLowerCase().includes(q);
  const projectName = (id?: string) => source.projects.find((p) => p.id === id)?.name ?? '';
  const idQuery = /^(?:cvy-?)?(\d+)$/.exec(q)?.[1];

  const tickets = source.tickets
    .filter((t) =>
      q ? String(t.id) === idQuery || matches(t.title) : t.projectId === source.currentProjectId,
    )
    .sort(
      (a, b) => Number(String(b.id) === idQuery) - Number(String(a.id) === idQuery) || b.id - a.id,
    )
    .slice(0, ticketLimit(q))
    .map<CommandItem>((t) => ({
      id: `ticket:${t.id}`,
      group: 'Tickets',
      tag: `CVY-${t.id}`,
      label: t.title,
      meta: [t.status, projectName(t.projectId)].filter(Boolean).join(' · '),
      target: { kind: 'ticket', id: t.id },
    }));

  const projects = [...source.projects].sort(
    (a, b) => Number(b.id === source.currentProjectId) - Number(a.id === source.currentProjectId),
  );
  const pages: CommandItem[] = [
    ...projects.flatMap((p) =>
      projectViews.map<CommandItem>(([name, view]) => {
        const needsYou = view === 'runs' ? (source.runsNeedingYou?.[p.id] ?? 0) : 0;
        return {
          id: `page:${p.id}:${view}`,
          group: 'Go to',
          tag: 'Page',
          label: `${p.name} › ${name}`,
          meta: needsYou ? `${needsYou} need you` : '',
          target: { kind: 'page', page: 'Project board', projectId: p.id, view },
        };
      }),
    ),
    ...globalPages.map<CommandItem>((page) => ({
      id: `page:${page}`,
      group: 'Go to',
      tag: 'Page',
      label: page,
      meta: page === 'Inbox' && source.inboxCount ? String(source.inboxCount) : '',
      target: { kind: 'page', page },
    })),
  ].filter((item) => {
    if (q) return matches(item.label);
    // With nothing typed, offer the current project's views and the Inbox and My work.
    if (item.target.kind !== 'page') return false;
    return item.target.projectId
      ? item.target.projectId === source.currentProjectId
      : ['Inbox', 'My work'].includes(item.target.page);
  });

  const current = source.projects.find((p) => p.id === source.currentProjectId);
  const actions: CommandItem[] =
    current && matches(`New ticket in ${current.name}`)
      ? [
          {
            id: 'new-ticket',
            group: 'Actions',
            tag: 'Action',
            label: `New ticket in ${current.name}`,
            meta: '',
            target: { kind: 'new-ticket', projectId: current.id },
          },
        ]
      : [];

  return [...tickets, ...pages, ...actions];
}
