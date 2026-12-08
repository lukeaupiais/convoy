import { Select } from '../../shared/ui/Select';
import { ListInput } from '../../shared/ui/ListInput';
import { BoardRules, ProjectRuns, type ProjectRunTarget } from '../workflows/index';
import { Activity, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { GripVertical, Plus, Sailboat, Settings2, Trash2, X } from 'lucide-react';
import { matchesAssignee, type AssigneeFilter } from './assignee-filter';
import { nameInitials } from '../../shared/lib/initials';
import { matchesSource, sourceFilters, type SourceFilter } from './source-filter';
import { command } from '../../shared/api/runtime';
import { BoardMoves } from './board-moves';
import { BoardView } from './BoardView';
import { Backlog } from './Backlog';
import { Timeline } from './Timeline';
import { CompleteSprintDialog } from './CompleteSprintDialog';
import { daysLeft, isEpic, openSprints } from './sprints';
import { sourceOwnsBoardField } from './board-fields';
import type { Board, BoardColumn as Column, RuntimeState, Ticket } from '../../shared/api/runtime';
import './studio.css';
import './board-overrides.css';
import './tickets.css';
import './board-theme.css';
import { columnColor } from './column-colors';
import { errorMessage } from '../../shared/lib/error';
import { confirmAction } from '../../shared/ui/ConfirmDialog';

type Props = {
  state: RuntimeState;
  projectId: string;
  tickets: Ticket[];
  projectName: (id?: string) => string;
  onSelectTicket: (id: number) => void;
  onNewTicket: (boardId: string, columnId: string) => void;
  onManageIntegrations: () => void;
  onOpenRun: (target: ProjectRunTarget) => void;
  runtimeAvailable?: boolean;
  /** Board, List, Backlog, Timeline or Runs; the app keeps it in the address. */
  view: 'board' | 'list' | 'backlog' | 'timeline' | 'runs';
  setView: (view: 'board' | 'list' | 'backlog' | 'timeline' | 'runs') => void;
};
const starter: Board = {
  id: 'new-board',
  name: 'New board',
  description: '',
  projectIds: [],
  columns: [
    { id: 'column-1', name: 'Backlog', value: 'Backlog', color: 'slate' },
    { id: 'column-2', name: 'In progress', value: 'In progress', color: 'teal' },
    { id: 'column-3', name: 'Done', value: 'Done', color: 'violet' },
  ],
  revision: 0,
  swimlanes: { mode: 'none' },
  filters: {},
  cardFields: ['priority', 'agent'],
  density: 'comfortable',
  tickets: [],
};
const boardData = (state: RuntimeState) => state.boards;
const templateData = (state: RuntimeState) => state.boardTemplates;

export function BoardStudio({
  state,
  projectId,
  tickets: authoritativeTickets,
  projectName,
  onSelectTicket,
  onNewTicket,
  onManageIntegrations,
  onOpenRun,
  view,
  setView,
  runtimeAvailable = true,
}: Props) {
  const boards = useMemo(
    () => boardData(state).filter((value) => value.projectIds.includes(projectId)),
    [state.boards, projectId],
  );
  const templates = templateData(state);
  const available = useMemo(
    () => (boards.length ? boards : [{ ...starter, projectIds: [projectId] }]),
    [boards, projectId],
  );
  const [boardId, setBoardId] = useState(available[0].id);
  const [recentBoards, setRecentBoards] = useState([boardId]);
  const authoritativeBoard = available.find((b) => b.id === boardId) ?? available[0];
  const moveScope = JSON.stringify([
    projectId,
    state.deployment?.id,
    state.currentUser?.id,
    state.activeContext,
  ]);
  const moves = useMemo(() => new BoardMoves(), [moveScope]);
  const currentMoves = useRef<BoardMoves | null>(moves);
  currentMoves.current = moves;
  const viewActions = useRef({ state, projectName, onSelectTicket, onNewTicket });
  viewActions.current = { state, projectName, onSelectTicket, onNewTicket };
  const stableActions = useMemo(
    () => ({
      projectName: (id?: string) => viewActions.current.projectName(id),
      onSelectTicket: (id: number) => viewActions.current.onSelectTicket(id),
      onNewTicket: (boardId: string, columnId: string) =>
        viewActions.current.onNewTicket(boardId, columnId),
    }),
    [],
  );
  const moveAvailable = useRef(runtimeAvailable);
  moveAvailable.current = runtimeAvailable;
  useEffect(() => {
    currentMoves.current = moves;
    return () => {
      moves.cancelQueued();
      if (currentMoves.current === moves) currentMoves.current = null;
    };
  }, [moves]);
  const [moveRevision, renderMoves] = useState(0);
  useEffect(() => {
    if (!runtimeAvailable && moves.cancelQueued()) renderMoves((value) => value + 1);
  }, [runtimeAvailable, moves]);
  useEffect(() => {
    if (moves.reconcile(authoritativeTickets)) renderMoves((value) => value + 1);
  }, [moves, authoritativeTickets]);
  const { board, tickets } = useMemo(
    () => moves.project(authoritativeBoard, authoritativeTickets),
    [moves, moveRevision, authoritativeBoard, authoritativeTickets],
  );
  const [boardQuery, setBoardQuery] = useState('');
  const [boardMenuOpen, setBoardMenuOpen] = useState(false);
  const boardMenu = useRef<HTMLDetailsElement>(null);
  const [headerTarget, setHeaderTarget] = useState<HTMLElement | null>(null);
  useEffect(() => setHeaderTarget(document.getElementById('board-context-slot')), []);
  useEffect(() => {
    if (!boardMenuOpen) return;
    const outside = (event: PointerEvent) => {
      if (!boardMenu.current?.contains(event.target as Node)) setBoardMenuOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setBoardMenuOpen(false);
      // Closing hides whatever had focus inside, so hand it back to the toggle.
      if (boardMenu.current?.contains(document.activeElement))
        boardMenu.current.querySelector('summary')?.focus();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [boardMenuOpen]);
  const [draft, setDraft] = useState<Board>(board);
  const [editing, setEditing] = useState(false);
  const [query, setQuery] = useState('');
  const [assigneeFilter, setAssigneeFilter] = useState<AssigneeFilter>('all');
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');
  const sources = sourceFilters(state, projectId);
  // Like a Jira Scrum board: the active sprint by default, once the project has sprints.
  const sprints = openSprints(state, projectId);
  const [sprintChoice, setSprintChoice] = useState<string>();
  const sprint = sprints.find((value) =>
    sprintChoice && (sprintChoice === 'all' || sprints.some((s) => s.id === sprintChoice))
      ? value.id === sprintChoice
      : value.state === 'active',
  );
  const [completing, setCompleting] = useState(false);
  // A failure shows as an alert in the danger colour; other notes are polite status text.
  const [message, setMessageValue] = useState<{ text: string; error: boolean } | null>(null);
  const setMessage = (text: string, error = false) =>
    setMessageValue(text ? { text, error } : null);
  const [pending, setPending] = useState<'' | 'board' | 'template' | 'other'>('');
  const saving = pending !== '';
  const [templateId, setTemplateId] = useState('');
  const organizationId = state.projects.find((project) => project.id === projectId)?.organizationId;
  const connections = (state.ticketConnections ?? []).filter(
    (value) => value.organizationId === organizationId,
  );
  const syncBinding =
    board.filters.importBindingIds?.length === 1
      ? state.ticketImportBindings?.find(
          (value) => value.id === board.filters.importBindingIds?.[0] && value.enabled,
        )
      : undefined;
  const syncSource = connections.find(
    (value) => value.id === syncBinding?.connectionId && value.enabled,
  );
  function patch(p: Partial<Board>) {
    setDraft((d) => ({ ...d, ...p }));
  }
  function patchColumn(id: string, p: Partial<Column>) {
    patch({ columns: draft.columns.map((c) => (c.id === id ? { ...c, ...p } : c)) });
  }
  function reorder(index: number, delta: number) {
    const columns = [...draft.columns];
    [columns[index], columns[index + delta]] = [columns[index + delta], columns[index]];
    patch({ columns });
  }
  async function save(asTemplate = false) {
    if (!runtimeAvailable) return;
    setPending(asTemplate ? 'template' : 'board');
    setMessage('');
    try {
      await command(asTemplate ? 'saveBoardTemplate' : 'saveBoard', {
        ...draft,
        id: asTemplate ? undefined : draft.id,
        revision: asTemplate ? undefined : draft.revision,
        columns: draft.columns.map((c) => ({ ...c, wipLimit: c.wipLimit || undefined })),
      });
      setMessage(asTemplate ? 'Template saved.' : 'Board saved.');
      if (!asTemplate) setEditing(false);
    } catch (e) {
      setMessage(`${asTemplate ? 'Template' : 'Board'} was not saved: ${errorMessage(e)}`, true);
    } finally {
      setPending('');
    }
  }
  async function deleteBoard() {
    if (!runtimeAvailable) return;
    setPending('other');
    try {
      await command('deleteBoard', { id: board.id, revision: board.revision });
      setMessage('Board deleted.');
    } catch (e) {
      setMessage(`Board was not deleted: ${errorMessage(e)}`, true);
    } finally {
      setPending('');
    }
  }
  async function deleteTemplate() {
    if (!templateId || !runtimeAvailable) return;
    const template = templates.find((value) => value.id === templateId);
    if (!template) {
      setMessage('Template was not found.', true);
      return;
    }
    setPending('other');
    try {
      await command('deleteBoardTemplate', { id: templateId, revision: template.revision });
      setTemplateId('');
      setMessage('Template deleted.');
    } catch (e) {
      setMessage(`Template was not deleted: ${errorMessage(e)}`, true);
    } finally {
      setPending('');
    }
  }
  const move = useCallback(
    async (board: Board, ticket: Ticket, columnId: string) => {
      if (!moveAvailable.current || sourceOwnsBoardField(board, ticket, viewActions.current.state))
        return;
      const pending = moves.start(board, ticket, columnId);
      if (!pending) return;
      setMessage('');
      renderMoves((value) => value + 1);
      if (!moves.canSend(pending)) return;
      let active: typeof pending | undefined = pending;
      try {
        while (active) {
          if (currentMoves.current !== moves || !moveAvailable.current) {
            moves.reject(active);
            break;
          }
          const response = await command('setBoardPlacement', {
            boardId: active.boardId,
            ticketId: active.ticketId,
            revision: active.expectedRevision,
            placement: { columnId: active.columnId },
          });
          if (!Number.isSafeInteger(response.result?.revision))
            throw new Error(
              'Couldn’t confirm that the move was saved. Refresh the board before moving this ticket again.',
            );
          active = moves.accept(active, response.result.revision);
          if (currentMoves.current === moves) renderMoves((value) => value + 1);
        }
      } catch (e) {
        if (active) moves.reject(active);
        if (currentMoves.current === moves)
          setMessage(
            `Couldn’t confirm the move: ${errorMessage(e)} Refresh to see where the ticket is before trying again.`,
            true,
          );
      } finally {
        if (currentMoves.current === moves) renderMoves((value) => value + 1);
      }
    },
    [moves],
  );
  function newBoard() {
    const value = {
      ...starter,
      id: `board-${Date.now()}`,
      projectIds: [projectId],
      columns: starter.columns.map((c) => ({ ...c })),
    };
    setDraft(value);
    setBoardId(value.id);
    setEditing(true);
  }
  return (
    <section className="board-studio" aria-label="Custom board workspace">
      {headerTarget &&
        createPortal(
          <div className="board-picker">
            <details
              ref={boardMenu}
              className="board-switcher"
              open={boardMenuOpen}
              onToggle={(event) => {
                if (event.currentTarget.open !== boardMenuOpen)
                  setBoardMenuOpen(event.currentTarget.open);
              }}
            >
              <summary
                aria-label={`Board: ${editing && draft.id === boardId ? draft.name : board.name}`}
              >
                {editing && draft.id === boardId ? draft.name : board.name}{' '}
                <span aria-hidden="true">⌄</span>
              </summary>
              {boardMenuOpen && (
                <div className="board-switcher-menu">
                  <input
                    autoFocus
                    aria-label="Search boards"
                    placeholder="Search boards…"
                    value={boardQuery}
                    onChange={(event) => setBoardQuery(event.target.value)}
                  />
                  <div className="board-switcher-options">
                    {boards
                      .filter((value) =>
                        value.name.toLowerCase().includes(boardQuery.toLowerCase()),
                      )
                      .map((value) => (
                        <button
                          type="button"
                          key={value.id}
                          onClick={() => {
                            setBoardId(value.id);
                            setRecentBoards((ids) =>
                              [value.id, ...ids.filter((id) => id !== value.id)].slice(0, 3),
                            );
                            setBoardMenuOpen(false);
                            setBoardQuery('');
                            setEditing(false);
                          }}
                        >
                          {value.name}
                          {value.id === board.id && <span aria-hidden="true">✓</span>}
                        </button>
                      ))}
                    {!boards.some((value) =>
                      value.name.toLowerCase().includes(boardQuery.toLowerCase()),
                    ) && (
                      <span className="board-switcher-empty" role="status">
                        No boards found.
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    className="board-switcher-create"
                    onClick={() => {
                      newBoard();
                      setBoardMenuOpen(false);
                      setBoardQuery('');
                    }}
                  >
                    <Plus size={14} /> New board
                  </button>
                </div>
              )}
            </details>
            <button
              className="icon-button"
              aria-label="Configure board"
              aria-expanded={editing}
              disabled={editing && draft.id !== board.id}
              onClick={() => {
                setDraft(board);
                setEditing((value) => !value);
              }}
            >
              <Settings2 size={15} />
            </button>
          </div>,
          headerTarget,
        )}
      <div className="board-studio-header">
        <h1 className="sr-only">
          {projectName(projectId)} {view}
        </h1>
        <nav className="project-tabs" aria-label="Project views">
          <button
            aria-current={view === 'board' ? 'page' : undefined}
            onClick={() => setView('board')}
          >
            Board
          </button>
          <button
            aria-current={view === 'list' ? 'page' : undefined}
            onClick={() => setView('list')}
          >
            List
          </button>
          <button
            aria-current={view === 'backlog' ? 'page' : undefined}
            onClick={() => setView('backlog')}
          >
            Backlog
          </button>
          <button
            aria-current={view === 'timeline' ? 'page' : undefined}
            onClick={() => setView('timeline')}
          >
            Timeline
          </button>
          <button
            aria-current={view === 'runs' ? 'page' : undefined}
            onClick={() => setView('runs')}
          >
            Runs
          </button>
        </nav>
        <div className="board-studio-actions" hidden={view === 'runs'}>
          <input
            className="board-search"
            aria-label="Filter board tickets"
            placeholder="Filter tickets…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {view !== 'timeline' && (
            <div className="board-people" role="group" aria-label="Assignee filter">
              <button
                type="button"
                className="board-person"
                aria-pressed={assigneeFilter === 'me'}
                title="Only my tickets"
                aria-label="Only my tickets"
                onClick={() => setAssigneeFilter((value) => (value === 'me' ? 'all' : 'me'))}
              >
                {nameInitials(state.currentUser?.displayName ?? 'You')}
              </button>
              <button
                type="button"
                className="board-person is-agent"
                aria-pressed={assigneeFilter === 'agents'}
                title="Only agents' tickets"
                aria-label="Only agents' tickets"
                onClick={() =>
                  setAssigneeFilter((value) => (value === 'agents' ? 'all' : 'agents'))
                }
              >
                <Sailboat size={14} aria-hidden="true" />
              </button>
            </div>
          )}
          <BoardRules
            key={board.id}
            state={state}
            board={board}
            runtimeAvailable={runtimeAvailable}
          />
          {sprints.length > 0 && (view === 'board' || view === 'list') && (
            <Select
              aria-label="Sprint"
              value={sprint?.id ?? 'all'}
              onChange={(e) => setSprintChoice(e.target.value)}
            >
              {sprints.map((value) => (
                <option key={value.id} value={value.id}>
                  {value.name}
                  {value.state === 'active' ? ' (active)' : ''}
                </option>
              ))}
              <option value="all">All tickets</option>
            </Select>
          )}
          {view !== 'timeline' && sources.length > 0 && (
            <Select
              aria-label="Source filter"
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value)}
            >
              {sources.map(({ value, label }) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
          )}
          {syncSource && syncBinding && (
            <button
              className="secondary"
              disabled={saving || !runtimeAvailable}
              onClick={async () => {
                if (!runtimeAvailable) return;
                setPending('other');
                try {
                  const response = await command('syncTicketImportBinding', {
                    id: syncBinding.id,
                    limit: 100,
                  });
                  setMessage(
                    `Synced ${syncSource.name}: ${response.result.imported} new, ${response.result.updated} updated${response.result.complete ? '.' : '; more pages remain.'}`,
                  );
                } catch (error) {
                  setMessage(`Sync failed: ${errorMessage(error)}`, true);
                } finally {
                  setPending('');
                }
              }}
            >
              Sync {syncSource.name}
            </button>
          )}
        </div>
      </div>
      {sprint && (view === 'board' || view === 'list') && (
        <div className="board-sprint-bar">
          <strong>{sprint.name}</strong>
          {sprint.goal && <span>{sprint.goal}</span>}
          {sprint.state === 'active' && sprint.endDate && <span>{daysLeft(sprint.endDate)}</span>}
          {sprint.state === 'active' && (
            <button
              className="secondary"
              disabled={!runtimeAvailable}
              onClick={() => setCompleting(true)}
            >
              Complete sprint
            </button>
          )}
        </div>
      )}
      {completing && sprint && (
        <CompleteSprintDialog
          state={state}
          sprint={sprint}
          tickets={authoritativeTickets}
          onClose={() => setCompleting(false)}
        />
      )}
      {editing && (
        <div className="board-settings">
          <div className="board-settings-heading">
            <div>
              <strong>Configure board</strong>
              <span className="muted">Columns, membership, filters and cards</span>
            </div>
            <button
              className="icon-button"
              aria-label="Close board settings"
              onClick={() => setEditing(false)}
            >
              <X size={16} />
            </button>
          </div>
          <div className="board-settings-grid">
            <label>
              Board name
              <input value={draft.name} onChange={(e) => patch({ name: e.target.value })} />
            </label>
            <label>
              Density
              <Select
                value={draft.density ?? 'comfortable'}
                onChange={(e) => patch({ density: e.target.value as Board['density'] })}
              >
                <option value="comfortable">Comfortable</option>
                <option value="compact">Compact</option>
              </Select>
            </label>
            <label>
              Swimlanes
              <Select
                value={draft.swimlanes.mode}
                onChange={(e) =>
                  patch({
                    swimlanes: {
                      mode: e.target.value as Board['swimlanes']['mode'],
                      field: e.target.value === 'field' ? 'label' : undefined,
                    },
                  })
                }
              >
                <option value="none">None</option>
                <option value="project">Project</option>
                <option value="agent">Assignee</option>
                <option value="priority">Priority</option>
                <option value="field">Custom field</option>
              </Select>
            </label>
            {draft.swimlanes.mode === 'field' && (
              <label>
                Swimlane field
                <input
                  value={draft.swimlanes.field ?? ''}
                  placeholder="label or custom.team"
                  onChange={(e) =>
                    patch({ swimlanes: { ...draft.swimlanes, field: e.target.value } })
                  }
                />
              </label>
            )}
            <label>
              New ticket work type
              <input
                value={draft.creationWorkType ?? 'task'}
                onChange={(event) => patch({ creationWorkType: event.target.value })}
              />
            </label>
            <fieldset className="board-filters">
              <legend>Show only tickets that match</legend>
              <label>
                Ticket source
                <Select
                  value={draft.filters.origins?.length === 1 ? draft.filters.origins[0] : ''}
                  onChange={(event) =>
                    patch({
                      filters: {
                        ...draft.filters,
                        origins: event.target.value
                          ? [event.target.value as NonNullable<Ticket['origin']>]
                          : undefined,
                      },
                    })
                  }
                >
                  <option value="">All tickets</option>
                  <option value="external">Imported tickets</option>
                  <option value="convoy">Convoy tickets</option>
                  <option value="browser-import">Browser imports</option>
                  <option value="session-migration">Session migrations</option>
                </Select>
              </label>
              <label>
                Work type
                <ListInput
                  value={draft.filters.workTypes ?? []}
                  placeholder="task, bug"
                  onChange={(workTypes) => patch({ filters: { ...draft.filters, workTypes } })}
                />
              </label>
              <label>
                Text in the title or description
                <input
                  value={draft.filters.query ?? ''}
                  onChange={(e) =>
                    patch({ filters: { ...draft.filters, query: e.target.value || undefined } })
                  }
                />
              </label>
              <label>
                Statuses
                <ListInput
                  placeholder="Backlog, Ready"
                  value={draft.filters.statuses ?? []}
                  onChange={(statuses) => patch({ filters: { ...draft.filters, statuses } })}
                />
              </label>
              <label>
                Labels
                <ListInput
                  placeholder="bug, frontend"
                  value={draft.filters.labels ?? []}
                  onChange={(labels) => patch({ filters: { ...draft.filters, labels } })}
                />
              </label>
              <label>
                Agents
                <ListInput
                  placeholder="Agent names"
                  value={draft.filters.agents ?? []}
                  onChange={(agents) => patch({ filters: { ...draft.filters, agents } })}
                />
              </label>
              <label>
                Priorities
                <ListInput
                  placeholder="Low, Medium, High"
                  value={draft.filters.priorities ?? []}
                  onChange={(priorities) => patch({ filters: { ...draft.filters, priorities } })}
                />
              </label>
            </fieldset>
            <fieldset className="board-columns">
              <legend>Columns</legend>
              <div className="board-column-editor board-column-head" aria-hidden="true">
                <span className="is-fixed" style={{ width: 14 }} />
                <span>Name</span>
                <span className="is-fixed" style={{ width: 28 }} />
                <span>Status</span>
                <span className="is-fixed" style={{ width: 62 }}>
                  Max tickets
                </span>
                <span className="is-fixed" style={{ width: 92 }} />
              </div>
              {draft.columns.map((c, i) => (
                <div className="board-column-editor" key={c.id}>
                  <GripVertical size={14} />
                  <input
                    aria-label={`Column ${i + 1} name`}
                    value={c.name}
                    onChange={(e) => patchColumn(c.id, { name: e.target.value })}
                  />
                  <input
                    aria-label={`Column ${i + 1} color`}
                    type="color"
                    value={columnColor(c.color)}
                    onChange={(e) => patchColumn(c.id, { color: e.target.value })}
                  />
                  <input
                    aria-label={`Column ${i + 1} status`}
                    placeholder="status (defaults to name)"
                    value={c.value ?? ''}
                    onChange={(e) => patchColumn(c.id, { value: e.target.value || undefined })}
                  />
                  <input
                    aria-label={`Column ${i + 1} most tickets`}
                    type="number"
                    min="1"
                    max="10000"
                    placeholder="Any"
                    value={c.wipLimit ?? ''}
                    onChange={(e) =>
                      patchColumn(c.id, {
                        wipLimit: e.target.value
                          ? Math.min(10000, Math.max(1, Math.round(Number(e.target.value)) || 1))
                          : null,
                      })
                    }
                  />
                  <button
                    className="icon-button"
                    aria-label={`Move ${c.name} left`}
                    disabled={i === 0}
                    onClick={() => reorder(i, -1)}
                  >
                    ←
                  </button>
                  <button
                    className="icon-button"
                    aria-label={`Move ${c.name} right`}
                    disabled={i === draft.columns.length - 1}
                    onClick={() => reorder(i, 1)}
                  >
                    →
                  </button>
                  <button
                    className="icon-button"
                    aria-label={`Delete ${c.name}`}
                    disabled={draft.columns.length <= 1}
                    onClick={() => patch({ columns: draft.columns.filter((x) => x.id !== c.id) })}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
              <button
                className="secondary"
                type="button"
                onClick={() =>
                  patch({
                    columns: [
                      ...draft.columns,
                      { id: `column-${Date.now()}`, name: 'New column', color: 'teal' },
                    ],
                  })
                }
              >
                <Plus size={14} />
                Add column
              </button>
            </fieldset>
            <fieldset className="card-field-picker">
              <legend>Card fields</legend>
              <div className="card-field-options">
                {(
                  [
                    ['priority', 'Priority'],
                    ['agent', 'Assignee'],
                  ] as const
                ).map(([field, label]) => (
                  <label key={field}>
                    <input
                      type="checkbox"
                      checked={draft.cardFields.includes(field)}
                      onChange={(e) =>
                        patch({
                          cardFields: e.target.checked
                            ? [...draft.cardFields, field]
                            : draft.cardFields.filter((value) => value !== field),
                        })
                      }
                    />
                    {label}
                  </label>
                ))}
                {draft.cardFields
                  .filter((field) => field.startsWith('custom.'))
                  .map((field) => (
                    <span className="card-field-chip" key={field}>
                      <label>
                        <input
                          type="checkbox"
                          checked
                          onChange={(e) =>
                            patch({
                              cardFields: e.target.checked
                                ? [...draft.cardFields, field]
                                : draft.cardFields.filter((value) => value !== field),
                            })
                          }
                        />
                        {field.slice(7)}
                      </label>
                      <button
                        type="button"
                        aria-label={`Remove ${field.slice(7)} card field`}
                        onClick={() =>
                          patch({ cardFields: draft.cardFields.filter((value) => value !== field) })
                        }
                      >
                        <X size={12} />
                      </button>
                    </span>
                  ))}
              </div>
              <div className="add-card-field">
                <input
                  aria-label="Custom card field name"
                  placeholder="Add custom field, e.g. team"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && e.currentTarget.value.trim()) {
                      e.preventDefault();
                      const raw = e.currentTarget.value.trim();
                      const field = raw.startsWith('custom.') ? raw : `custom.${raw}`;
                      if (!draft.cardFields.includes(field))
                        patch({ cardFields: [...draft.cardFields, field] });
                      e.currentTarget.value = '';
                    }
                  }}
                />
                <span className="muted">Enter to add</span>
              </div>
            </fieldset>
            <fieldset className="board-integrations">
              <legend>Integrations</legend>
              <label>
                Show imported tickets from
                <Select
                  value={draft.filters.importBindingIds?.[0] ?? ''}
                  onChange={(event) =>
                    patch({
                      filters: {
                        ...draft.filters,
                        importBindingIds: event.target.value ? [event.target.value] : undefined,
                      },
                    })
                  }
                >
                  <option value="">Every connection</option>
                  {(state.ticketImportBindings ?? [])
                    .filter((value) => draft.projectIds.includes(value.projectId))
                    .map((value) => (
                      <option key={value.id} value={value.id}>
                        {value.name}
                      </option>
                    ))}
                </Select>
              </label>
              <label>
                Create new tickets in
                <Select
                  value={
                    draft.creationPolicy?.mode === 'connection'
                      ? `connection:${draft.creationPolicy.connectionId}`
                      : (draft.creationPolicy?.mode ?? 'convoy')
                  }
                  onChange={(event) => {
                    const value = event.target.value;
                    patch({
                      creationPolicy: value.startsWith('connection:')
                        ? { mode: 'connection', connectionId: value.slice(11) }
                        : { mode: value as 'convoy' | 'ask' },
                    });
                  }}
                >
                  <option value="convoy">Convoy</option>
                  {draft.creationPolicy?.mode === 'connection' &&
                    !connections.some(
                      (value) => value.enabled && value.id === draft.creationPolicy?.connectionId,
                    ) && (
                      <option value={`connection:${draft.creationPolicy.connectionId}`} disabled>
                        Unavailable connection
                      </option>
                    )}
                  {(draft.destinationConnectionIds?.length ?? 0) > 0 && (
                    <option value="ask">Ask each time</option>
                  )}
                  {connections
                    .filter(
                      (value) =>
                        value.enabled &&
                        value.capabilities?.create !== false &&
                        draft.destinationConnectionIds?.includes(value.id),
                    )
                    .map((value) => (
                      <option key={value.id} value={`connection:${value.id}`}>
                        Create in {value.name}
                      </option>
                    ))}
                </Select>
              </label>
              {connections.map((value) => (
                <div key={value.id} className="board-integration-connection">
                  <label>
                    <input
                      type="checkbox"
                      checked={draft.destinationConnectionIds?.includes(value.id) ?? false}
                      disabled={
                        !value.enabled && !draft.destinationConnectionIds?.includes(value.id)
                      }
                      onChange={(event) => {
                        const ids = draft.destinationConnectionIds ?? [];
                        patch({
                          destinationConnectionIds: event.target.checked
                            ? [...ids, value.id]
                            : ids.filter((id) => id !== value.id),
                          creationPolicy:
                            !event.target.checked && draft.creationPolicy?.connectionId === value.id
                              ? { mode: 'convoy' }
                              : draft.creationPolicy,
                        });
                      }}
                    />
                    {value.name}
                    {!value.enabled && ' · Disabled'}
                  </label>
                  <button
                    className="secondary"
                    type="button"
                    disabled={saving || !value.enabled}
                    onClick={async () => {
                      setPending('other');
                      try {
                        const response = await command('previewExternalTickets', {
                          connectionId: value.id,
                          projectId,
                          limit: 10,
                        });
                        setMessage(
                          `Preview: ${response.result.wouldImport} new, ${response.result.wouldUpdate} changed, ${response.result.unchanged} unchanged.`,
                        );
                      } catch (error) {
                        setMessage(`Preview failed: ${errorMessage(error)}`, true);
                      } finally {
                        setPending('');
                      }
                    }}
                  >
                    Preview
                  </button>
                </div>
              ))}
              <button className="secondary" type="button" onClick={onManageIntegrations}>
                Manage connections
              </button>
            </fieldset>
          </div>
          <div className="board-template-row">
            <label>
              Template
              <Select
                aria-label="Choose board template"
                value={templateId}
                onChange={(e) => {
                  setTemplateId(e.target.value);
                  const t = templates.find((x) => x.id === e.target.value);
                  if (t)
                    setDraft({
                      ...starter,
                      ...t,
                      id: draft.id,
                      projectIds: draft.projectIds,
                      revision: draft.revision,
                      columns: t.columns.map((c) => ({ ...c })),
                    });
                }}
              >
                <option value="">Choose template…</option>
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </Select>
            </label>
            <button
              className="secondary"
              disabled={saving || !runtimeAvailable || !templateId}
              onClick={async () => {
                if (await confirmAction('Delete this board template?', { confirmLabel: 'Delete' }))
                  void deleteTemplate();
              }}
            >
              Delete template
            </button>
            <button
              className="secondary"
              disabled={saving || !runtimeAvailable}
              onClick={() => void save(true)}
            >
              {pending === 'template' ? 'Saving…' : 'Save as template'}
            </button>
          </div>
          <div className="board-settings-actions">
            <button
              className="secondary"
              disabled={saving || !runtimeAvailable || draft.id !== board.id}
              onClick={async () => {
                if (await confirmAction('Delete this board?', { confirmLabel: 'Delete' }))
                  void deleteBoard();
              }}
            >
              Delete board
            </button>
            <button
              className="primary"
              disabled={saving || !runtimeAvailable || !draft.name.trim()}
              onClick={() => void save()}
            >
              {pending === 'board' ? 'Saving…' : 'Save board'}
            </button>
          </div>
        </div>
      )}
      {view === 'runs' && <ProjectRuns state={state} projectId={projectId} onOpen={onOpenRun} />}
      {view === 'backlog' && (
        <Backlog
          state={state}
          projectId={projectId}
          board={board}
          tickets={authoritativeTickets.filter(
            (t) =>
              matchesAssignee(t, assigneeFilter, state.currentUser?.id) &&
              matchesSource(t, sourceFilter) &&
              t.title.toLowerCase().includes(query.trim().toLowerCase()),
          )}
          runtimeAvailable={runtimeAvailable}
          onSelectTicket={onSelectTicket}
          onError={(text) => setMessage(text, true)}
        />
      )}
      {view === 'timeline' && (
        <Timeline
          state={state}
          projectId={projectId}
          tickets={authoritativeTickets.filter((t) =>
            t.title.toLowerCase().includes(query.trim().toLowerCase()),
          )}
          runtimeAvailable={runtimeAvailable}
          onSelectTicket={onSelectTicket}
          onError={(text) => setMessage(text, true)}
        />
      )}
      {(view === 'board' || view === 'list') && !board.tickets?.length && (
        <p className="field-hint board-empty">
          No tickets yet. Use New ticket to add the first one.
        </p>
      )}
      {(view === 'board' || view === 'list') &&
        [...new Set([board.id, ...recentBoards])].map((id) => {
          const source = available.find((value) => value.id === id);
          if (!source) return null;
          const projected =
            id === board.id ? { board, tickets } : moves.project(source, authoritativeTickets);
          const shown = projected.tickets.filter(
            (t) =>
              !isEpic(t) &&
              (!sprint || t.sprintId === sprint.id) &&
              matchesAssignee(t, assigneeFilter, state.currentUser?.id) &&
              matchesSource(t, sourceFilter),
          );
          return (
            <Activity key={id} mode={id === board.id ? 'visible' : 'hidden'}>
              <BoardView
                {...projected}
                tickets={shown}
                state={state}
                query={query}
                view={view}
                runtimeAvailable={runtimeAvailable}
                moves={moves}
                moveRevision={moveRevision}
                {...stableActions}
                onMove={move}
              />
            </Activity>
          );
        })}
      {message && (
        <p
          className={`board-message${message.error ? ' is-error' : ''}`}
          role={message.error ? 'alert' : 'status'}
        >
          {message.text}
        </p>
      )}
    </section>
  );
}
