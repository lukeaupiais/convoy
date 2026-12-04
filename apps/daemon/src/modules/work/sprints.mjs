import { randomUUID } from 'node:crypto';

const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const doneStatus = /^(done|complete|completed|closed|shipped)$/i;
const planningFields = ['sprintId', 'parentId', 'startDate', 'dueDate', 'workType'];
const sprintLength = 14;

function date(value, label) {
  if (value === null) return null;
  if (typeof value !== 'string' || !datePattern.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`)))
    throw new Error(`${label} must be a date like 2026-12-31.`);
  return value;
}
function addDays(value, days) {
  const next = new Date(`${value}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + days);
  return next.toISOString().slice(0, 10);
}
function text(value, label, max, allowEmpty = false) {
  if (typeof value !== 'string') throw new Error(`${label} must be text.`);
  const trimmed = value.trim();
  if ((!allowEmpty && !trimmed) || trimmed.length > max) throw new Error(`${label} must be 1-${max} characters.`);
  return trimmed;
}

/**
 * Sprints, as in Jira Scrum: each project plans planned sprints, runs at most
 * one active sprint, and closes it, moving unfinished tickets on. Tickets also
 * carry roadmap planning: a parent ticket (an epic or any other ticket, so
 * sub-tasks nest like ClickUp's and Linear's) and start and due dates.
 */
export function createSprints({ state, workTypes, today = () => new Date().toISOString().slice(0, 10) }) {
  state.sprints ??= [];
  const ticket = (id) => state.tickets.find((value) => value.id === id);
  const sprint = (id) => {
    const value = state.sprints.find((candidate) => candidate.id === id);
    if (!value) throw new Error('Sprint not found.');
    return value;
  };
  const projectSprints = (projectId) => state.sprints.filter((value) => value.projectId === projectId);
  const open = (value) => {
    if (value.state === 'closed') throw new Error('This sprint is complete.');
    return value;
  };
  /** Any ticket can sit under another in its project, at any depth, as in ClickUp and Linear. Epics stay on top. */
  function checkParent(current, parentId) {
    const parent = ticket(parentId);
    if (!parent || parent.projectId !== current.projectId) throw new Error('Parent must be a ticket in this project.');
    if (workTypes.topLevel(current.projectId, current.workType ?? 'task')) throw new Error('A top-level ticket, like an epic, cannot have a parent.');
    for (let at = parent; at; at = at.parentId !== undefined ? ticket(at.parentId) : null)
      if (at.id === current.id) throw new Error("A ticket can't sit under itself or one of its sub-tasks.");
  }
  function checkDates(value) {
    if (value.startDate && value.endDate && value.endDate < value.startDate)
      throw new Error('A sprint must end after it starts.');
  }
  function create(c) {
    if (!state.projects.some((value) => value.id === c.projectId)) throw new Error('Project not found.');
    const existing = projectSprints(c.projectId);
    const last = existing.map((value) => value.endDate).filter(Boolean).sort().at(-1);
    const startDate = c.startDate !== undefined ? date(c.startDate, 'Start date') : last ? addDays(last, 1) : today();
    const value = {
      id: randomUUID(),
      projectId: c.projectId,
      name: c.name !== undefined ? text(c.name, 'Sprint name', 80) : `Sprint ${existing.length + 1}`,
      goal: c.goal !== undefined ? text(c.goal, 'Sprint goal', 300, true) : '',
      startDate,
      endDate: c.endDate !== undefined ? date(c.endDate, 'End date') : startDate && addDays(startDate, sprintLength - 1),
      state: 'planned',
    };
    checkDates(value);
    state.sprints.push(value);
    return value;
  }
  function update(c) {
    const value = open(sprint(c.id));
    const next = {
      ...value,
      ...(c.name !== undefined ? { name: text(c.name, 'Sprint name', 80) } : {}),
      ...(c.goal !== undefined ? { goal: text(c.goal, 'Sprint goal', 300, true) } : {}),
      ...(c.startDate !== undefined ? { startDate: date(c.startDate, 'Start date') } : {}),
      ...(c.endDate !== undefined ? { endDate: date(c.endDate, 'End date') } : {}),
    };
    checkDates(next);
    return Object.assign(value, next);
  }
  const commands = {
    saveSprint: (c) => (c.id ? update(c) : create(c)),
    deleteSprint(c) {
      const value = open(sprint(c.id));
      for (const t of state.tickets) if (t.sprintId === value.id) delete t.sprintId;
      state.sprints = state.sprints.filter((candidate) => candidate !== value);
      return { id: value.id };
    },
    startSprint(c) {
      const value = sprint(c.id);
      if (value.state !== 'planned') throw new Error('Only a planned sprint can start.');
      if (projectSprints(value.projectId).some((candidate) => candidate.state === 'active'))
        throw new Error('Complete the active sprint first.');
      value.state = 'active';
      value.startDate ??= today();
      value.endDate ??= addDays(value.startDate, sprintLength - 1);
      return value;
    },
    completeSprint(c) {
      const value = sprint(c.id);
      if (value.state !== 'active') throw new Error('Only the active sprint can be completed.');
      const target = c.moveTo ? sprint(c.moveTo) : null;
      if (target && (target.projectId !== value.projectId || target.state !== 'planned'))
        throw new Error('Move open tickets to a planned sprint in this project.');
      let moved = 0;
      for (const t of state.tickets) {
        if (t.sprintId !== value.id || doneStatus.test(t.status.trim())) continue;
        if (target) t.sprintId = target.id;
        else delete t.sprintId;
        t.revision++;
        moved++;
      }
      value.state = 'closed';
      value.completedAt = new Date().toISOString();
      return { sprint: value, moved };
    },
  };
  return {
    commands: Object.keys(commands),
    command: (c) => commands[c.action](c),
    /** Split roadmap fields from a ticket update, checked, so the catalog sees only the fields it owns. */
    planningChange(c) {
      if (c.action === 'createTicket' && c.parentId !== undefined && c.parentId !== null) {
        const { parentId, ...rest } = c;
        const workType = workTypes.creationType(c);
        checkParent({ projectId: c.projectId, workType }, parentId);
        return { command: { ...rest, workType }, change: { parentId } };
      }
      if (c.action !== 'updateTicket' || !c.patch || typeof c.patch !== 'object' || Array.isArray(c.patch)) return null;
      if (!planningFields.some((field) => c.patch[field] !== undefined)) return null;
      const current = ticket(c.taskId);
      if (!current) return null;
      const { sprintId, parentId, startDate, dueDate, workType, ...patch } = c.patch;
      const change = {};
      if (workType !== undefined) {
        workTypes.checkChange({ ...current, ...(parentId !== undefined ? { parentId: parentId ?? undefined } : {}) }, workType);
        change.workType = workType;
      }
      if (sprintId !== undefined) {
        if (sprintId !== null) {
          const target = open(sprint(sprintId));
          if (target.projectId !== current.projectId) throw new Error('Sprint not found.');
        }
        change.sprintId = sprintId;
      }
      if (parentId !== undefined) {
        if (parentId !== null) checkParent({ ...current, ...(workType !== undefined ? { workType } : {}) }, parentId);
        change.parentId = parentId;
      }
      if (startDate !== undefined) change.startDate = date(startDate, 'Start date');
      if (dueDate !== undefined) change.dueDate = date(dueDate, 'Due date');
      const start = change.startDate !== undefined ? change.startDate : current.startDate;
      const due = change.dueDate !== undefined ? change.dueDate : current.dueDate;
      if (start && due && due < start) throw new Error('Due date must be after the start date.');
      return { command: { ...c, patch }, change };
    },
    /** Apply checked roadmap fields once the catalog accepted the command. */
    applyPlanning(c, planned, result) {
      const value = planned && ticket(c.action === 'createTicket' ? result?.id : c.taskId);
      if (!value) return;
      for (const [field, next] of Object.entries(planned.change)) {
        if (next === null) delete value[field];
        else value[field] = next;
      }
    },
  };
}
