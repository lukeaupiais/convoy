import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Activity,
  Code2,
  Database,
  LayoutGrid,
  MessageSquare,
  SquarePen,
  Workflow,
  BookOpen,
  ChevronDown,
  ChevronRight,
  CircleUser,
  Inbox,
  Pin,
  Plus,
  Settings,
  PanelLeftClose,
  PanelLeftOpen,
  X,
} from 'lucide-react';
import { ConvoyMark } from '../shared/ui/ConvoyMark';
import { isSettingsPage } from './settings-pages';
import { SettingsNav } from './SettingsNav';
import { countLabel } from '../shared/lib/number';
type Props = {
  page: string;
  navigate: (page: string) => void;
  open: boolean;
  close: () => void;
  collapsed: boolean;
  toggle: () => void;
  pins: { id: number; title: string }[];
  inspect: (id: number) => void;
  unpin: (id: number) => void;
  projects: { id: string; name: string; placement: { mode: string }; production?: boolean }[];
  projectId?: string;
  openProject: (
    id: string,
    page:
      | 'Project board'
      | 'Chat'
      | 'Workflows'
      | 'Wiki'
      | 'Code'
      | 'Data'
      | 'Production'
      | 'Project settings',
  ) => void;
  inboxCount: number;
  search: ReactNode;
  /** The current project's harbour picture, shown above Settings while the sidebar is open. */
  harbour?: ReactNode;
  /** Opens the New project dialog; left out while Convoy can't take changes. */
  newProject?: () => void;
  /** The current project's recent chats under its Chats, like a project in ChatGPT and Claude. */
  chats?: { id: string; title: string; needsYou: boolean }[];
  /** Chats waiting for you in each project, shown on a closed project. */
  chatsNeedingYou?: Record<string, number>;
  chatId?: string;
  openChat?: (id: string) => void;
  newChat?: () => void;
};
export function Sidebar({
  page,
  navigate,
  open,
  close,
  collapsed,
  toggle,
  pins,
  inspect,
  unpin,
  projects,
  projectId,
  openProject,
  inboxCount,
  search,
  harbour,
  newProject,
  chats = [],
  chatsNeedingYou = {},
  chatId,
  openChat,
  newChat,
}: Props) {
  // Projects the person opened or closed by hand; the others follow the current project.
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const isExpanded = (id: string) => expanded[id] ?? id === projectId;
  const ref = useRef<HTMLElement>(null);
  const [small, setSmall] = useState(() => matchMedia('(max-width:800px)').matches);
  useEffect(() => {
    const media = matchMedia('(max-width:800px)');
    const update = () => setSmall(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  useEffect(() => {
    if (!small || !open) return;
    const previous = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>('button')?.focus();
    const trap = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
      if (e.key !== 'Tab') return;
      const nodes = [
        ...(ref.current?.querySelectorAll<HTMLElement>('button:not([disabled]),a[href],input') ??
          []),
      ].filter((n) => n.getClientRects().length);
      if (e.shiftKey && document.activeElement === nodes[0]) {
        e.preventDefault();
        nodes.at(-1)?.focus();
      } else if (!e.shiftKey && document.activeElement === nodes.at(-1)) {
        e.preventDefault();
        nodes[0]?.focus();
      }
    };
    document.addEventListener('keydown', trap);
    return () => {
      document.removeEventListener('keydown', trap);
      previous?.focus();
    };
  }, [small, open]);
  // Code and Data appear only where the project's work runs on a runner that holds its repository,
  // and Production only once the project has an error, alert, or deploy source.
  const projectViews = (project: { placement: { mode: string }; production?: boolean }) =>
    (
      [
        ['Project board', 'Board', LayoutGrid],
        ['Chat', 'Chats', MessageSquare],
        ['Workflows', 'Workflows', Workflow],
        ['Code', 'Code', Code2],
        ['Data', 'Data', Database],
        ['Production', 'Production', Activity],
        ['Wiki', 'Wiki', BookOpen],
      ] as const
    ).filter(
      ([view]) =>
        ((view !== 'Code' && view !== 'Data') || project.placement.mode !== 'none') &&
        (view !== 'Production' || project.production),
    );
  const navButton = (id: string, label: string, Icon: typeof BookOpen) => (
    <button
      key={id}
      title={label}
      aria-label={label}
      aria-current={page === id ? 'page' : undefined}
      onClick={() => navigate(id)}
    >
      <Icon size={17} />
      <span className="nav-label-text">{label}</span>
    </button>
  );
  return (
    <aside
      id="main-sidebar"
      ref={ref}
      className={`sidebar app-navigation ${open ? 'open' : ''}`}
      inert={small && !open}
      aria-label="Workspace sidebar"
    >
      <div className="sidebar-brand">
        <a
          className="brand"
          href="#"
          onClick={(e) => {
            e.preventDefault();
            navigate('Project board');
          }}
          aria-label="Convoy home"
        >
          <span className="brand-mark">
            <ConvoyMark />
          </span>
          <span className="brand-copy nav-label-text">
            <strong>Convoy</strong>
          </span>
        </a>
        <button className="drawer-close" aria-label="Close navigation" onClick={close}>
          <X size={18} />
        </button>
      </div>
      {isSettingsPage(page) ? (
        <SettingsNav
          page={page}
          navigate={navigate}
          projects={projects}
          projectId={projectId}
          openProject={openProject}
        />
      ) : (
        <>
          {search}
          <nav aria-label="Main navigation">
            {newChat && (
              <button
                title="New chat"
                aria-label="New chat"
                className="nav-new-chat"
                onClick={() => {
                  close();
                  newChat();
                }}
              >
                <SquarePen size={17} />
                <span className="nav-label-text">New chat</span>
              </button>
            )}
            <button
              title="Inbox"
              aria-label={inboxCount ? `Inbox, ${countLabel(inboxCount, 'item')}` : 'Inbox'}
              aria-current={page === 'Inbox' ? 'page' : undefined}
              onClick={() => navigate('Inbox')}
            >
              <Inbox size={17} />
              <span className="nav-label-text">Inbox</span>
              {!!inboxCount && <span className="sidebar-attention-count">{inboxCount}</span>}
            </button>
            {navButton('My work', 'My work', CircleUser)}
            {projects.length > 0 && (
              <div className="nav-section-label">
                <span className="nav-label-text">Projects</span>
                {newProject && (
                  <button
                    type="button"
                    className="nav-section-add"
                    aria-label="New project"
                    title="New project"
                    onClick={() => {
                      close();
                      newProject();
                    }}
                  >
                    <Plus size={14} aria-hidden="true" />
                  </button>
                )}
              </div>
            )}
            {projects.map((project) => (
              <div className="nav-project" key={project.id}>
                <button
                  className="nav-project-toggle"
                  title={project.name}
                  aria-expanded={isExpanded(project.id)}
                  onClick={() =>
                    setExpanded((ids) => ({ ...ids, [project.id]: !isExpanded(project.id) }))
                  }
                >
                  {isExpanded(project.id) ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                  <span className="nav-label-text">{project.name}</span>
                  {!isExpanded(project.id) && !!chatsNeedingYou[project.id] && (
                    <span
                      className="sidebar-attention-count"
                      aria-label={`${countLabel(chatsNeedingYou[project.id], 'chat')} need you`}
                    >
                      {chatsNeedingYou[project.id]}
                    </span>
                  )}
                </button>
                {isExpanded(project.id) &&
                  projectViews(project).map(([view, label, Icon]) => (
                    <Fragment key={view}>
                      <button
                        className="nav-project-view"
                        title={`${project.name} · ${label}`}
                        aria-label={`${project.name} ${label}`}
                        aria-current={
                          page === view && project.id === projectId && !(view === 'Chat' && chatId)
                            ? 'page'
                            : undefined
                        }
                        onClick={() => openProject(project.id, view)}
                      >
                        <Icon size={16} />
                        <span className="nav-label-text">{label}</span>
                        {view === 'Chat' &&
                          project.id !== projectId &&
                          !!chatsNeedingYou[project.id] && (
                            <span
                              className="sidebar-attention-count"
                              aria-label={`${countLabel(chatsNeedingYou[project.id], 'chat')} need you`}
                            >
                              {chatsNeedingYou[project.id]}
                            </span>
                          )}
                      </button>
                      {view === 'Chat' &&
                        project.id === projectId &&
                        openChat &&
                        chats.length > 0 &&
                        !collapsed && (
                          <div
                            className="nav-chats"
                            aria-label={`Recent ${project.name} chats`}
                            role="group"
                          >
                            {chats.map((chat) => (
                              <button
                                key={chat.id}
                                title={chat.title}
                                aria-current={
                                  page === 'Chat' && chat.id === chatId ? 'page' : undefined
                                }
                                onClick={() => {
                                  close();
                                  openChat(chat.id);
                                }}
                              >
                                {chat.needsYou && <i aria-label="Needs you" />}
                                <span>{chat.title}</span>
                              </button>
                            ))}
                          </div>
                        )}
                    </Fragment>
                  ))}
              </div>
            ))}
          </nav>
          {pins.length > 0 && (
            <section className="sidebar-pins" aria-label="Pinned tickets">
              <div className="nav-section-label">
                <Pin size={13} />
                <span className="nav-label-text">Pinned</span>
              </div>
              {pins.map((t) => (
                <div className="pinned-row" key={t.id}>
                  <button
                    title={`CVY-${t.id} · ${t.title}`}
                    aria-label={`Open pinned ticket ${t.title}`}
                    onClick={() => inspect(t.id)}
                  >
                    <Pin size={14} />
                    <span className="nav-label-text">{t.title}</span>
                  </button>
                  <button
                    className="unpin nav-label-text"
                    aria-label={`Unpin ${t.title}`}
                    onClick={() => unpin(t.id)}
                  >
                    <X size={12} />
                  </button>
                </div>
              ))}
            </section>
          )}
        </>
      )}
      {!collapsed && !isSettingsPage(page) && harbour}
      <div className="navigation-bottom">
        {!isSettingsPage(page) && (
          <nav aria-label="Configuration">
            <button
              title="Settings"
              aria-label="Settings"
              onClick={() => navigate('Project settings')}
            >
              <Settings size={17} />
              <span className="nav-label-text">Settings</span>
            </button>
          </nav>
        )}
        <button
          className="collapse-sidebar"
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          onClick={toggle}
        >
          {collapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
          <span className="nav-label-text">Collapse sidebar</span>
        </button>
      </div>
    </aside>
  );
}
