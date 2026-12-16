import { Select } from '../shared/ui/Select';
import { Menu } from '../shared/ui/Menu';
import { useRestoreFocus } from '../shared/ui/useRestoreFocus';
import { isSettingsPage } from './settings-pages';
import {
  MyWorkPage,
  TicketDetails,
  TicketExecution,
  TicketMenuActions,
  TicketBreadcrumb,
  TicketPresence,
} from '../features/tickets';
import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ConfirmHost } from '../shared/ui/ConfirmDialog';
import {
  ArrowLeft,
  Check,
  CircleAlert,
  Copy,
  Link2,
  Menu as MenuIcon,
  Plus,
  X,
} from 'lucide-react';
import '../shared/styles/tokens.css';
import '../shared/styles/styles.css';
import '../shared/styles/minimal.css';
import { ChatWorkspace } from '../features/chat/ChatWorkspace';
import { PullRequestReview, ReviewPage } from '../features/review';
import { CodePage } from '../features/code';
import { DataPage, newDataQueryEvent } from '../features/data';
import { startChat } from '../features/chat/start-chat';
import { chatsNeedingYou, recentChats } from '../features/chat/recent-chats';
import { linkTicketToChat, ticketDraftFromMessage } from '../features/chat/ticket-from-message';
import { ProductionPage, ProductionSettings } from '../features/production';
import {
  InboxPage,
  NotificationSettings,
  useDesktopNotifications,
  useInbox,
  type AttentionTarget,
} from '../features/sessions';
import { Wiki, newWikiPageEvent, parseWikiLocation, wikiHref } from '../features/knowledge';
import { canLeaveAgents } from '../features/library';
import { SettingsPage } from './SettingsPage';
import { command, useRuntime, type ContextRef } from '../shared/api/runtime';
import { copyText, newId } from '../shared/lib/browser';
import { ProjectSettings } from '../features/projects/ProjectSettings';
import { ProjectSecrets } from '../features/projects/ProjectSecrets';
import { ProjectWorkTypes } from '../features/projects/ProjectWorkTypes';
import { NewProjectDialog } from '../features/projects/NewProjectDialog';
import {
  AiAppsSettings,
  ConnectedBoards,
  PluginSettings,
  finishPluginSignIn,
} from '../features/integrations';
import '../shared/styles/mobile.css';
import { Sidebar } from './Sidebar';
import { SidebarSearch } from './SidebarSearch';
import '../shared/styles/navigation.css';
import { BoardStudio } from '../features/board/BoardStudio';
import { Harbour, harbourSummary, ShippedNotice, useShippedNotice } from '../features/harbour';
import '../shared/styles/readability.css';
import '../shared/styles/identity.css';
import './connection.css';
import { ActiveContext } from '../features/access';
import { ProjectSwitcher } from '../features/access/ProjectSwitcher';
import { projectContexts } from '../features/access/project-contexts';
import { ticketNavigationReducer } from './ticket-navigation';
import { MemoryPage } from '../features/memory';
import { appRouteHash, isAppPage, parseAppRoute, type BoardView } from './routes';
import { errorMessage } from '../shared/lib/error';

type Status = 'Backlog' | 'Ready' | 'In progress' | 'In review' | 'Done';
type Task = {
  id: number;
  executionSessionId?: string;
  projectId?: string;
  title: string;
  description: string;
  status: string;
  label: string;
  agent: string;
  priority: string;
  remote: boolean;
};
function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}
function App() {
  useEffect(() => {
    const viewport = window.visualViewport;
    const update = () => {
      document.documentElement.style.setProperty(
        '--viewport-height',
        `${viewport?.height ?? window.innerHeight}px`,
      );
      document.documentElement.classList.toggle(
        'keyboard-open',
        (viewport?.height ?? window.innerHeight) < 500 &&
          ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName ?? ''),
      );
    };
    update();
    viewport?.addEventListener('resize', update);
    document.addEventListener('focusin', update);
    document.addEventListener('focusout', update);
    return () => {
      viewport?.removeEventListener('resize', update);
      document.removeEventListener('focusin', update);
      document.removeEventListener('focusout', update);
    };
  }, []);
  const [initialRoute] = useState(() => parseAppRoute(window.location.hash));
  const [page, setPageState] = useState<string>(() =>
    parseWikiLocation(window.location.hash) ? 'Wiki' : (initialRoute?.page ?? 'Project board'),
  );
  const [selected, setSelected] = useState<number | null>(initialRoute?.ticket ?? null);
  const [detailTicketId, setDetailTicketId] = useState<number>();
  const {
    state: liveRuntime,
    error: runtimeError,
    isStale: runtimeStale,
    isRefreshing: runtimeRefreshing,
    refresh: refreshRuntime,
  } = useRuntime(
    page === 'Project board' ? detailTicketId : undefined,
    page === 'Project board' ? detailTicketId === undefined : 'attention',
  );
  const inbox = useInbox(liveRuntime, !!runtimeError, page === 'Project board');
  useEffect(() => {
    setDetailTicketId(selected ?? undefined);
  }, [selected]);
  const [projectId, setProjectId] = useState('');
  const project =
    liveRuntime?.projects?.find((p) => p.id === projectId) ??
    liveRuntime?.projects?.find((p) => p.id === liveRuntime.activeContext?.projectId) ??
    liveRuntime?.projects?.[0];
  const tasks: Task[] = (liveRuntime?.tickets ?? []).map((t) => ({
    ...t,
    agent: t.agent,
    remote: liveRuntime?.runners.find((r) => r.id === t.runnerId)?.kind === 'ssh',
  }));
  const [shipped, dismissShipped] = useShippedNotice(liveRuntime?.pullRequests, tasks);
  const [collapsed, setCollapsed] = useState(() => read('convoy.sidebar.collapsed', false));
  const [pins, setPins] = useState<number[]>(() => {
    const value = read<unknown>('convoy.pins.v1', []);
    return Array.isArray(value) ? value.filter(Number.isSafeInteger) : [];
  });
  function toggleSidebar() {
    setCollapsed((v) => {
      try {
        localStorage.setItem('convoy.sidebar.collapsed', JSON.stringify(!v));
      } catch {}
      return !v;
    });
  }
  function togglePin(id: number) {
    setPins((ids) => {
      const next = ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
      try {
        localStorage.setItem('convoy.pins.v1', JSON.stringify(next));
      } catch {}
      return next;
    });
  }
  const projectName = (id?: string) =>
    liveRuntime?.projects.find((p) => p.id === id)?.name ?? 'Project';
  const [saving, setSaving] = useState(false);
  const createRequest = useRef('');
  function setPage(value: string) {
    if (value === page) return true;
    if (!canLeaveAgents()) return false;
    if (!window.dispatchEvent(new Event('convoy-wiki-leave', { cancelable: true }))) return false;
    if (value !== 'Workflows') setWorkflowRunId(undefined);
    setPageState(value);
    return true;
  }
  // Follow a project named by the address, making it the active context as the switcher does.
  function showProject(id?: string) {
    const target = liveRuntime?.projects.find((p) => p.id === id);
    if (!target) return;
    setProjectId(target.id);
    if (liveRuntime?.activeContext?.projectId !== target.id && !runtimeStale)
      void command('selectActiveContext', {
        context: { organizationId: target.organizationId, projectId: target.id },
      }).catch((e) => setToast(errorMessage(e), true));
  }
  const initialProjectShown = useRef(false);
  useEffect(() => {
    if (initialProjectShown.current || !liveRuntime) return;
    initialProjectShown.current = true;
    showProject(initialRoute?.projectId);
  }, [liveRuntime]);
  const routeProjects = (liveRuntime?.projects ?? [])
    .map((p) => `${p.id}:${p.organizationId}`)
    .join('|');
  useEffect(() => {
    const followWikiLink = (event?: Event) => {
      if (
        event &&
        (!canLeaveAgents() ||
          !window.dispatchEvent(new Event('convoy-wiki-leave', { cancelable: true })))
      ) {
        if (event instanceof HashChangeEvent) window.history.replaceState(null, '', event.oldURL);
        return;
      }
      window.dispatchEvent(new Event('convoy-wiki-route'));
      const route = parseWikiLocation(window.location.hash);
      if (!route) {
        // Only a hash change to a non-app location leaves the wiki; a runtime refresh must not.
        if (event && !parseAppRoute(window.location.hash))
          setPageState((current) => (current === 'Wiki' ? 'Project board' : current));
        return;
      }
      // Without an event this is a runtime refresh, which must not pull the page back to the wiki.
      if (event) setPageState('Wiki');
      showProject(route.projectId);
    };
    followWikiLink();
    window.addEventListener('hashchange', followWikiLink);
    return () => window.removeEventListener('hashchange', followWikiLink);
  }, [routeProjects, runtimeStale]);
  const [workflowRunId, setWorkflowRunId] = useState<string | undefined>(initialRoute?.runId);
  const [boardView, setBoardView] = useState<BoardView>(initialRoute?.boardView ?? 'board');
  const workflowContextKey = JSON.stringify([
    liveRuntime?.deployment?.id,
    liveRuntime?.currentUser?.id,
    liveRuntime?.activeContext?.organizationId,
    liveRuntime?.activeContext?.projectId,
  ]);
  const loadedWorkflowContext = useRef<string | undefined>(undefined);
  useEffect(() => {
    // The first loaded context keeps a deep-linked run; later context switches clear it.
    const previous = loadedWorkflowContext.current;
    if (!liveRuntime) return;
    loadedWorkflowContext.current = workflowContextKey;
    if (previous === undefined || previous === workflowContextKey) return;
    setWorkflowRunId(undefined);
  }, [workflowContextKey]);
  function openWorkflowRun(runId: string) {
    setWorkflowRunId(runId);
    navigate('Workflows');
  }
  const [newTask, setNewTask] = useState<Status | null>(null);
  const [creatingProject, setCreatingProject] = useState(false);
  const [newTaskDestination, setNewTaskDestination] = useState('');
  // A ticket started from a chat message: its draft, and the chat to link it back to.
  const [newTaskSource, setNewTaskSource] = useState<{
    sessionId: string;
    projectId?: string | null;
    title: string;
    description: string;
  } | null>(null);
  const [newTaskPlacement, setNewTaskPlacement] = useState<{
    boardId: string;
    columnId: string;
  } | null>(null);
  const [pendingPlacement, setPendingPlacement] = useState<{
    boardId: string;
    columnId: string;
    ticketId: number;
    revision: number;
  } | null>(null);
  // A short message at the foot of the page; a failure shows as an alert, not a tick.
  const [toast, setToastValue] = useState<{ text: string; error: boolean } | null>(null);
  const setToast = (text: string, error = false) => setToastValue(text ? { text, error } : null);
  // A plugin sign-in comes back to Convoy's address; finish it before anything else.
  useEffect(() => {
    void finishPluginSignIn().then(
      (message) =>
        message && setToastValue({ text: message, error: !message.startsWith('Connected') }),
    );
  }, []);
  async function selectContext(context: ContextRef, followWiki = true) {
    if (runtimeStale) return;
    if (!canLeaveAgents()) return;
    if (!window.dispatchEvent(new Event('convoy-wiki-leave', { cancelable: true }))) return;
    try {
      await command('selectActiveContext', { context });
      setProjectId(context.projectId);
      if (followWiki && page === 'Wiki')
        window.location.hash = wikiHref({ projectId: context.projectId });
    } catch (error) {
      setToast(errorMessage(error, 'Context selection failed.'), true);
    }
  }
  const [mobile, setMobile] = useState(false);
  const [ticketView, dispatchTicketNavigation] = React.useReducer(
    ticketNavigationReducer,
    'details',
  );
  const [ticketMenuOpen, setTicketMenuOpen] = useState(false);
  const [ticketRecoveryRequested, setTicketRecoveryRequested] = useState(false);
  const [ticketMenuCommandActive, setTicketMenuCommandActive] = useState(false);
  const ticketMenuCommandActiveRef = useRef(false);
  ticketMenuCommandActiveRef.current = ticketMenuCommandActive;
  const [chatConversationId, setChatConversationId] = useState(initialRoute?.conversationId ?? '');
  const [reviewId, setReviewId] = useState(initialRoute?.reviewId ?? '');
  const [productionView, setProductionView] = useState(initialRoute?.productionView ?? '');
  const [memoryId, setMemoryId] = useState(initialRoute?.memoryId ?? '');
  // Keep the address bar in step with the visible page so it can be shared, reloaded, and
  // navigated with Back and Forward.
  const routeHash = isAppPage(page)
    ? appRouteHash({
        page,
        projectId: project?.id,
        conversationId: page === 'Chat' ? chatConversationId || undefined : undefined,
        reviewId: page === 'Review' ? reviewId || undefined : undefined,
        runId: page === 'Workflows' ? workflowRunId : undefined,
        boardView: page === 'Project board' ? boardView : undefined,
        productionView: page === 'Production' ? productionView || undefined : undefined,
        memoryId: page === 'Memory' ? memoryId || undefined : undefined,
        ticket: selected ?? undefined,
      })
    : undefined;
  useEffect(() => {
    const { pathname, search, hash } = window.location;
    let next = routeHash;
    if (page === 'Wiki' && !parseWikiLocation(hash)) next = wikiHref({ projectId: project?.id });
    if (!next || hash === next) return;
    // A blank address, or an older link without its project, is rewritten in place so Back skips it.
    const current = parseAppRoute(hash);
    const replace =
      hash === '' ||
      hash === '#' ||
      (!!current &&
        !current.projectId &&
        appRouteHash({ ...current, projectId: project?.id }) === next);
    window.history[replace ? 'replaceState' : 'pushState'](null, '', pathname + search + next);
  });
  useEffect(() => {
    const followAppRoute = () => {
      const route = parseAppRoute(window.location.hash);
      if (!route) return;
      if (route.page !== page && !setPage(route.page)) {
        // The current page refused to close, so restore its address.
        if (routeHash) window.history.replaceState(null, '', routeHash);
        return;
      }
      if (route.page !== page) setMobile(false);
      showProject(route.projectId);
      setSelected(route.ticket ?? null);
      if (route.page === 'Chat') setChatConversationId(route.conversationId ?? '');
      if (route.page === 'Review') setReviewId(route.reviewId ?? '');
      if (route.page === 'Project board') setBoardView(route.boardView ?? 'board');
      if (route.page === 'Production') setProductionView(route.productionView ?? '');
      if (route.page === 'Memory') setMemoryId(route.memoryId ?? '');
      if (route.page === 'Workflows') {
        setWorkflowRunId(route.runId);
      }
    };
    window.addEventListener('hashchange', followAppRoute);
    return () => window.removeEventListener('hashchange', followAppRoute);
  });
  const startingChat = useRef(false);
  useEffect(() => {
    dispatchTicketNavigation({ type: 'ticket-selected' });
    setTicketMenuOpen(false);
    setTicketRecoveryRequested(false);
    setTicketMenuCommandActive(false);
  }, [selected]);
  useEffect(() => {
    if (toast && !pendingPlacement) {
      const t = setTimeout(() => setToast(''), 3500);
      return () => clearTimeout(t);
    }
  }, [toast, pendingPlacement]);

  useEffect(() => {
    if (!pendingPlacement) return;
    const ticket = liveRuntime?.tickets.find((value) => value.id === pendingPlacement.ticketId);
    if (ticket && ticket.revision !== pendingPlacement.revision)
      setPendingPlacement((p) => (p ? { ...p, revision: ticket.revision } : p));
  }, [liveRuntime, pendingPlacement]);
  useEffect(() => {
    if (newTask === null) {
      setNewTaskPlacement(null);
      setNewTaskDestination('');
      setNewTaskSource(null);
    }
  }, [newTask]);
  useEffect(() => {
    if (selected === null && newTask === null) return;
    const previous = document.activeElement as HTMLElement | null;
    const trap = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      if (document.querySelector('dialog[open]')) return;
      const nodes = Array.from(
        document.querySelectorAll<HTMLElement>(
          '.dialog button, .dialog input, .dialog select, .dialog textarea, .dialog summary',
        ),
      ).filter((n) => !n.hasAttribute('disabled') && n.getClientRects().length > 0);
      const first = nodes[0],
        last = nodes.at(-1);
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last?.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener('keydown', trap);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', trap);
      document.body.style.overflow = overflow;
      previous?.focus();
    };
  }, [selected, newTask]);
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (document.querySelector('dialog[open]')) return;
        if (ticketMenuCommandActiveRef.current) return;
        setSelected(null);
        setNewTask(null);
        setMobile(false);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);
  useEffect(() => {
    const handler = (event: Event) => {
      const id = String((event as CustomEvent).detail ?? '');
      if (!id) return;
      setChatConversationId(id);
      setPage('Chat');
      setMobile(false);
    };
    window.addEventListener('convoy:open-chat', handler);
    return () => window.removeEventListener('convoy:open-chat', handler);
  }, []);
  const current = tasks.find((t) => t.id === selected);
  useRestoreFocus(Boolean(current));
  useRestoreFocus(newTask !== null);
  const currentTicket = liveRuntime?.tickets.find((ticket) => ticket.id === selected);
  const currentExecution = liveRuntime?.sessions.find(
    (session) =>
      session.id === currentTicket?.executionSessionId &&
      session.activeTicketId === currentTicket?.id,
  );
  const linkedConversations =
    liveRuntime?.conversations?.filter((conversation) =>
      conversation.linkedTicketIds.includes(current?.id ?? -1),
    ) ?? [];
  function navigate(next: string) {
    if (ticketMenuCommandActiveRef.current) return;
    if (!setPage(next)) return;
    setSelected(null);
    setMobile(false);
  }
  async function openProject(id: string, next: string, chatId = '') {
    const choice =
      liveRuntime && projectContexts(liveRuntime).find((value) => value.project.id === id);
    if (choice && id !== project?.id) await selectContext(choice.context, false);
    // The wiki's address names its project; the hash change opens the page.
    if (next === 'Production') setProductionView('');
    // A project's Chats opens its list of chats.
    if (next === 'Chat') setChatConversationId(chatId);
    if (next === 'Wiki') window.location.hash = wikiHref({ projectId: id });
    else navigate(next);
  }
  async function openChat(id: number) {
    if (runtimeStale) return;
    try {
      const value = await command('openTicketConversation', { ticketId: id, requestId: newId() });
      setChatConversationId(value.result.id);
      navigate('Chat');
    } catch (e) {
      setToast(errorMessage(e), true);
    }
  }
  async function newChat() {
    if (runtimeStale || !liveRuntime || startingChat.current) return;
    startingChat.current = true;
    try {
      setChatConversationId(await startChat(liveRuntime, project?.id));
      navigate('Chat');
    } catch (e) {
      setToast(errorMessage(e), true);
    } finally {
      startingChat.current = false;
    }
  }
  function inspectConversation(id: string) {
    setChatConversationId(id);
    // A chat opens in its own project, so the sidebar and Chats list match it.
    const chatProject = liveRuntime?.conversations?.find((c) => c.id === id)?.projectId;
    if (chatProject && chatProject !== project?.id) void openProject(chatProject, 'Chat', id);
    else navigate('Chat');
  }
  function openReview(id: string) {
    setSelected(null);
    setReviewId(id);
    navigate('Review');
  }
  function openAttention(target: AttentionTarget) {
    if (target.kind === 'review') openReview(target.id);
    else if (target.kind === 'conversation') inspectConversation(target.id);
    else if (target.kind === 'ticket') setSelected(target.id);
    else if (target.id) openWorkflowRun(target.id);
    else navigate('Workflows');
  }
  useDesktopNotifications(inbox.state, inbox.items, openAttention);

  /** The open ticket's address, which opens it straight away. */
  async function copyLink() {
    try {
      await copyText(window.location.href);
      setToast('Link copied');
    } catch {
      setToast('Clipboard unavailable.', true);
    }
  }
  async function copyCommand() {
    try {
      await copyText(`npm run attach -- CVY-${selected} --read-only`);
      setToast('Terminal command copied. Run it from the Convoy folder.');
    } catch {
      setToast('Clipboard unavailable.', true);
    }
  }
  const pageTitle =
    (
      {
        'Project board': 'Board',
        'Project settings': 'General',
        'Project agents': 'Agents',
        'Project secrets': 'Secrets',
        'Project work types': 'Work types',
        'Project boards': 'Connected boards',
        'Project production': 'Production',
        Agents: 'Agent profiles',
        Review: 'Review changes',
      } as Record<string, string>
    )[page] ?? page;
  // Opening a page from inside another (an Inbox item, a run) removes the control that was
  // used, which drops focus to the body. Put it on the main region, as the skip link does.
  const shownPage = useRef('');
  useEffect(() => {
    const key = [page, workflowRunId, chatConversationId, reviewId].join(' ');
    const first = !shownPage.current;
    if (shownPage.current === key) return;
    shownPage.current = key;
    if (first) return;
    const frame = requestAnimationFrame(() => {
      if (document.activeElement === document.body)
        document.getElementById('main-content')?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [page, workflowRunId, chatConversationId, reviewId]);
  // Switching between a ticket's details and its workflow replaces what was focused: land on
  // the button that switches back (Ticket), or on the workflow button when returning.
  const shownTicketView = useRef(ticketView);
  useEffect(() => {
    if (shownTicketView.current === ticketView) return;
    shownTicketView.current = ticketView;
    const frame = requestAnimationFrame(() => {
      if (document.activeElement !== document.body) return;
      document
        .querySelector<HTMLElement>(
          ticketView === 'details' ? '.ticket-context-action' : '.ticket-back',
        )
        ?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [ticketView]);
  // Name the tab after what is open, so tabs and history entries can be told apart.
  useEffect(() => {
    document.title = current
      ? `CVY-${current.id} ${current.title} · Convoy`
      : `${pageTitle} · Convoy`;
  }, [current?.id, current?.title, pageTitle]);
  const placementBoard = newTaskPlacement
    ? liveRuntime?.boards.find((board) => board.id === newTaskPlacement.boardId)
    : undefined;
  const boardDefaultConnection =
    placementBoard?.creationPolicy?.mode === 'connection'
      ? liveRuntime?.ticketConnections?.find(
          (connection) =>
            connection.id === placementBoard.creationPolicy?.connectionId && connection.enabled,
        )
      : undefined;
  const selectedDestination = newTaskDestination || boardDefaultConnection?.id || 'convoy';
  return (
    <div className={`app ${collapsed ? 'nav-collapsed' : ''}`}>
      <a
        className="skip-link"
        href="#main-content"
        onClick={(event) => {
          // The app routes by hash, so focus the content without changing it.
          event.preventDefault();
          document.getElementById('main-content')?.focus();
        }}
      >
        Skip to content
      </a>
      {mobile && <div className="scrim" onClick={() => setMobile(false)} />}
      <Sidebar
        page={page}
        navigate={navigate}
        open={mobile}
        close={() => setMobile(false)}
        collapsed={collapsed}
        toggle={toggleSidebar}
        pins={pins.map((id) => tasks.find((t) => t.id === id)).filter((t): t is Task => !!t)}
        inspect={(id) => {
          setMobile(false);
          setSelected(id);
        }}
        unpin={togglePin}
        projects={
          liveRuntime
            ? projectContexts(liveRuntime).map(({ project }) => ({
                ...project,
                production: !!liveRuntime.productionSources?.some(
                  (source) => source.projectId === project.id,
                ),
              }))
            : []
        }
        projectId={project?.id}
        openProject={(id, next) => void openProject(id, next)}
        newProject={liveRuntime && !runtimeStale ? () => setCreatingProject(true) : undefined}
        chats={liveRuntime ? recentChats(liveRuntime, project?.id) : []}
        chatsNeedingYou={liveRuntime ? chatsNeedingYou(liveRuntime) : {}}
        chatId={chatConversationId}
        openChat={inspectConversation}
        newChat={liveRuntime && !runtimeStale ? () => void newChat() : undefined}
        inboxCount={inbox.items.length}
        harbour={
          liveRuntime &&
          project && (
            <Harbour
              projectName={project.name}
              summary={harbourSummary(
                liveRuntime.tickets,
                liveRuntime.sessions,
                project.id,
                liveRuntime.pullRequests,
              )}
              openInbox={() => navigate('Inbox')}
              openBoard={() => void openProject(project.id, 'Project board')}
            />
          )
        }
        search={
          <SidebarSearch
            state={liveRuntime}
            projectId={project?.id}
            collapsed={collapsed && !mobile}
            expand={toggleSidebar}
            openTicket={(id) => {
              setMobile(false);
              setSelected(id);
            }}
            openChat={inspectConversation}
          />
        }
      />
      <main id="main-content" tabIndex={-1}>
        <header className="topbar">
          <div className="breadcrumb">
            <button
              className="mobile-menu"
              aria-label="Open navigation"
              aria-expanded={mobile}
              aria-controls="main-sidebar"
              onClick={() => setMobile(true)}
            >
              <MenuIcon size={20} />
            </button>
            {page === 'Project board' && liveRuntime && project ? (
              <>
                <ProjectSwitcher
                  state={liveRuntime}
                  projectId={project.id}
                  runtimeAvailable={!runtimeStale}
                  selectContext={(context) => void selectContext(context)}
                  createProject={() => setCreatingProject(true)}
                  manageProject={() => navigate('Project settings')}
                />
                <span className="board-context-divider" aria-hidden="true">
                  /
                </span>
                <span id="board-context-slot" />
              </>
            ) : page === 'Workflows' && liveRuntime && project ? (
              <>
                <ProjectSwitcher
                  state={liveRuntime}
                  projectId={project.id}
                  runtimeAvailable={!runtimeStale}
                  selectContext={(context) => void selectContext(context)}
                  createProject={() => setCreatingProject(true)}
                  manageProject={() => navigate('Project settings')}
                />
                <span className="board-context-divider" aria-hidden="true">
                  /
                </span>
                <span id="workflow-context-slot" className="workflow-context-slot" />
              </>
            ) : page === 'Data' ? (
              <>
                <strong>{pageTitle}</strong>
                <span className="board-context-divider" aria-hidden="true">
                  /
                </span>
                <span id="data-context-slot" />
              </>
            ) : (
              <strong>{pageTitle}</strong>
            )}
            {liveRuntime &&
              page !== 'Project board' &&
              page !== 'Workflows' &&
              page !== 'Wiki' &&
              !isSettingsPage(page) && (
                <ActiveContext
                  state={liveRuntime}
                  projectId={project?.id}
                  runtimeAvailable={!runtimeStale}
                  selectContext={(context) => void selectContext(context)}
                  acceptInvitation={async (token) => {
                    if (runtimeStale) throw new Error('Reconnect before making changes.');
                    await command('acceptInvitation', { token });
                  }}
                  createInvitation={async (input) => {
                    if (runtimeStale) throw new Error('Reconnect before making changes.');
                    const result = await command('createInvitation', input);
                    return result.result;
                  }}
                  createTeam={async (input) => {
                    if (runtimeStale) throw new Error('Reconnect before making changes.');
                    const result = await command('createTeam', input);
                    return result.result;
                  }}
                />
              )}
          </div>
          <div className="top-actions">
            {page === 'Chat' ? null : page === 'Wiki' ? (
              <button
                className="primary"
                disabled={!project || runtimeStale}
                onClick={() => window.dispatchEvent(new Event(newWikiPageEvent))}
              >
                <Plus size={15} aria-hidden="true" />
                <span className="topbar-action-label">New page</span>
              </button>
            ) : page === 'Data' && project?.database ? (
              <button
                className="secondary"
                onClick={() => window.dispatchEvent(new Event(newDataQueryEvent))}
              >
                <Plus size={15} aria-hidden="true" />
                <span className="topbar-action-label">New query</span>
              </button>
            ) : page === 'Project board' ? (
              <button
                className="primary"
                disabled={!project || runtimeStale}
                onClick={() => {
                  createRequest.current = newId();
                  setNewTask('Backlog');
                }}
              >
                <Plus size={15} aria-hidden="true" />
                <span className="topbar-action-label">New ticket</span>
              </button>
            ) : page === 'Workflows' ? (
              <span id="workflow-actions-slot" className="workflow-actions-slot" />
            ) : null}
          </div>
        </header>
        {runtimeError && (
          <section className="connection-notice" role="alert" aria-live="polite">
            <div>
              <strong>{liveRuntime ? 'Connection lost' : 'Can’t reach Convoy'}</strong>
              <p>
                {liveRuntime
                  ? 'Showing the last state Convoy sent. Work may still be running, so reconnect before making changes.'
                  : 'Convoy isn’t running or can’t be reached. Start it, then reconnect.'}
              </p>
            </div>
            <button
              type="button"
              className="secondary"
              disabled={runtimeRefreshing}
              onClick={refreshRuntime}
            >
              {runtimeRefreshing ? 'Refreshing…' : 'Reconnect'}
            </button>
            <details>
              <summary>Troubleshooting</summary>
              <p>
                If Convoy is stopped, run <code>npm run server</code> from its directory.
              </p>
            </details>
          </section>
        )}

        {page === 'Project agents' && project && liveRuntime && (
          <section className="runtime-page project-settings-page">
            <fieldset
              className="stale-settings-controls"
              disabled={runtimeStale}
              style={{ border: 0, margin: 0, minWidth: 0, padding: 0 }}
            >
              <ProjectSettings
                key={project.id}
                section="agents"
                project={project}
                state={liveRuntime}
                onManageAgents={() => navigate('Agents')}
              />
            </fieldset>
          </section>
        )}
        {page === 'Project work types' && project && liveRuntime && (
          <section className="runtime-page project-settings-page">
            <fieldset
              className="stale-settings-controls"
              disabled={runtimeStale}
              style={{ border: 0, margin: 0, minWidth: 0, padding: 0 }}
            >
              <ProjectWorkTypes key={project.id} project={project} state={liveRuntime} />
            </fieldset>
          </section>
        )}
        {page === 'Project boards' && project && liveRuntime && (
          <section className="runtime-page project-settings-page">
            <fieldset
              className="stale-settings-controls"
              disabled={runtimeStale}
              style={{ border: 0, margin: 0, minWidth: 0, padding: 0 }}
            >
              <ConnectedBoards key={project.id} project={project} state={liveRuntime} />
            </fieldset>
          </section>
        )}
        {page === 'Project secrets' && project && liveRuntime && (
          <section className="runtime-page project-settings-page">
            <fieldset
              className="stale-settings-controls"
              disabled={runtimeStale}
              style={{ border: 0, margin: 0, minWidth: 0, padding: 0 }}
            >
              <ProjectSecrets key={project.id} project={project} state={liveRuntime} />
            </fieldset>
          </section>
        )}
        {page === 'Project production' && project && liveRuntime && (
          <section className="runtime-page project-settings-page">
            <fieldset
              className="stale-settings-controls"
              disabled={runtimeStale}
              style={{ border: 0, margin: 0, minWidth: 0, padding: 0 }}
            >
              <ProductionSettings key={project.id} state={liveRuntime} projectId={project.id} />
            </fieldset>
          </section>
        )}
        {page === 'Project settings' && project && liveRuntime && (
          <section className="runtime-page project-settings-page">
            <fieldset
              className="stale-settings-controls"
              disabled={runtimeStale}
              style={{ border: 0, margin: 0, minWidth: 0, padding: 0 }}
            >
              <ProjectSettings
                key={project.id}
                section="general"
                project={project}
                state={liveRuntime}
                onChangeCode={() => navigate('Project agents')}
              />
            </fieldset>
          </section>
        )}

        {page !== 'My work' && page !== 'Inbox' && !liveRuntime && !runtimeError && (
          <p className="field-hint page-loading" role="status">
            Loading…
          </p>
        )}
        {page === 'Project board' && liveRuntime && project && (
          <BoardStudio
            key={`${workflowContextKey}:${project.id}`}
            state={liveRuntime}
            projectId={project.id}
            tickets={tasks as never}
            projectName={projectName}
            onSelectTicket={setSelected}
            onNewTicket={(boardId, columnId) => {
              if (runtimeStale) return;
              createRequest.current = newId();
              setNewTaskPlacement({ boardId, columnId });
              setNewTask('Backlog');
            }}
            onManageIntegrations={() => navigate('Integrations')}
            runtimeAvailable={!runtimeStale}
            view={boardView}
            setView={setBoardView}
            onOpenRun={(target) =>
              target.kind === 'ticket' ? setSelected(target.id) : openWorkflowRun(target.id)
            }
          />
        )}
        {page === 'My work' && (
          <MyWorkPage state={liveRuntime} unavailable={!!runtimeError} openTicket={setSelected} />
        )}
        {page === 'Inbox' && <InboxPage inbox={inbox} open={openAttention} />}
        {page === 'Chat' && liveRuntime && (
          <ChatWorkspace
            state={liveRuntime}
            selectedId={chatConversationId}
            select={setChatConversationId}
            projectId={project?.id}
            create={() => void newChat()}
            openTicket={setSelected}
            openWorkflowRun={openWorkflowRun}
            openReview={openReview}
            openProviders={() => navigate('Providers')}
            openAgents={() => navigate('Agents')}
            createTicket={(conversation, text) => {
              setNewTaskSource({
                sessionId: conversation.sessionId,
                projectId: conversation.projectId,
                ...ticketDraftFromMessage(text),
              });
              setNewTask('Backlog');
            }}
          />
        )}
        {page === 'Review' &&
          liveRuntime &&
          (reviewId.startsWith('pull-') ? (
            <PullRequestReview
              key={reviewId}
              state={liveRuntime}
              linkId={reviewId.slice('pull-'.length)}
              runtimeAvailable={!runtimeStale}
              openChat={inspectConversation}
            />
          ) : reviewId ? (
            <ReviewPage
              key={reviewId}
              state={liveRuntime}
              sessionId={reviewId}
              runtimeAvailable={!runtimeStale}
              openChat={inspectConversation}
            />
          ) : (
            <p className="review-empty">Open a review from the Inbox or a chat.</p>
          ))}
        {page === 'Code' && project && (
          <React.Suspense fallback={<p role="status">Loading code…</p>}>
            <CodePage key={project.id} projectId={project.id} runtimeAvailable={!runtimeStale} />
          </React.Suspense>
        )}
        {page === 'Data' && project && (
          <React.Suspense fallback={<p role="status">Loading data…</p>}>
            <DataPage
              key={project.id}
              project={project}
              secrets={(liveRuntime?.projectSecrets ?? []).filter(
                (secret) => secret.projectId === project.id,
              )}
              runtimeAvailable={!runtimeStale}
            />
          </React.Suspense>
        )}
        {page === 'Production' && project && liveRuntime && (
          <ProductionPage
            key={project.id}
            state={liveRuntime}
            projectId={project.id}
            view={productionView}
            setView={setProductionView}
            openTicket={setSelected}
            runtimeAvailable={!runtimeStale}
          />
        )}
        {page === 'Workflows' && (
          <SettingsPage
            key={`workflow-settings:${workflowContextKey}`}
            runtime={{ state: liveRuntime, error: runtimeError, isStale: runtimeStale }}
            view="Workflows"
            projectId={project?.id}
            workflowRunId={workflowRunId}
            onOpenConversation={inspectConversation}
            onOpenTicket={setSelected}
            onWorkflowRunChange={setWorkflowRunId}
          />
        )}
        {page === 'Environments' && (
          <SettingsPage
            key="environment-settings"
            view="Environments"
            runtime={{ state: liveRuntime, error: runtimeError, isStale: runtimeStale }}
          />
        )}
        {page === 'Providers' && (
          <SettingsPage
            key="provider-settings"
            view="Providers"
            runtime={{ state: liveRuntime, error: runtimeError, isStale: runtimeStale }}
          />
        )}
        {page === 'Integrations' && (
          <SettingsPage
            key="integration-settings"
            view="Integrations"
            runtime={{ state: liveRuntime, error: runtimeError, isStale: runtimeStale }}
          />
        )}
        {page === 'Plugins' && liveRuntime && (
          <section className="runtime-page">
            <PluginSettings state={liveRuntime} />
          </section>
        )}
        {page === 'AI apps' && liveRuntime && (
          <section className="runtime-page">
            <AiAppsSettings state={liveRuntime} />
          </section>
        )}
        {page === 'Notifications' && (
          <section className="runtime-page">
            <NotificationSettings />
          </section>
        )}
        {page === 'Wiki' && liveRuntime && (
          <React.Suspense fallback={<p role="status">Loading wiki…</p>}>
            <Wiki key={project?.id ?? 'wiki'} state={liveRuntime} projectId={project?.id} />
          </React.Suspense>
        )}
        {page === 'Memory' && liveRuntime && (
          <section className="runtime-page memory-runtime-page">
            <MemoryPage state={liveRuntime} documentId={memoryId || undefined} />
          </section>
        )}
        {page === 'Agents' && (
          <SettingsPage
            key={project?.id ?? 'agent-settings'}
            runtime={{ state: liveRuntime, error: runtimeError, isStale: runtimeStale }}
            view="Agents"
            projectId={project?.id}
          />
        )}
      </main>
      {current && (
        <div
          className="modal-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !ticketMenuCommandActive) setSelected(null);
          }}
        >
          <section
            className={`detail task-detail ticket-detail dialog${ticketView === 'details' ? ' ticket-workspace-dialog' : ''}`}
            role="dialog"
            aria-modal="true"
            aria-label={`Ticket CVY-${current.id}`}
          >
            <div className="detail-top">
              {currentTicket ? (
                <TicketBreadcrumb
                  ticket={currentTicket}
                  tickets={liveRuntime?.tickets ?? []}
                  projectName={projectName(current.projectId)}
                  connections={liveRuntime?.ticketConnections}
                  onSelectTicket={setSelected}
                />
              ) : (
                <span className="task-id">
                  {projectName(current.projectId)} / CVY-{current.id}
                </span>
              )}
              <span className="ticket-window-controls">
                {currentTicket && (
                  <TicketPresence
                    state={liveRuntime}
                    ticket={currentTicket}
                    session={currentExecution}
                  />
                )}
                <button
                  type="button"
                  aria-label="Copy link"
                  title="Copy link"
                  onClick={() => void copyLink()}
                >
                  <Link2 size={15} aria-hidden="true" />
                </button>
                <Menu
                  label="Ticket options"
                  open={ticketMenuOpen}
                  onOpenChange={setTicketMenuOpen}
                  closeOnSelect={false}
                  locked={ticketMenuCommandActive}
                >
                  <button
                    disabled={ticketMenuCommandActive}
                    onClick={() => {
                      togglePin(current.id);
                      setTicketMenuOpen(false);
                    }}
                  >
                    {pins.includes(current.id) ? 'Unpin' : 'Pin to sidebar'}
                  </button>
                  {linkedConversations.length === 0 ? (
                    <button disabled={ticketMenuCommandActive} onClick={() => openChat(current.id)}>
                      Open chat
                    </button>
                  ) : (
                    linkedConversations.map((conversation) => (
                      <button
                        key={conversation.id}
                        disabled={ticketMenuCommandActive}
                        onClick={() => inspectConversation(conversation.id)}
                      >
                        {linkedConversations.length === 1 ? 'Open chat' : conversation.title}
                      </button>
                    ))
                  )}
                  {liveRuntime && currentTicket && (
                    <TicketMenuActions
                      key={current.id}
                      state={liveRuntime}
                      ticket={currentTicket}
                      session={currentExecution}
                      runtimeAvailable={!runtimeStale}
                      onExecutionDetails={() => {
                        setTicketRecoveryRequested(false);
                        dispatchTicketNavigation({ type: 'show', view: 'execution' });
                        setTicketMenuOpen(false);
                      }}
                      onRecovery={() => {
                        setTicketRecoveryRequested(true);
                        dispatchTicketNavigation({ type: 'show', view: 'execution' });
                        setTicketMenuOpen(false);
                      }}
                      onActionComplete={() => setTicketMenuOpen(false)}
                      onWorkingChange={setTicketMenuCommandActive}
                    />
                  )}
                  {currentExecution && (
                    <button
                      disabled={ticketMenuCommandActive}
                      onClick={() => {
                        dispatchTicketNavigation({ type: 'show', view: 'terminal' });
                        setTicketMenuOpen(false);
                      }}
                    >
                      Terminal
                    </button>
                  )}
                </Menu>
                <button
                  autoFocus
                  aria-label="Close ticket"
                  disabled={ticketMenuCommandActive}
                  onClick={() => setSelected(null)}
                >
                  <X size={16} />
                </button>
              </span>
            </div>
            <div className="inspector-pane">
              {ticketView === 'details' && liveRuntime && currentTicket && (
                <TicketDetails
                  key={current.id}
                  state={liveRuntime}
                  ticket={currentTicket}
                  onOpenWorkflowRun={openWorkflowRun}
                  onOpenReview={openReview}
                  onOpenConversation={inspectConversation}
                  runtimeAvailable={!runtimeStale}
                  onSelectTicket={(id) => {
                    setSelected(id);
                    dispatchTicketNavigation({ type: 'show', view: 'details' });
                  }}
                />
              )}
              {ticketView === 'execution' && liveRuntime && currentTicket && (
                <>
                  <button
                    className="ticket-back"
                    onClick={() => dispatchTicketNavigation({ type: 'show', view: 'details' })}
                  >
                    <ArrowLeft size={13} />
                    Ticket
                  </button>
                  <TicketExecution
                    key={current.id}
                    state={liveRuntime}
                    ticket={currentTicket}
                    runtimeAvailable={!runtimeStale}
                    onOpenWorkflowRun={openWorkflowRun}
                    focusRecovery={ticketRecoveryRequested}
                    onOpenTicketMessages={() => {
                      dispatchTicketNavigation({ type: 'show', view: 'details' });
                      requestAnimationFrame(() => {
                        const messages = document.getElementById(`ticket-messages-${current.id}`);
                        messages?.focus();
                        messages?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                      });
                    }}
                  />
                </>
              )}
              {ticketView === 'terminal' && currentExecution && (
                <div className="terminal-preview">
                  <button
                    className="ticket-back"
                    onClick={() => dispatchTicketNavigation({ type: 'show', view: 'details' })}
                  >
                    <ArrowLeft size={13} />
                    Ticket
                  </button>
                  <code>npm run attach -- CVY-{current.id} --read-only</code>
                  <button className="secondary" onClick={copyCommand}>
                    <Copy size={14} />
                    Copy
                  </button>
                </div>
              )}
            </div>
          </section>
        </div>
      )}
      {creatingProject && liveRuntime && !runtimeStale && (
        <NewProjectDialog
          state={liveRuntime}
          onClose={() => setCreatingProject(false)}
          onCreated={async (created, start) => {
            await selectContext(
              { organizationId: created.organizationId, projectId: created.id },
              false,
            );
            navigate(start === 'import' ? 'Project boards' : 'Project board');
            setToast(`${created.name} created.`);
          }}
        />
      )}
      {newTask && (
        <div
          className="modal-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setNewTask(null);
          }}
        >
          <section
            className="new-task-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="Create ticket"
          >
            <form
              className="new-task dialog"
              onSubmit={async (e) => {
                e.preventDefault();
                if (saving || !project || runtimeStale) return;
                const data = new FormData(e.currentTarget);
                setSaving(true);
                createRequest.current ||= newId();
                try {
                  const createResult = await command('createTicket', {
                    projectId: String(data.get('projectId')),
                    requestId: createRequest.current,
                    title: String(data.get('title')).trim(),
                    boardId: newTaskPlacement?.boardId,
                    destination: String(data.get('destination') ?? 'convoy'),
                    description: String(data.get('description')),
                    status: newTask,
                    label: String(data.get('label')),
                    agent: String(data.get('agent')),
                    priority: 'Medium',
                  });
                  const createdTicket = createResult.result;
                  if (newTaskSource) {
                    createRequest.current = '';
                    setNewTask(null);
                    try {
                      await linkTicketToChat(newTaskSource.sessionId, createdTicket.id);
                      setToast(`Created CVY-${createdTicket.id} from this chat.`);
                    } catch (linkError) {
                      setToast(
                        `CVY-${createdTicket.id} was created, but couldn’t be linked to this chat: ${errorMessage(linkError)}`,
                        true,
                      );
                    }
                    return;
                  }
                  if (newTaskPlacement) {
                    try {
                      await command('setBoardPlacement', {
                        boardId: newTaskPlacement.boardId,
                        ticketId: createdTicket.id,
                        revision: createdTicket.revision,
                        placement: { columnId: newTaskPlacement.columnId },
                      });
                      setNewTaskPlacement(null);
                    } catch (placementError) {
                      setPendingPlacement({
                        boardId: newTaskPlacement.boardId,
                        columnId: newTaskPlacement.columnId,
                        ticketId: createdTicket.id,
                        revision: createdTicket.revision,
                      });
                      createRequest.current = '';
                      setNewTask(null);
                      setToast(
                        `Ticket CVY-${createdTicket.id} was created, but couldn’t be put in that column: ${errorMessage(placementError)}`,
                        true,
                      );
                      return;
                    }
                  }
                  createRequest.current = '';
                  setNewTask(null);
                  setToast(
                    createdTicket.externalPublish
                      ? `Ticket CVY-${createdTicket.id} was saved, but remote creation needs review.`
                      : 'Ticket saved for all clients.',
                  );
                } catch (e) {
                  setToast(errorMessage(e), true);
                } finally {
                  setSaving(false);
                }
              }}
            >
              <div className="section-top">
                <h2>New ticket</h2>
                <button type="button" aria-label="Close new task" onClick={() => setNewTask(null)}>
                  <X size={20} />
                </button>
              </div>
              <label>
                Project
                <Select
                  name="projectId"
                  required
                  defaultValue={
                    newTaskSource?.projectId ?? placementBoard?.projectIds[0] ?? project?.id ?? ''
                  }
                >
                  <option value="" disabled>
                    Choose a project
                  </option>
                  {liveRuntime?.projects
                    .filter(
                      (project) =>
                        !newTaskPlacement ||
                        (placementBoard?.projectIds ?? []).includes(project.id),
                    )
                    .map((project) => (
                      <option key={project.id} value={project.id}>
                        {project.name}
                      </option>
                    ))}
                </Select>
              </label>
              <label>
                Title
                <input
                  autoFocus
                  name="title"
                  defaultValue={newTaskSource?.title}
                  placeholder="What needs to happen?"
                  required
                  maxLength={120}
                />
              </label>
              <label>
                Description
                <textarea
                  name="description"
                  defaultValue={newTaskSource?.description}
                  placeholder="Context, expected outcome, and acceptance criteria…"
                  rows={4}
                />
              </label>
              <div className="form-row">
                <label>
                  Assignee
                  <Select name="agent">
                    {['Unassigned', 'Claude Code', 'Codex', 'OpenCode', 'Pi'].map((a) => (
                      <option key={a}>{a}</option>
                    ))}
                  </Select>
                </label>
                <label>
                  Label
                  <Select name="label">
                    {['Core', 'Design', 'Workflow', 'Integration', 'Documentation'].map((a) => (
                      <option key={a}>{a}</option>
                    ))}
                  </Select>
                </label>
              </div>
              {placementBoard && (
                <label>
                  Create in
                  <Select
                    name="destination"
                    required
                    onChange={(event) => setNewTaskDestination(event.target.value)}
                    defaultValue={
                      placementBoard.creationPolicy?.mode === 'connection'
                        ? (boardDefaultConnection?.id ?? 'convoy')
                        : placementBoard.creationPolicy?.mode === 'ask'
                          ? ''
                          : 'convoy'
                    }
                  >
                    {placementBoard.creationPolicy?.mode === 'ask' && (
                      <option value="" disabled>
                        Choose destination
                      </option>
                    )}
                    <option value="convoy">Convoy</option>
                    {(liveRuntime?.ticketConnections ?? [])
                      .filter(
                        (connection) =>
                          connection.enabled &&
                          placementBoard.destinationConnectionIds?.includes(connection.id) &&
                          liveRuntime?.projects.some(
                            (project) =>
                              placementBoard.projectIds.includes(project.id) &&
                              project.organizationId === connection.organizationId,
                          ),
                      )
                      .map((connection) => (
                        <option key={connection.id} value={connection.id}>
                          {connection.name}
                        </option>
                      ))}
                  </Select>
                  {placementBoard.creationPolicy?.mode === 'connection' &&
                    !boardDefaultConnection && (
                      <small role="alert">
                        The board’s external connection is unavailable. Choose an available
                        destination.
                      </small>
                    )}
                </label>
              )}
              <div className="workflow-actions">
                {newTaskPlacement && <span className="muted">Adds to the column you chose</span>}
                <button className="primary" type="submit" disabled={saving || runtimeStale}>
                  <Plus size={16} />
                  {selectedDestination !== 'convoy'
                    ? `Create in ${(liveRuntime?.ticketConnections ?? []).find((value) => value.id === selectedDestination)?.name ?? 'external source'}`
                    : 'Create ticket'}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
      {shipped && !toast && (
        <ShippedNotice notice={shipped} open={setSelected} dismiss={dismissShipped} />
      )}
      {toast && (
        <div role={toast.error ? 'alert' : 'status'} className="toast">
          {toast.error ? (
            <CircleAlert size={16} aria-hidden="true" />
          ) : (
            <Check size={16} aria-hidden="true" />
          )}
          {toast.text}
          {pendingPlacement && (
            <button
              className="secondary"
              disabled={runtimeStale}
              onClick={() => {
                if (runtimeStale) return;
                void command('setBoardPlacement', {
                  boardId: pendingPlacement.boardId,
                  ticketId: pendingPlacement.ticketId,
                  revision: pendingPlacement.revision,
                  placement: { columnId: pendingPlacement.columnId },
                })
                  .then(() => {
                    setPendingPlacement(null);
                    setToast('Ticket moved.');
                  })
                  .catch((error) =>
                    setToast(`Couldn’t move the ticket: ${errorMessage(error)}`, true),
                  );
              }}
            >
              Try again
            </button>
          )}
        </div>
      )}
    </div>
  );
}
createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
    <ConfirmHost />
  </React.StrictMode>,
);
