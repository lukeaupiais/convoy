import { randomUUID } from 'node:crypto';
import { assigneeRef } from './assignee.mjs';

const maxCommentLength = 20_000;
const readLimit = 200;
const trackedFields = ['title', 'description', 'status', 'priority', 'label', 'assignee', 'reviewerId'];
/** How a field's value is written in activity; assignees become `user:<id>` or `agent:<name>`. */
const fieldValue = (field, value) => (field === 'assignee' ? assigneeRef(value) : (value ?? ''));

/** The actor a principal or agent appears as in a ticket's activity. */
export function activityActor(principal) {
  if (principal?.kind === 'user') return { kind: 'user', id: principal.userId };
  if (principal?.kind === 'service-principal') return { kind: 'service', id: principal.servicePrincipalId };
  if (principal?.kind === 'agent') return { kind: 'agent', id: principal.name };
  return { kind: 'system' };
}

const sameActor = (a, b) => a.kind === b.kind && a.id === b.id;

/**
 * Append-only activity per ticket. Comments are entries a person writes; the
 * other kinds record changes Work has already made. Entries are never removed:
 * a deleted comment keeps its place as a tombstone.
 */
export function createTicketActivity({ state, save, mentions, now = () => new Date().toISOString() }) {
  state.ticketActivity ??= [];
  const ticket = (id) => state.tickets.find((value) => value.id === id);
  function append(ticketId, actor, kind, data = {}) {
    const sequence = state.ticketActivity.reduce(
      (max, entry) => (entry.ticketId === ticketId ? Math.max(max, entry.sequence) : max),
      0,
    ) + 1;
    const entry = { id: randomUUID(), ticketId, sequence, at: now(), actor, kind, data };
    state.ticketActivity.push(entry);
    return entry;
  }
  function body(value) {
    const text = typeof value === 'string' ? value.trim() : '';
    if (!text || text.length > maxCommentLength)
      throw new Error(`A comment needs 1 to ${maxCommentLength} characters.`);
    return text;
  }
  function ownComment(entryId, actor) {
    const entry = state.ticketActivity.find((value) => value.id === entryId && value.kind === 'comment');
    if (!entry || entry.data.deleted) throw new Error('Comment not found.');
    if (!sameActor(entry.actor, actor)) throw new Error('Only the author can change a comment.');
    return entry;
  }
  return {
    commands: ['addTicketComment', 'editTicketComment', 'deleteTicketComment', 'readTicketActivity'],
    async command(c, { principal } = {}) {
      if (c.action === 'readTicketActivity') {
        if (!ticket(c.ticketId)) throw new Error('Ticket not found.');
        if (!Number.isSafeInteger(c.beforeSequence) || c.beforeSequence < 1)
          throw new Error('Choose where older activity starts.');
        return { entries: this.entries(c.ticketId, c.beforeSequence) };
      }
      const actor = activityActor(principal);
      if (c.action === 'addTicketComment') {
        if (!ticket(c.ticketId)) throw new Error('Ticket not found.');
        const existing = state.ticketActivity.find((value) => value.requestId === c.requestId);
        if (existing) {
          if (existing.ticketId !== c.ticketId || !sameActor(existing.actor, actor))
            throw new Error('Request ID belongs to a different comment.');
          return existing;
        }
        const entry = append(c.ticketId, actor, 'comment', { body: body(c.body) });
        entry.requestId = c.requestId;
        await mentions?.recordComment(entry);
        await save();
        return entry;
      }
      const entry = ownComment(c.entryId, actor);
      if (c.action === 'editTicketComment') {
        entry.data = { ...entry.data, body: body(c.body), editedAt: now() };
      } else {
        entry.data = { deleted: true, deletedAt: now() };
      }
      await mentions?.recordComment(entry);
      await save();
      return entry;
    },
    /** Record what a completed Work command changed; `before` holds the tickets as they were. */
    async observe(c, result, before, principal) {
      const actor = activityActor(principal);
      const recorded = [];
      if (c.action === 'createTicket' && result?.id && !before.has(result.id))
        recorded.push(append(result.id, actor, 'created', { origin: result.origin ?? 'convoy' }));
      if (c.action === 'createRelatedTicket' && result?.id && !before.has(result.id)) {
        recorded.push(append(result.id, actor, 'created', { origin: 'convoy' }));
        recorded.push(append(c.sourceTicketId, actor, 'relationChanged', { ticketId: result.id, kind: c.kind ?? 'related', change: 'linked' }));
      }
      if (c.action === 'updateTicket') {
        const id = c.taskId ?? c.ticketId;
        const previous = before.get(id);
        const current = ticket(id);
        for (const field of trackedFields) {
          if (!previous || !current) continue;
          const from = fieldValue(field, previous[field]);
          const to = fieldValue(field, current[field]);
          if (from === to) continue;
          recorded.push(append(id, actor, 'fieldChanged', field === 'title' || field === 'description'
            ? { field }
            : { field, from, to }));
        }
      }
      if (c.action === 'setBoardPlacement' && result?.toColumnId && result.fromColumnId !== result.toColumnId) {
        const board = state.boards?.find((value) => value.id === result.boardId);
        const name = (columnId) => board?.columns.find((column) => column.id === columnId)?.name ?? null;
        recorded.push(append(result.ticketId, actor, 'moved', { boardId: result.boardId, from: name(result.fromColumnId), to: name(result.toColumnId) }));
      }
      if (c.action === 'linkTickets' && result?.id) {
        recorded.push(append(c.sourceTicketId, actor, 'relationChanged', { ticketId: c.targetTicketId, kind: result.kind, change: 'linked' }));
      }
      if (c.action === 'unlinkTickets') {
        const relation = before.get(`relation:${c.relationId}`);
        if (relation)
          recorded.push(append(relation.sourceTicketId, actor, 'relationChanged', { ticketId: relation.targetTicketId, kind: relation.kind, change: 'unlinked' }));
      }
      if (recorded.length) await save();
      return recorded;
    },
    /** What `observe` needs to compare against, captured before the command runs. */
    before(c) {
      const values = new Map();
      for (const id of [c.taskId, c.ticketId].filter((value) => value !== undefined)) {
        const value = ticket(id);
        if (value) values.set(id, structuredClone(value));
      }
      if (c.action === 'createTicket' || c.action === 'createRelatedTicket')
        for (const value of state.tickets) values.set(value.id, true);
      if (c.action === 'unlinkTickets')
        values.set(`relation:${c.relationId}`, state.ticketRelations?.find((value) => value.id === c.relationId));
      return values;
    },
    /** Record a run's new state; the control plane decides when the state changed. */
    recordRun(ticketId, data) {
      if (ticket(ticketId)) append(ticketId, { kind: 'system' }, 'run', data);
    },
    /** The latest entries of one ticket, or those before a sequence, oldest first, without idempotency keys. */
    entries(ticketId, beforeSequence = Infinity) {
      return state.ticketActivity
        .filter((entry) => entry.ticketId === ticketId && entry.sequence < beforeSequence)
        .slice(-readLimit)
        .map(({ requestId: _requestId, ...entry }) => entry);
    },
  };
}
