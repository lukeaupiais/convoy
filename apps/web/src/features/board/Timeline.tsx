import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { ChevronDown, ChevronRight, Plus } from 'lucide-react';
import { command, type RuntimeState, type Ticket } from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';
import { newId } from '../../shared/lib/browser';
import { isDoneStatus, isEpic } from './sprints';
import { addDays, draggedDates, fromDay, timelineRange, toDay, type BarDrag } from './timeline';
import './timeline.css';

type Dates = { startDate: string; dueDate: string };
type Props = {
  state: RuntimeState;
  projectId: string;
  /** The project's tickets after the view's filters. */
  tickets: Ticket[];
  runtimeAvailable: boolean;
  onSelectTicket: (id: number) => void;
  onError: (text: string) => void;
};
const months = 4;
const newBarDays = 14;
const localToday = () => {
  const now = new Date();
  return fromDay(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86_400_000);
};

/** Jira's Timeline: epics as bars across months and sprints; drag a bar or its ends to plan. */
export function Timeline({
  state,
  projectId,
  tickets,
  runtimeAvailable,
  onSelectTicket,
  onError,
}: Props) {
  const today = localToday();
  const range = timelineRange(today, months);
  const lanes = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState<Record<number, boolean>>({});
  // Dates being dragged, then saved, until the next snapshot carries them.
  const [planned, setPlanned] = useState<Record<number, Dates>>({});
  const [creating, setCreating] = useState<string | null>(null);
  const project = tickets.filter((t) => t.projectId === projectId);
  const epics = project.filter(isEpic);
  const childrenOf = (epic: Ticket) => project.filter((t) => t.parentId === epic.id && !isEpic(t));
  const datesOf = (t: Ticket): Dates | null =>
    planned[t.id] ??
    (t.startDate && t.dueDate ? { startDate: t.startDate, dueDate: t.dueDate } : null);
  const percent = (day: number) => `${((day - range.start) / range.days) * 100}%`;
  const sprints = (state.sprints ?? []).filter(
    (s) => s.projectId === projectId && s.startDate && s.endDate,
  );

  async function save(ticket: Ticket, dates: Dates) {
    setPlanned((value) => ({ ...value, [ticket.id]: dates }));
    try {
      await command('updateTicket', { taskId: ticket.id, revision: ticket.revision, patch: dates });
    } catch (e) {
      onError(`CVY-${ticket.id} dates were not saved: ${errorMessage(e)}`);
    } finally {
      setPlanned(({ [ticket.id]: _, ...rest }) => rest);
    }
  }
  function drag(event: ReactPointerEvent, ticket: Ticket, dates: Dates, mode: BarDrag) {
    if (!runtimeAvailable || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const dayWidth = (lanes.current?.getBoundingClientRect().width ?? 1) / range.days;
    const from = event.clientX;
    let next = dates;
    const move = (e: PointerEvent) => {
      next = draggedDates(dates, mode, Math.round((e.clientX - from) / dayWidth));
      setPlanned((value) => ({ ...value, [ticket.id]: next }));
    };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
      if (next.startDate !== dates.startDate || next.dueDate !== dates.dueDate)
        void save(ticket, next);
      else onSelectTicket(ticket.id);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
  }
  function schedule(event: ReactPointerEvent<HTMLDivElement>, ticket: Ticket) {
    if (!runtimeAvailable || event.button !== 0) return;
    const box = event.currentTarget.getBoundingClientRect();
    const day = range.start + Math.floor(((event.clientX - box.left) / box.width) * range.days);
    const startDate = fromDay(day);
    void save(ticket, { startDate, dueDate: addDays(startDate, newBarDays - 1) });
  }
  async function createEpic(title: string) {
    setCreating(null);
    if (!title.trim()) return;
    try {
      await command('createTicket', { requestId: newId(), projectId, title, workType: 'epic' });
    } catch (e) {
      onError(`Epic was not created: ${errorMessage(e)}`);
    }
  }
  const row = (t: Ticket, child: boolean) => {
    const dates = datesOf(t);
    const kids = child ? [] : childrenOf(t);
    const done = kids.filter((k) => isDoneStatus(k.status)).length;
    return {
      label: (
        <div key={`l${t.id}`} className={`timeline-label${child ? ' is-child' : ''}`}>
          {!child && (
            <button
              className="timeline-fold"
              aria-label={expanded[t.id] ? `Collapse ${t.title}` : `Expand ${t.title}`}
              aria-expanded={!!expanded[t.id]}
              disabled={!kids.length}
              onClick={() => setExpanded((value) => ({ ...value, [t.id]: !value[t.id] }))}
            >
              {expanded[t.id] ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </button>
          )}
          <button className="timeline-ticket" onClick={() => onSelectTicket(t.id)}>
            <span>CVY-{t.id}</span>
            <strong title={t.title}>{t.title}</strong>
          </button>
          {!child && kids.length > 0 && (
            <span className="timeline-meta">{Math.round((done / kids.length) * 100)}%</span>
          )}
        </div>
      ),
      lane: (
        <div
          key={`b${t.id}`}
          className={`timeline-lane${child ? ' is-child' : ''}`}
          onPointerDown={dates ? undefined : (e) => schedule(e, t)}
        >
          {dates ? (
            <div
              className="timeline-bar"
              role="button"
              tabIndex={-1}
              aria-label={`${t.title}: ${dates.startDate} to ${dates.dueDate}`}
              style={{
                left: percent(toDay(dates.startDate)),
                width: percent(toDay(dates.dueDate) + 1 + range.start - toDay(dates.startDate)),
              }}
              onPointerDown={(e) => drag(e, t, dates, 'move')}
            >
              {kids.length > 0 && (
                <i style={{ width: `${(done / kids.length) * 100}%` }} aria-hidden="true" />
              )}
              <span className="timeline-handle" onPointerDown={(e) => drag(e, t, dates, 'start')} />
              <span
                className="timeline-handle is-end"
                onPointerDown={(e) => drag(e, t, dates, 'end')}
              />
            </div>
          ) : (
            !child && <span className="timeline-hint">No dates · click to schedule</span>
          )}
        </div>
      ),
    };
  };
  const rows = epics.flatMap((epic) => [
    row(epic, false),
    ...(expanded[epic.id] ? childrenOf(epic).map((t) => row(t, true)) : []),
  ]);

  return (
    <div className="timeline">
      <div className="timeline-side">
        <div className="timeline-head">Epic</div>
        {rows.map((r) => r.label)}
        {creating === null ? (
          <button
            className="timeline-create"
            disabled={!runtimeAvailable}
            onClick={() => setCreating('')}
          >
            <Plus size={14} /> Create epic
          </button>
        ) : (
          <input
            className="timeline-create-input"
            autoFocus
            aria-label="Epic name"
            placeholder="What's the epic?"
            maxLength={200}
            value={creating}
            onChange={(e) => setCreating(e.target.value)}
            onBlur={() => void createEpic(creating)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void createEpic(creating);
              if (e.key === 'Escape') setCreating(null);
            }}
          />
        )}
      </div>
      <div className="timeline-grid" ref={lanes}>
        <div className="timeline-months">
          {range.months.map((m) => (
            <span
              key={m.offset}
              style={{
                left: percent(range.start + m.offset),
                width: percent(range.start + m.days),
              }}
            >
              {m.name}
            </span>
          ))}
        </div>
        <div className="timeline-sprints">
          {sprints.map((s) => (
            <span
              key={s.id}
              className={s.state === 'active' ? 'is-active' : undefined}
              style={{
                left: percent(toDay(s.startDate!)),
                width: percent(toDay(s.endDate!) + 1 + range.start - toDay(s.startDate!)),
              }}
            >
              {s.name}
            </span>
          ))}
        </div>
        {range.months.map((m) => (
          <span
            key={m.offset}
            className="timeline-gridline"
            style={{ left: percent(range.start + m.offset) }}
          />
        ))}
        <span className="timeline-today" style={{ left: percent(toDay(today)) }} />
        {rows.map((r) => r.lane)}
      </div>
      {epics.length === 0 && (
        <p className="timeline-empty">
          Epics group tickets into bigger pieces of work. Create one, then give tickets a Parent.
        </p>
      )}
    </div>
  );
}
