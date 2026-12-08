import { memo, useMemo, useState, type CSSProperties } from 'react';
import {
  ChevronsLeft,
  ChevronsRight,
  ChevronsUp,
  CornerDownRight,
  Plus,
  Sailboat,
} from 'lucide-react';
import { Select } from '../../shared/ui/Select';
import { columnColor } from './column-colors';
import { BoardRules } from '../workflows/index';
import type { Board, RuntimeState, Ticket } from '../../shared/api/runtime';
import type { BoardMoves } from './board-moves';
import { valueFor, columnFor, sourceOwnsBoardField } from './board-fields';
import { cardSignal, cardDot } from './card-signal';
import { RunWord } from '../../shared/ui/RunWord';
import { doneColumnId } from './done-column';
import { assigneeLabel, assigneeOf } from './assignee-filter';
import { cardTrees, type CardTree } from './card-tree';
import { needsMapping } from './source-filter';
import { workTypeOf } from '../../shared/lib/work-types';
import { WorkTypeIcon } from '../../shared/ui/WorkTypeIcon';
import { nameInitials } from '../../shared/lib/initials';

export type BoardViewProps = {
  board: Board;
  tickets: Ticket[];
  state: RuntimeState;
  query: string;
  view: 'board' | 'list';
  runtimeAvailable: boolean;
  moves: BoardMoves;
  moveRevision: number;
  projectName: (id?: string) => string;
  onMove: (board: Board, ticket: Ticket, columnId: string) => Promise<void>;
  onSelectTicket: (id: number) => void;
  onNewTicket: (boardId: string, columnId: string) => void;
};

/** Snapshot polling recreates objects; compare only data this view presents. */
export function sameBoardView(previous: BoardViewProps, next: BoardViewProps) {
  if (
    previous.query !== next.query ||
    previous.view !== next.view ||
    previous.runtimeAvailable !== next.runtimeAvailable ||
    previous.moves !== next.moves ||
    previous.moveRevision !== next.moveRevision ||
    previous.projectName !== next.projectName ||
    previous.onMove !== next.onMove ||
    previous.onSelectTicket !== next.onSelectTicket ||
    previous.onNewTicket !== next.onNewTicket
  )
    return false;
  const presented = (value: BoardViewProps) => [
    value.board,
    value.tickets,
    value.state.projects,
    value.state.ticketConnections,
    value.state.ticketImportMemberships,
    value.state.automations,
    value.state.workflows,
    value.state.tickets.map((t) => [t.id, t.parentId, t.title, t.status]),
  ];
  return JSON.stringify(presented(previous)) === JSON.stringify(presented(next));
}

function CardParent({ tree }: { tree?: CardTree }) {
  if (!tree?.parentTitle) return null;
  return (
    <span className="card-parent">
      <CornerDownRight size={12} aria-hidden="true" />
      <span>{tree.parentTitle}</span>
    </span>
  );
}

function CardSubtasks({ tree }: { tree?: CardTree }) {
  if (!tree?.total) return null;
  return (
    <span className="card-subtasks" title={`${tree.done} of ${tree.total} sub-tasks done`}>
      {tree.done}/{tree.total}
    </span>
  );
}

/** Who has the card, as an avatar; a small dot says when its run works, needs you or failed. */
function CardAssignee({ ticket, state }: { ticket: Ticket; state: RuntimeState }) {
  const assignee = assigneeOf(ticket);
  const session = state.sessions.find((value) => value.id === ticket.executionSessionId);
  const dot = cardDot(ticket, session);
  if (!assignee && !dot) return null;
  const name = assigneeLabel(ticket, state.projectMembers);
  const label = [assignee ? name : 'Unassigned', dot?.detail ?? dot?.word]
    .filter(Boolean)
    .join(' · ');
  return (
    <span
      className={`card-avatar${assignee?.kind === 'agent' ? ' is-agent' : ''}${assignee ? '' : ' is-empty'}`}
      title={label}
      aria-label={label}
      role="img"
    >
      {assignee?.kind === 'agent' ? (
        <Sailboat size={13} aria-hidden="true" />
      ) : assignee ? (
        nameInitials(name)
      ) : null}
      {dot && <span className={`card-dot is-${dot.word.toLowerCase().replace(' ', '-')}`} />}
    </span>
  );
}

export const BoardView = memo(function BoardView({
  board,
  tickets,
  state,
  query,
  view,
  runtimeAvailable,
  moves,
  projectName,
  onMove,
  onSelectTicket,
  onNewTicket,
}: BoardViewProps) {
  // Links show the source's own name, as the ticket does, not the provider kind.
  const sourceName = (link: NonNullable<Ticket['externalLinks']>[number]) =>
    state.ticketConnections?.find((source) => source.id === link.connectionId)?.name ??
    link.provider;
  const trees = useMemo(() => cardTrees(state.tickets), [state.tickets]);
  const boardTickets = useMemo(() => {
    const ids = new Set((board.tickets ?? []).map((p) => p.ticketId));
    const f = board.filters ?? {};
    return tickets.filter(
      (t) =>
        ids.has(t.id) &&
        (!f.query || `${t.title} ${t.description}`.toLowerCase().includes(f.query.toLowerCase())) &&
        (!f.projectIds?.length || f.projectIds.includes(t.projectId)) &&
        (!f.origins?.length || f.origins.includes(t.origin ?? 'convoy')) &&
        (!f.workTypes?.length || f.workTypes.includes(t.workType ?? 'task')) &&
        (!f.importBindingIds?.length ||
          (state.ticketImportMemberships ?? []).some(
            (m) => m.ticketId === t.id && f.importBindingIds?.includes(m.bindingId),
          )) &&
        (!f.statuses?.length || f.statuses.includes(t.status)) &&
        (!f.labels?.length || f.labels.includes(t.label)) &&
        (!f.agents?.length || f.agents.includes(t.agent)) &&
        (!f.priorities?.length || f.priorities.includes(t.priority)) &&
        `${t.title} ${t.id} ${projectName(t.projectId)}`
          .toLowerCase()
          .includes(query.toLowerCase()),
    );
  }, [tickets, board, query, projectName, state.ticketImportMemberships]);
  // Tickets whose source status has no column here wait in their own row, not in the first column.
  const [unmapped, placed] = useMemo(() => {
    const waiting = boardTickets.filter((t) => needsMapping(board, t));
    return [
      waiting,
      waiting.length ? boardTickets.filter((t) => !waiting.includes(t)) : boardTickets,
    ];
  }, [board, boardTickets]);
  const mappingRow = unmapped.length > 0 && (
    <div className="board-needs-mapping" role="region" aria-label="Needs mapping">
      <strong>Needs mapping</strong>
      <span>
        {unmapped.length === 1 ? '1 ticket has' : `${unmapped.length} tickets have`} a status no
        column here shows.
      </span>
      {unmapped.slice(0, 6).map((t) => (
        <button key={t.id} type="button" className="secondary" onClick={() => onSelectTicket(t.id)}>
          CVY-{t.id} · {t.status}
        </button>
      ))}
      <a href="#/settings/project/boards">Map statuses</a>
    </div>
  );
  const doneId = doneColumnId(board.columns);
  const [doneOpen, setDoneOpen] = useState(false);
  const collapsed = (columnId: string) => columnId === doneId && !doneOpen;
  const signal = (ticket: Ticket) => {
    const session = state.sessions.find((value) => value.id === ticket.executionSessionId);
    const value = cardSignal(ticket, session);
    return (
      value && (
        <span className="card-signal" title={value.detail}>
          <RunWord word={value.word} />
        </span>
      )
    );
  };
  // A sub-task whose parent is on this board rolls into the parent's card as its count.
  const cards = useMemo(() => {
    const ids = new Set(placed.map((t) => t.id));
    return placed.filter((t) => t.parentId === undefined || !ids.has(t.parentId));
  }, [placed]);
  const lanes = useMemo(() => {
    const mode = board.swimlanes?.mode ?? 'none';
    if (mode === 'none') return [{ name: '', tickets: cards }];
    const field = mode === 'field' ? (board.swimlanes.field ?? 'label') : mode;
    const groups = new Map<string, Ticket[]>();
    cards.forEach((t) => {
      const value =
        field === 'agent'
          ? assigneeLabel(t, state.projectMembers)
          : valueFor(t, field, state.projects) || 'Unassigned';
      groups.set(value, [...(groups.get(value) ?? []), t]);
    });
    return [...groups].map(([name, laneTickets]) => ({ name, tickets: laneTickets }));
  }, [board, cards, state.projects, state.projectMembers]);
  return view === 'list' ? (
    <div className="board-ticket-list" data-board-id={board.id}>
      {mappingRow}
      {board.columns.map((column) => {
        const rows = placed.filter((t) => columnFor(board, t) === column.id);
        return (
          <details className="board-list-group" key={column.id} open={column.id !== doneId}>
            <summary>
              {column.name} <span>{rows.length}</span>
            </summary>
            {rows.map((t) => (
              <div className="board-list-row" key={t.id}>
                <div className="board-list-ticket">
                  <button onClick={() => onSelectTicket(t.id)}>
                    <span>
                      <WorkTypeIcon type={workTypeOf(state, t)} size={12} /> CVY-{t.id}
                    </span>
                    <strong title={t.title}>{t.title}</strong>
                    {signal(t)}
                  </button>
                  {t.externalLinks?.[0] && (
                    <a
                      className="board-external-link"
                      href={t.externalLinks[0].url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {sourceName(t.externalLinks[0])} ↗
                    </a>
                  )}
                </div>
                <Select
                  aria-label={`Move CVY-${t.id}`}
                  disabled={!runtimeAvailable || Boolean(sourceOwnsBoardField(board, t, state))}
                  title={
                    !runtimeAvailable
                      ? 'Reconnect to refresh before moving tickets.'
                      : sourceOwnsBoardField(board, t, state)
                        ? 'This external field does not support writes from Convoy.'
                        : undefined
                  }
                  value={columnFor(board, t)}
                  onChange={(e) => void onMove(board, t, e.target.value)}
                >
                  {board.columns.map((c) => (
                    <option key={c.id} value={c.id} data-color={columnColor(c.color)}>
                      {c.name}
                    </option>
                  ))}
                </Select>
                <span className="board-list-assignee">
                  {assigneeLabel(t, state.projectMembers)}
                </span>
                <span className="board-list-priority">{t.priority}</span>
              </div>
            ))}
          </details>
        );
      })}
    </div>
  ) : (
    <>
      {mappingRow}
      <div
        data-board-id={board.id}
        className={`custom-board ${board.density ?? 'comfortable'}`}
        style={{ '--column-count': board.columns.length } as CSSProperties}
      >
        {lanes.map((lane) => (
          <div className="board-lane" key={lane.name || 'all'}>
            {lane.name && (
              <div className="board-lane-title">
                {lane.name}
                <span>{lane.tickets.length}</span>
              </div>
            )}
            <div
              className="board-columns"
              style={
                doneId && !doneOpen
                  ? {
                      gridTemplateColumns: board.columns
                        .map((column) => (collapsed(column.id) ? '44px' : 'var(--column-width)'))
                        .join(' '),
                    }
                  : undefined
              }
            >
              {board.columns.map((column) => {
                const cards = lane.tickets.filter((t) => columnFor(board, t) === column.id);
                return (
                  <section
                    className={collapsed(column.id) ? 'custom-column collapsed' : 'custom-column'}
                    style={
                      {
                        '--column-color': columnColor(column.color),
                      } as CSSProperties
                    }
                    key={column.id}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      const id = Number(e.dataTransfer.getData('text/plain'));
                      const t = tickets.find((x) => x.id === id);
                      if (runtimeAvailable && t) void onMove(board, t, column.id);
                    }}
                  >
                    <header>
                      <span
                        className="column-swatch"
                        style={{ background: 'var(--column-color)' }}
                      />
                      <h2>{column.name}</h2>
                      {column.id === doneId && (
                        <button
                          className="column-collapse"
                          aria-expanded={doneOpen}
                          aria-label={
                            doneOpen ? `Collapse ${column.name}` : `Expand ${column.name}`
                          }
                          onClick={() => setDoneOpen((open) => !open)}
                        >
                          {doneOpen ? <ChevronsLeft size={15} /> : <ChevronsRight size={15} />}
                        </button>
                      )}
                      <BoardRules
                        key={`${board.id}:${column.id}`}
                        state={state}
                        board={board}
                        columnId={column.id}
                        runtimeAvailable={runtimeAvailable}
                      />
                      <span>
                        {cards.length}
                        {column.wipLimit ? ` / ${column.wipLimit}` : ''}
                      </span>
                      {runtimeAvailable &&
                        (!board.filters.origins?.length ||
                          board.filters.origins.includes('convoy')) &&
                        !board.filters.importBindingIds?.length && (
                          <button
                            className="column-add"
                            aria-label={`Add ticket to ${column.name}`}
                            onClick={() => onNewTicket(board.id, column.id)}
                          >
                            <Plus size={15} />
                          </button>
                        )}
                    </header>
                    <div className="custom-column-cards" hidden={collapsed(column.id)}>
                      {cards.map((t) => (
                        <article
                          className="custom-card"
                          draggable={runtimeAvailable && !sourceOwnsBoardField(board, t, state)}
                          aria-busy={moves.isBusy(t.id)}
                          key={t.id}
                          onDragStart={(e) => e.dataTransfer.setData('text/plain', String(t.id))}
                        >
                          <button className="custom-card-open" onClick={() => onSelectTicket(t.id)}>
                            <CardParent tree={trees.get(t.id)} />
                            <strong title={t.title}>{t.title}</strong>
                            <span className="ticket-card-meta">
                              <span className="task-id">
                                <WorkTypeIcon type={workTypeOf(state, t)} size={12} /> CVY-{t.id}
                              </span>
                              {board.cardFields.includes('priority') && t.priority === 'High' && (
                                <span className="ticket-priority" title="High priority">
                                  <ChevronsUp size={14} aria-label="High priority" />
                                </span>
                              )}
                              <CardSubtasks tree={trees.get(t.id)} />
                              {board.cardFields
                                .filter(
                                  (f) =>
                                    !['title', 'priority', 'agent', 'project', 'label'].includes(f),
                                )
                                .map((f) => {
                                  const value = valueFor(
                                    t as Ticket & { customFields?: Record<string, string> },
                                    f,
                                    state.projects,
                                  );
                                  return value !== '' ? (
                                    <span className="ticket-label" key={f}>
                                      {f.startsWith('custom.') ? f.slice(7) + ': ' : ''}
                                      {String(value)}
                                    </span>
                                  ) : null;
                                })}
                              {board.cardFields.includes('agent') && (
                                <CardAssignee ticket={t} state={state} />
                              )}
                            </span>
                          </button>
                          {t.externalLinks?.[0] && (
                            <a
                              className="board-external-link"
                              href={t.externalLinks[0].url}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              {sourceName(t.externalLinks[0])} ↗
                            </a>
                          )}
                        </article>
                      ))}
                    </div>
                  </section>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </>
  );
}, sameBoardView);
