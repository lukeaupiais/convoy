import { randomUUID } from 'node:crypto';

// Board configuration is deliberately independent from execution and workflow state.
// Every board groups tickets by their shared status: each column is one status value,
// so a ticket sits in the same column on every board that shows it.
const colours = ['teal', 'blue', 'amber', 'violet', 'rose', 'slate'];
const groupingFields = new Set(['status', 'priority', 'label', 'agent']);
const safeId = (value, label) => {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][\w-]{0,79}$/.test(value)) throw new Error(`${label} must be a stable ID.`);
  return value;
};
const requiredText = (value, label, max = 120) => {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new Error(`${label} is required and must be at most ${max} characters.`);
  return value.trim();
};
const optionalText = (value, label, max = 4000) => {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string' || value.length > max) throw new Error(`${label} must be at most ${max} characters.`);
  return value.trim();
};
const uniqueList = (value, label, max = 100) => {
  if (!Array.isArray(value) || value.length > max || value.some(x => typeof x !== 'string' || !x.trim() || x.length > 120)) throw new Error(`${label} must be a list of names or IDs.`);
  return [...new Set(value.map(x => x.trim()))];
};
const clone = value => structuredClone(value);

function colour(value, index) {
  if (value === undefined) return colours[index % colours.length];
  if (typeof value !== 'string' || !(/^[\w-]{1,30}$/.test(value) || /^#[0-9a-fA-F]{6}$/.test(value))) throw new Error('Column colour is invalid.');
  return value;
}

function columns(input) {
  if (!Array.isArray(input) || input.length < 1 || input.length > 40) throw new Error('A board requires 1–40 columns.');
  const ids = new Set();
  return input.map((original, index) => {
    const id = safeId(original?.id ?? `column-${index + 1}`, 'Column ID');
    if (ids.has(id)) throw new Error(`Column ID ${id} is duplicated.`);
    ids.add(id);
    const value = { id, name: requiredText(original?.name, `Column ${index + 1} name`), color: colour(original?.color, index), wipLimit: null };
    if (original?.wipLimit !== undefined && original.wipLimit !== null) {
      if (!Number.isSafeInteger(original.wipLimit) || original.wipLimit < 0 || original.wipLimit > 10000) throw new Error(`${value.name}: WIP limit must be 1–10000 or empty.`);
      value.wipLimit = original.wipLimit || null;
    }
    value.value = requiredText(original?.value ?? value.name, `${value.name} status`, 80);
    if (original?.value === undefined) value.valueFromName = true;
    return value;
  });
}

// Keeps a column's status when it is renamed in an editor that does not send values.
function keepColumnValues(next, old) {
  for (const column of next) {
    const previous = old?.columns.find(value => value.id === column.id);
    if (previous && column.valueFromName) column.value = previous.value;
    delete column.valueFromName;
  }
  const values = next.map(column => column.value);
  if (new Set(values).size !== values.length) throw new Error('Each column needs its own status.');
  return next;
}

function swimlanes(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Swimlane configuration is invalid.');
  const mode = input.mode ?? 'none';
  if (!['none', 'project', 'agent', 'priority', 'field'].includes(mode)) throw new Error('Unknown swimlane mode.');
  const result = { mode };
  if (mode === 'field') {
    if (typeof input.field !== 'string' || (!groupingFields.has(input.field) && !/^custom\.[\w-]{1,60}$/.test(input.field))) throw new Error('Swimlane field is invalid.');
    result.field = input.field;
  }
  if (input.values !== undefined) result.values = uniqueList(input.values, 'Swimlane values', 100);
  return result;
}

function filters(input = {}, projectIds) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Board filters are invalid.');
  const result = {};
  if (input.projectIds !== undefined) {
    result.projectIds = uniqueList(input.projectIds, 'Project filters');
    if (projectIds && result.projectIds.some(id => !projectIds.includes(id))) throw new Error('Board filter contains an unavailable project.');
  }
  if (input.origins !== undefined) {
    result.origins = uniqueList(input.origins, 'Ticket origins', 4);
    if (result.origins.some(value => !['convoy', 'external', 'browser-import', 'session-migration'].includes(value))) throw new Error('Unknown ticket origin.');
  }
  for (const key of ['workTypes', 'importBindingIds']) if (input[key] !== undefined) result[key] = uniqueList(input[key], `Filter ${key}`, 100);
  for (const key of ['statuses', 'labels', 'agents', 'priorities']) if (input[key] !== undefined) result[key] = uniqueList(input[key], `Filter ${key}`, 100);
  if (input.query !== undefined) result.query = optionalText(input.query, 'Board query', 200);
  return result;
}

function creationPolicy(input = { mode: 'convoy' }) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Board creation policy is invalid.');
  const mode = input.mode ?? 'convoy';
  if (!['convoy', 'ask', 'connection'].includes(mode)) throw new Error('Unknown board creation policy.');
  if (mode !== 'connection') return { mode };
  return { mode, connectionId: safeId(input.connectionId, 'Connection ID') };
}

function boardInput(input, projects, old) {
  const projectIds = uniqueList(input.projectIds ?? projects.map(p => p.id), 'Board projects');
  const knownProjects = new Set(projects.map(p => p.id));
  if (projectIds.some(id => !knownProjects.has(id))) throw new Error('Board contains an unknown project.');
  const value = {
    id: old?.id ?? safeId(input.id ?? randomUUID(), 'Board ID'),
    name: requiredText(input.name, 'Board name'),
    description: optionalText(input.description, 'Board description'),
    projectIds,
    columns: keepColumnValues(columns(input.columns), old),
    swimlanes: swimlanes(input.swimlanes),
    filters: filters(input.filters, projectIds.length ? projectIds : projects.map(p => p.id)),
    cardFields: uniqueList(input.cardFields ?? ['priority', 'label', 'agent', 'project'], 'Card fields', 30),
    creationPolicy: creationPolicy(input.creationPolicy ?? old?.creationPolicy),
    creationWorkType: safeId(input.creationWorkType ?? old?.creationWorkType ?? 'task', 'Creation work type'),
    destinationConnectionIds: uniqueList(input.destinationConnectionIds ?? old?.destinationConnectionIds ?? [], 'Board destinations', 30),
    density: input.density ?? 'comfortable',
    revision: (old?.revision ?? 0) + 1,
  };
  if (!['compact', 'comfortable', 'spacious'].includes(value.density)) throw new Error('Board density must be compact, comfortable or spacious.');
  return value;
}

function templateInput(input, old) {
  const value = {
    id: old?.id ?? safeId(input.id ?? randomUUID(), 'Template ID'),
    name: requiredText(input.name, 'Board template name'),
    description: optionalText(input.description, 'Board template description'),
    columns: keepColumnValues(columns(input.columns), old),
    swimlanes: swimlanes(input.swimlanes),
    filters: filters(input.filters),
    cardFields: uniqueList(input.cardFields ?? ['priority', 'label', 'agent', 'project'], 'Card fields', 30),
    creationPolicy: creationPolicy(input.creationPolicy ?? old?.creationPolicy),
    creationWorkType: safeId(input.creationWorkType ?? old?.creationWorkType ?? 'task', 'Creation work type'),
    destinationConnectionIds: uniqueList(input.destinationConnectionIds ?? old?.destinationConnectionIds ?? [], 'Board destinations', 30),
    density: input.density ?? 'comfortable',
    revision: (old?.revision ?? 0) + 1,
  };
  if (!['compact', 'comfortable', 'spacious'].includes(value.density)) throw new Error('Template density must be compact, comfortable or spacious.');
  return value;
}

function defaultBoard(projects) {
  return {
    id: 'default-board', name: 'Project board', description: 'The editable board created from the original ticket phases.',
    projectIds: projects.map(p => p.id),
    columns: [
      { id: 'column-backlog', name: 'Backlog', value: 'Backlog', color: 'slate', wipLimit: null },
      { id: 'column-ready', name: 'Ready', value: 'Ready', color: 'blue', wipLimit: null },
      { id: 'column-in-progress', name: 'In progress', value: 'In progress', color: 'teal', wipLimit: null },
      { id: 'column-in-review', name: 'In review', value: 'In review', color: 'amber', wipLimit: null },
      { id: 'column-done', name: 'Done', value: 'Done', color: 'violet', wipLimit: null },
    ],
    swimlanes: { mode: 'none' }, filters: {}, cardFields: ['priority', 'label', 'agent', 'project'], revision: 1,
    density: 'comfortable',
  };
}

function defaultTemplates() {
  return [
    { id: 'software-delivery', name: 'Software delivery', description: 'A lightweight flow for shipping changes.', columns: [{ id: 'backlog', name: 'Backlog', value: 'Backlog', color: 'slate' }, { id: 'ready', name: 'Ready', value: 'Ready', color: 'blue' }, { id: 'doing', name: 'Doing', value: 'Doing', color: 'teal' }, { id: 'review', name: 'Review', value: 'Review', color: 'amber' }, { id: 'done', name: 'Done', value: 'Done', color: 'violet' }], swimlanes: { mode: 'none' }, filters: {}, cardFields: ['priority', 'label', 'agent', 'project'], density: 'comfortable', revision: 1 },
    { id: 'research', name: 'Research', description: 'Capture questions, evidence and decisions.', columns: [{ id: 'questions', name: 'Questions', value: 'Questions', color: 'blue' }, { id: 'investigating', name: 'Investigating', value: 'Investigating', color: 'teal' }, { id: 'synthesising', name: 'Synthesising', value: 'Synthesising', color: 'amber' }, { id: 'complete', name: 'Complete', value: 'Complete', color: 'violet' }], swimlanes: { mode: 'none' }, filters: {}, cardFields: ['priority', 'label', 'agent', 'project'], density: 'comfortable', revision: 1 },
  ];
}

// Before every board grouped by status, a board could keep its own columns ('local'),
// or group by priority, label, agent or a custom field. This gives each such board's
// columns a status, and sets each ticket's status to the column it sat in. The column
// is read the way the ticket view read it: a status board first, then the first board
// showing the ticket. Tickets whose status an external source owns keep that status.
function groupEveryBoardByStatus(state, visible) {
  const byStatus = b => b.grouping?.mode === 'field' && b.grouping.field === 'status';
  const oldColumn = (b, t) => {
    if (b.grouping?.mode === 'field') {
      const field = b.grouping.field;
      const value = String((field.startsWith('custom.') ? t.customFields?.[field.slice(7)] : t[field]) ?? '');
      return b.columns.find(c => c.value === value) ?? b.columns.find(c => c.id === value) ?? b.columns[0];
    }
    // A ticket a board never placed showed in the column named for its status, else the first.
    const columnId = state.boardPlacements[String(t.id)]?.[b.id]?.columnId;
    return b.columns.find(c => c.id === columnId) ?? b.columns.find(c => c.name === t.status) ?? b.columns[0];
  };
  for (const t of state.tickets) {
    if (t.externalLinks?.some(link => link.fieldOwnership?.status === 'external')) continue;
    const showing = state.boards.filter(b => b.projectIds?.includes(t.projectId) && b.columns?.length && visible(b, t));
    const source = showing.find(byStatus) ?? showing[0];
    if (!source) continue;
    const column = oldColumn(source, t);
    const status = (byStatus(source) ? column.value ?? column.name : column.name).slice(0, 80);
    if (t.status !== status) { t.status = status; t.revision = (t.revision ?? 0) + 1; }
  }
  for (const b of [...state.boards, ...state.boardTemplates]) {
    const keep = byStatus(b);
    const used = new Set();
    for (const column of b.columns ?? []) {
      let value = (keep ? column.value ?? column.name : column.name).slice(0, 80);
      for (let n = 2; used.has(value); n++) value = `${column.name.slice(0, 74)} (${n})`;
      used.add(value); column.value = value;
    }
    delete b.grouping;
  }
}

export function createBoards({ state, save, projects, ticket, referencedColumn = () => false, referencedBoard = () => false, writeStatus }) {
  state.boards ??= [];
  state.boardTemplates ??= [];
  state.boardPlacements ??= {};
  // This migration is additive and idempotent. Existing ticket IDs/statuses remain authoritative.
  if (state.boardMigrationVersion === undefined) {
    // The first migration is additive. Thereafter users may rename or delete any board,
    // including this starter board, without it being recreated on daemon restart.
    if (!state.boards.length) state.boards.unshift(defaultBoard(projects));
    state.boardMigrationVersion = 1;
  }
  if (state.boardTemplateMigrationVersion === undefined) {
    if (!state.boardTemplates.length) state.boardTemplates.push(...defaultTemplates());
    state.boardTemplateMigrationVersion = 1;
  }
  if (state.boardMigrationVersion < 2) {
    groupEveryBoardByStatus(state, isVisible);
    state.boardMigrationVersion = 2;
  }
  const workflowReferencesColumn = (boardId, columnId) => referencedColumn(boardId, columnId);
  const workflowReferencesBoard = boardId => referencedBoard(boardId);
  // Kept for callers that register new tickets; a ticket's column now follows its status.
  function ensureTicket(value) {
    return state.boardPlacements[String(value.id)] ??= {};
  }
  const board = id => { const value = state.boards.find(b => b.id === id); if (!value) throw new Error('Board not found.'); return value; };
  const template = id => { const value = state.boardTemplates.find(b => b.id === id); if (!value) throw new Error('Board template not found.'); return value; };
  const normalizePlacement = (boardValue, placement) => {
    if (!placement || typeof placement !== 'object') throw new Error('Board placement is invalid.');
    safeId(placement.columnId, 'Column ID');
    if (!boardValue.columns.some(column => column.id === placement.columnId)) throw new Error('Column does not belong to this board.');
    const result = { columnId: placement.columnId, swimlaneKey: placement.swimlaneKey == null ? null : requiredText(placement.swimlaneKey, 'Swimlane key', 200), revision: (placement.revision ?? 0) + 1 };
    return result;
  };
  const hasTickets = (b, column) => state.tickets.some(t => (!b.projectIds?.length || b.projectIds.includes(t.projectId)) && t.status === column.value);
  function assertColumnReferences(old, next) {
    const changed = old.columns.filter(column => next.columns.find(value => value.id === column.id)?.value !== column.value);
    for (const column of changed) {
      if (workflowReferencesColumn(old.id, column.id)) throw new Error(`Column ${column.name} is referenced by a workflow and cannot be deleted.`);
      if (hasTickets(old, column)) throw new Error(`Column ${column.name} has tickets. Move them to another column before changing or deleting it.`);
    }
  }
  function visibleTickets(boardValue) {
    return state.tickets.filter(t => isVisible(boardValue, t));
  }
  function isVisible(boardValue, original, override = {}) {
    const t = { ...original, ...override, customFields: override.customFields ?? original.customFields };
    const selectedProjects = new Set(boardValue.filters?.projectIds?.length ? boardValue.filters.projectIds : (boardValue.projectIds?.length ? boardValue.projectIds : projects.map(p => p.id)));
    {
      if (!selectedProjects.has(t.projectId)) return false;
      const f = boardValue.filters ?? {};
      if (f.origins?.length && !f.origins.includes(t.origin ?? 'convoy')) return false;
      if (f.workTypes?.length && !f.workTypes.includes(t.workType ?? 'task')) return false;
      if (f.importBindingIds?.length && !state.ticketImportMemberships?.some(m => m.ticketId === t.id && f.importBindingIds.includes(m.bindingId))) return false;
      if (f.statuses?.length && !f.statuses.includes(t.status)) return false;
      if (f.labels?.length && !f.labels.includes(t.label)) return false;
      if (f.agents?.length && !f.agents.includes(t.agent)) return false;
      if (f.priorities?.length && !f.priorities.includes(t.priority)) return false;
      if (f.query && !`${t.title} ${t.description ?? ''}`.toLowerCase().includes(f.query.toLowerCase())) return false;
      return true;
    }
  }
  // A ticket sits in the column for its status. A status no column has falls back to the first column.
  const statusColumn = (b, t) => b.columns.find(c => c.value === String(t.status ?? '')) ?? b.columns[0];
  function computedPlacement(b, t) {
    const stored = state.boardPlacements[String(t.id)]?.[b.id];
    return { ...(stored ?? {}), columnId: statusColumn(b, t).id };
  }
  const wipColumn = (b, t) => computedPlacement(b, t).columnId;
  function wipCounts(boardValue, tickets) {
    const counts = new Map();
    for (const value of tickets) {
      if (!isVisible(boardValue, value)) continue;
      const columnId = wipColumn(boardValue, value);
      counts.set(columnId, (counts.get(columnId) ?? 0) + 1);
    }
    return counts;
  }
  function validateProjectedWip(before, after) {
    // WIP is a projection of the complete board view, not a property of the
    // shared ticket, including the first column's fallback for unknown statuses.
    for (const b of state.boards) {
      const previous = wipCounts(b, before); const projected = wipCounts(b, after);
      for (const column of b.columns) {
        if (column.wipLimit === null) continue;
        const beforeCount = previous.get(column.id) ?? 0; const afterCount = projected.get(column.id) ?? 0;
        // Existing over-limit data is tolerated. Only an operation that adds
        // membership to a capped column (or otherwise increases its count)
        // is rejected.
        if (afterCount > column.wipLimit && afterCount > beforeCount) throw new Error(`Column ${column.name} is at its WIP limit.`);
      }
    }
  }
  function validateTicketUpdate(t, patch) {
    const projected = { ...t, ...patch, customFields: patch.customFields === undefined ? t.customFields : patch.customFields };
    const before = state.tickets; const after = state.tickets.map(value => value.id === t.id ? projected : value);
    validateProjectedWip(before, after);
  }
  function validateNewTicket(candidate) {
    validateProjectedWip(state.tickets, [...state.tickets, candidate]);
  }
  function validateTicketBatch(changes) {
    if (!Array.isArray(changes)) throw new Error('Ticket changes must be a list.');
    const projected = new Map(state.tickets.map(value => [value.id, value]));
    for (const change of changes) projected.set(change.next.id, change.next);
    validateProjectedWip(state.tickets, [...projected.values()]);
  }
  return {
    columnTransitions(before, after) {
      return state.boards.filter(b => isVisible(b, after)).flatMap(b => {
        const fromColumnId = before && isVisible(b, before) ? computedPlacement(b,before).columnId : undefined;
        const toColumnId = computedPlacement(b,after).columnId;
        return fromColumnId !== toColumnId ? [{ boardId:b.id, fromColumnId, toColumnId }] : [];
      });
    },
    board, template, visibleTickets, computedPlacement, validateTicketUpdate, validateNewTicket, validateTicketBatch,
    assertTicketVisible(boardId, value) {
      if (!isVisible(board(boardId), value)) throw new Error('Ticket is excluded by this board’s membership filters.');
    },
    validateColumnDeletion(boardId, columnId) {
      const b = board(boardId); const c = b.columns.find(value => value.id === columnId); if (!c) throw new Error('Column not found.');
      if (workflowReferencesColumn(boardId, columnId)) throw new Error(`Column ${c.name} is referenced by a workflow and cannot be deleted.`);
      if (hasTickets(b, c)) throw new Error(`Column ${c.name} has tickets. Move them to another column before deleting it.`);
      return true;
    },
    ensureTicket,
    async command(c) {
      if (c.action === 'saveBoard') {
        const old = c.id ? state.boards.find(value => value.id === c.id) : null;
        if (old && c.revision !== old.revision) throw new Error('Board changed in another client. Reload before saving.');
        const value = boardInput(c, projects, old); if (old) assertColumnReferences(old, value);
        if (value.destinationConnectionIds.some(id => {
          const source = state.ticketConnections?.find(item => item.id === id);
          return !source || value.projectIds.some(projectId => projects.find(project => project.id === projectId)?.organizationId !== source.organizationId);
        })) throw new Error('Board destination is unavailable to its projects.');
        if (value.creationPolicy.mode === 'connection') {
          const source = state.ticketConnections?.find(item => item.id === value.creationPolicy.connectionId);
          if (!source || !value.destinationConnectionIds.includes(source.id)) throw new Error('Board creation connection must be enabled as a destination.');
        }
        if (old) Object.assign(old, value); else state.boards.push(value);
        await save(); return clone(value);
      }
      if (c.action === 'deleteBoard') {
        const old = board(c.id);
        if (c.revision !== old.revision) throw new Error('Board changed in another client. Reload before deleting.');
        if (workflowReferencesBoard(old.id)) throw new Error(`Board ${old.name} is referenced by a workflow and cannot be deleted.`);
        state.boards = state.boards.filter(value => value.id !== old.id); for (const placements of Object.values(state.boardPlacements)) delete placements[old.id]; await save(); return { id: old.id, deleted: true };
      }
      if (c.action === 'saveBoardTemplate') {
        const old = c.id ? state.boardTemplates.find(value => value.id === c.id) : null; if (old && c.revision !== old.revision) throw new Error('Board template changed in another client. Reload before saving.');
        const value = templateInput(c, old); if (old) Object.assign(old, value); else state.boardTemplates.push(value); await save(); return clone(value);
      }
      if (c.action === 'deleteBoardTemplate') {
        const old = template(c.id); if (c.revision !== old.revision) throw new Error('Board template changed in another client. Reload before deleting.');
        state.boardTemplates = state.boardTemplates.filter(value => value.id !== old.id); await save(); return { id: old.id, deleted: true };
      }
      if (c.action === 'createBoardFromTemplate') {
        const source = template(c.templateId); const value = boardInput({ ...source, ...c, id: c.id ?? randomUUID(), name: c.name ?? source.name, columns: c.columns ?? source.columns, swimlanes: c.swimlanes ?? source.swimlanes, filters: c.filters ?? source.filters, cardFields: c.cardFields ?? source.cardFields, density: c.density ?? source.density }, projects, null);
        if (value.destinationConnectionIds.length || value.creationPolicy.mode === 'connection') throw new Error('Choose integration destinations when creating a board from a template.');
        state.boards.push(value); await save(); return clone(value);
      }
      if (c.action === 'setBoardPlacement') {
        const b = board(c.boardId); const t = ticket(c.ticketId); if (!t) throw new Error('Ticket not found.');
        if (c.revision !== t.revision) throw new Error('Ticket changed in another client. Reload before placing it.');
        if (b.projectIds?.length && !b.projectIds.includes(t.projectId)) throw new Error('Ticket project is not available on this board.');
        if (!isVisible(b, t)) throw new Error('Ticket is excluded by this board’s membership filters.');
        const fromColumnId = computedPlacement(b, t).columnId;
        const normalized = normalizePlacement(b, c.placement);
        const column = b.columns.find(value => value.id === normalized.columnId);
        const externalStatus = t.externalLinks?.some(value => value.fieldOwnership?.status === 'external');
        if (externalStatus && !writeStatus) throw new Error(`This ticket's status is owned by the external source. Change it there and sync again.`);
        const fieldValue = column.value;
        const previousFieldValue = t.status;
        const projected = { status: fieldValue };
        for (const affected of state.boards) {
          const affectedColumn = affected === b ? column : affected.columns.find(value => value.value === fieldValue);
          if (!affectedColumn || affectedColumn.wipLimit === null || !isVisible(affected, t, projected)) continue;
          const visible = visibleTickets(affected).filter(value => value.id !== t.id);
          if (visible.filter(value => wipColumn(affected, value) === affectedColumn.id).length >= affectedColumn.wipLimit) throw new Error(`Column ${affectedColumn.name} is at its WIP limit.`);
        }
        // All checks above happen before either the board placement or shared field is changed.
        if (externalStatus && previousFieldValue !== fieldValue) await writeStatus(t, fieldValue, c);
        state.boardPlacements[String(t.id)] ??= {};
        state.boardPlacements[String(t.id)][b.id] = normalized;
        t.status = fieldValue;
        if (!externalStatus || previousFieldValue === fieldValue) t.revision++;
        await save(); return {
          ticketId: t.id,
          boardId: b.id,
          placement: clone(normalized),
          fromColumnId,
          toColumnId: normalized.columnId,
          ticketFieldsChanged: previousFieldValue !== fieldValue
            ? [{ field: 'status', from: previousFieldValue ?? null, to: fieldValue }]
            : [],
          revision: t.revision,
        };
      }
      if (c.action === 'clearBoardPlacement') {
        const b = board(c.boardId); const t = ticket(c.ticketId); if (!t) throw new Error('Ticket not found.');
        if (c.revision !== t.revision) throw new Error('Ticket changed in another client. Reload before placing it.');
        const fromColumnId = computedPlacement(b, t).columnId;
        if (state.boardPlacements[String(t.id)]) delete state.boardPlacements[String(t.id)][b.id];
        const toColumnId = computedPlacement(b, t).columnId;
        t.revision++; await save(); return { ticketId: t.id, boardId: b.id, fromColumnId, toColumnId, revision: t.revision };
      }
      throw new Error('Unknown board command.');
    },
    snapshot() {
      return {
        boards: state.boards.map(b => ({ ...clone(b), tickets: visibleTickets(b).map(t => ({ ticketId: t.id, ...computedPlacement(b, t) })) })),
        boardTemplates: clone(state.boardTemplates),
      };
    },
  };
}

