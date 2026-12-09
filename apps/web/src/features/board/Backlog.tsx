import { useState, type DragEvent } from 'react';
import { ChevronDown, ChevronRight, ChevronsUp, GripVertical } from 'lucide-react';
import {
  command,
  type Board,
  type RuntimeState,
  type Sprint,
  type Ticket,
} from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';
import { Menu } from '../../shared/ui/Menu';
import { confirmAction } from '../../shared/ui/ConfirmDialog';
import { CardAssignee, StatusDot } from './card-bits';
import { isDoneStatus, isEpic, openSprints, sprintDates } from './sprints';
import { SprintDialog } from './SprintDialog';
import { CompleteSprintDialog } from './CompleteSprintDialog';
import './backlog.css';

type Props = {
  state: RuntimeState;
  projectId: string;
  board: Board;
  /** The project's tickets after the view's filters. */
  tickets: Ticket[];
  runtimeAvailable: boolean;
  onSelectTicket: (id: number) => void;
  onError: (text: string) => void;
};

/** Jira's Backlog: open sprints on top, unplanned tickets below, rows dragged between them. */
export function Backlog({
  state,
  projectId,
  board,
  tickets,
  runtimeAvailable,
  onSelectTicket,
  onError,
}: Props) {
  const sprints = openSprints(state, projectId);
  // Moves wait here until the next snapshot carries them, so a dropped row stays put.
  const [moved, setMoved] = useState<Record<number, string | null>>({});
  const [folded, setFolded] = useState<Record<string, boolean>>({});
  const [dialog, setDialog] = useState<{ sprint: Sprint; starting: boolean } | null>(null);
  const [completing, setCompleting] = useState<Sprint | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const sprintOf = (t: Ticket) => (t.id in moved ? moved[t.id] : (t.sprintId ?? null));
  const work = tickets.filter((t) => t.projectId === projectId && !isEpic(t));
  const epicTitle = (id?: number) => state.tickets.find((t) => t.id === id && isEpic(t))?.title;
  const statusColumn = (status: string) =>
    board.columns.find((c) => (c.value ?? c.name) === status);
  const statusName = (status: string) => statusColumn(status)?.name ?? status;
  const sections = [
    ...sprints.map((sprint) => ({
      key: sprint.id,
      sprint,
      rows: work.filter((t) => sprintOf(t) === sprint.id),
    })),
    {
      key: 'backlog',
      sprint: null,
      rows: work.filter((t) => !sprintOf(t) && !isDoneStatus(t.status)),
    },
  ];

  async function moveTicket(ticket: Ticket, sprintId: string | null) {
    if (!runtimeAvailable || sprintOf(ticket) === sprintId) return;
    setMoved((value) => ({ ...value, [ticket.id]: sprintId }));
    try {
      await command('updateTicket', {
        taskId: ticket.id,
        revision: ticket.revision,
        patch: { sprintId },
      });
    } catch (e) {
      onError(`CVY-${ticket.id} was not moved: ${errorMessage(e)}`);
    } finally {
      setMoved(({ [ticket.id]: _, ...rest }) => rest);
    }
  }
  async function run(action: () => Promise<unknown>, failure: string) {
    try {
      await action();
    } catch (e) {
      onError(`${failure}: ${errorMessage(e)}`);
    }
  }
  const dropProps = (key: string, sprintId: string | null) => ({
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes('application/x-convoy-ticket')) return;
      e.preventDefault();
      setDropTarget(key);
    },
    onDragLeave: () => setDropTarget((value) => (value === key ? null : value)),
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      setDropTarget(null);
      const ticket = work.find(
        (t) => t.id === Number(e.dataTransfer.getData('application/x-convoy-ticket')),
      );
      if (ticket) void moveTicket(ticket, sprintId);
    },
  });

  return (
    <div className="backlog">
      {sections.map(({ key, sprint, rows }) => {
        const done = rows.filter((t) => isDoneStatus(t.status)).length;
        const open = !folded[key];
        return (
          <section key={key} className="backlog-section" aria-label={sprint?.name ?? 'Backlog'}>
            <header>
              <button
                className="backlog-fold"
                aria-expanded={open}
                onClick={() => setFolded((value) => ({ ...value, [key]: open }))}
              >
                {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                <strong>{sprint?.name ?? 'Backlog'}</strong>
              </button>
              <span className="backlog-meta">
                {[
                  sprint && sprintDates(sprint),
                  `${rows.length} ticket${rows.length === 1 ? '' : 's'}`,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
              <span className="backlog-actions">
                {sprint?.state === 'active' && rows.length > 0 && (
                  <>
                    <progress max={rows.length} value={done} aria-label="Sprint progress" />
                    <span className="backlog-meta">
                      {done} of {rows.length} done
                    </span>
                  </>
                )}
                {sprint?.state === 'active' && (
                  <button
                    className="secondary"
                    disabled={!runtimeAvailable}
                    onClick={() => setCompleting(sprint)}
                  >
                    Complete sprint
                  </button>
                )}
                {sprint?.state === 'planned' && (
                  <button
                    className="secondary"
                    disabled={!runtimeAvailable || sprints.some((s) => s.state === 'active')}
                    title={
                      sprints.some((s) => s.state === 'active')
                        ? 'Complete the active sprint first.'
                        : undefined
                    }
                    onClick={() => setDialog({ sprint, starting: true })}
                  >
                    Start sprint
                  </button>
                )}
                {!sprint && (
                  <button
                    className="secondary"
                    disabled={!runtimeAvailable}
                    onClick={() =>
                      void run(() => command('saveSprint', { projectId }), 'Sprint was not created')
                    }
                  >
                    Create sprint
                  </button>
                )}
                {sprint && (
                  <Menu label={`${sprint.name} actions`}>
                    <button onClick={() => setDialog({ sprint, starting: false })}>
                      Edit sprint
                    </button>
                    {sprint.state === 'planned' && (
                      <button
                        onClick={async () => {
                          if (
                            await confirmAction(
                              `Delete ${sprint.name}? Its tickets go back to the backlog.`,
                              { confirmLabel: 'Delete' },
                            )
                          )
                            void run(
                              () => command('deleteSprint', { id: sprint.id }),
                              'Sprint was not deleted',
                            );
                        }}
                      >
                        Delete sprint
                      </button>
                    )}
                  </Menu>
                )}
              </span>
            </header>
            {open && sprint?.goal && <p className="backlog-goal">{sprint.goal}</p>}
            {open && (
              <div
                className={`backlog-rows${dropTarget === key ? ' is-drop-target' : ''}`}
                {...dropProps(key, sprint?.id ?? null)}
              >
                {rows.length === 0 && (
                  <p className="backlog-empty">
                    {sprint
                      ? 'Drag tickets here from the backlog to plan this sprint.'
                      : 'Nothing in the backlog.'}
                  </p>
                )}
                {rows.map((t) => (
                  <div
                    key={t.id}
                    className="backlog-row"
                    draggable={runtimeAvailable}
                    onDragStart={(e) => {
                      e.dataTransfer.setData('application/x-convoy-ticket', String(t.id));
                      e.dataTransfer.effectAllowed = 'move';
                    }}
                  >
                    <GripVertical size={14} className="backlog-grip" aria-hidden="true" />
                    <span className="backlog-priority">
                      {t.priority === 'High' && <ChevronsUp size={14} aria-label="High priority" />}
                    </span>
                    <span className="backlog-key">CVY-{t.id}</span>
                    <span className="backlog-status" title={statusName(t.status)}>
                      <StatusDot
                        color={statusColumn(t.status)?.color}
                        done={isDoneStatus(t.status)}
                      />
                    </span>
                    <button className="backlog-ticket" onClick={() => onSelectTicket(t.id)}>
                      <strong title={t.title}>{t.title}</strong>
                      {epicTitle(t.parentId) && (
                        <span className="backlog-epic">{epicTitle(t.parentId)}</span>
                      )}
                    </button>
                    <CardAssignee ticket={t} state={state} />
                    <Menu label={`Move CVY-${t.id}`}>
                      {[...sprints, null]
                        .filter((target) => (target?.id ?? null) !== sprintOf(t))
                        .map((target) => (
                          <button
                            key={target?.id ?? 'backlog'}
                            disabled={!runtimeAvailable}
                            onClick={() => void moveTicket(t, target?.id ?? null)}
                          >
                            Move to {target?.name ?? 'Backlog'}
                          </button>
                        ))}
                    </Menu>
                  </div>
                ))}
              </div>
            )}
          </section>
        );
      })}
      {completing && (
        <CompleteSprintDialog
          state={state}
          sprint={completing}
          tickets={state.tickets}
          onClose={() => setCompleting(null)}
        />
      )}
      {dialog && (
        <SprintDialog
          key={dialog.sprint.id}
          sprint={dialog.sprint}
          starting={dialog.starting}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}
