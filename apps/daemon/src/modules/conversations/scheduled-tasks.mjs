import { randomUUID } from 'node:crypto';
import { requiredText as text } from '../../shared/validation.mjs';

const repeats = ['hourly', 'daily', 'weekdays', 'weekly'];
const keptRuns = 50;
const commands = ['saveScheduledTask', 'deleteScheduledTask', 'runScheduledTask'];

function zoned(ms, timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
      hour: 'numeric', minute: 'numeric', weekday: 'short',
    }).formatToParts(ms).map((part) => [part.type, part.value]),
  );
  return {
    year: +parts.year, month: +parts.month, day: +parts.day, hour: +parts.hour, minute: +parts.minute,
    weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.weekday),
  };
}

/** The instant a wall-clock time in a time zone happens, allowing for daylight saving. */
function instant({ year, month, day, hour, minute }, timeZone) {
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  const offset = (ms) => {
    const p = zoned(ms, timeZone);
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - (ms - (ms % 60000));
  };
  const first = wall - offset(wall);
  return wall - offset(first);
}

/** The first time after `after` (ms) that the schedule fires. */
export function nextRun(schedule, after) {
  const [hour, minute] = schedule.time.split(':').map(Number);
  if (schedule.repeat === 'hourly') {
    for (let at = after - (after % 60000) + 60000; at < after + 3 * 3600000; at += 60000)
      if (zoned(at, schedule.timeZone).minute === minute) return at;
  }
  for (let offset = 0; offset < 9; offset++) {
    const day = zoned(after + offset * 86400000, schedule.timeZone);
    if (schedule.repeat === 'weekdays' && (day.weekday === 0 || day.weekday === 6)) continue;
    if (schedule.repeat === 'weekly' && day.weekday !== schedule.day) continue;
    const at = instant({ ...day, hour, minute }, schedule.timeZone);
    if (at > after) return at;
  }
  throw new Error('This schedule never runs.');
}

export function validSchedule(input) {
  if (!input || typeof input !== 'object' || !repeats.includes(input.repeat)) throw new Error('Choose how often the task repeats.');
  if (typeof input.time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(input.time)) throw new Error('Choose a time like 08:00.');
  if (input.repeat === 'weekly' && !(Number.isInteger(input.day) && input.day >= 0 && input.day <= 6)) throw new Error('Choose a day of the week.');
  const timeZone = text(input.timeZone, 'Time zone', 80);
  try { new Intl.DateTimeFormat('en-US', { timeZone }); } catch { throw new Error('Unknown time zone.'); }
  return { repeat: input.repeat, time: input.time, timeZone, ...(input.repeat === 'weekly' ? { day: input.day } : {}) };
}

/**
 * Agent tasks that start a new chat on a schedule, as the person who set them up.
 * `start(task)` opens the chat and sends the prompt; it returns { conversationId, sessionId }.
 */
export function createScheduledTasks({ state, save, start, summary, now = () => Date.now() }) {
  state.scheduledTasks ??= [];
  const find = (command) => {
    const task = state.scheduledTasks.find((value) => value.id === command.id);
    if (!task || task.projectId !== command.projectId) throw new Error('Scheduled task not found.');
    return task;
  };
  async function run(task, trigger) {
    const record = { id: randomUUID(), at: new Date(now()).toISOString(), trigger };
    task.runs = [...(task.runs ?? []), record].slice(-keptRuns);
    await save();
    const started = (async () => {
      try {
        Object.assign(record, await start(task, record.id));
      } catch (error) {
        record.error = String(error?.message ?? error).slice(0, 500);
      }
      await save();
    })();
    return { record, started };
  }
  let ticking = false;
  return {
    id: 'scheduled-tasks',
    commands,
    async command(command, { validateClient, principal }) {
      validateClient(command.client);
      if (command.action === 'deleteScheduledTask') {
        const task = find(command);
        state.scheduledTasks = state.scheduledTasks.filter((value) => value !== task);
        await save();
        return { id: task.id };
      }
      // Run now answers at once: the chat starts through commands queued behind this one.
      if (command.action === 'runScheduledTask') return structuredClone((await run(find(command), 'manual')).record);
      const input = command.task ?? {};
      const previous = input.id ? find({ id: input.id, projectId: command.projectId }) : undefined;
      if (previous && previous.revision !== command.revision) throw new Error('This task changed. Reload before saving.');
      const project = state.projects.find((value) => value.id === command.projectId);
      if (!project) throw new Error('Project not found.');
      const schedule = validSchedule(input.schedule);
      const enabled = input.enabled !== false;
      const task = {
        id: previous?.id ?? randomUUID(),
        projectId: project.id,
        name: text(input.name, 'Name', 120),
        prompt: text(input.prompt, 'What the agent should do', 12000),
        model: text(input.model, 'Model', 200),
        schedule,
        enabled,
        // Runs act as whoever last saved the task, with that person's access.
        principal: structuredClone(principal),
        nextRunAt: enabled ? new Date(nextRun(schedule, now())).toISOString() : null,
        runs: previous?.runs ?? [],
        createdAt: previous?.createdAt ?? new Date(now()).toISOString(),
        revision: (previous?.revision ?? 0) + 1,
      };
      if (previous) Object.assign(previous, task);
      else state.scheduledTasks.push(task);
      await save();
      return structuredClone(task);
    },
    /** Starts each task that is due. A task missed while Convoy was off runs once, then keeps its schedule. */
    async tick() {
      if (ticking) return;
      ticking = true;
      try {
        for (const task of state.scheduledTasks) {
          if (!task.enabled || !task.nextRunAt || Date.parse(task.nextRunAt) > now()) continue;
          task.nextRunAt = new Date(nextRun(task.schedule, now())).toISOString();
          await (await run(task, 'schedule')).started;
        }
      } finally {
        ticking = false;
      }
    },
    snapshot({ scope } = {}) {
      return {
        scheduledTasks: state.scheduledTasks
          .filter((task) => !scope || scope.projectIds.includes(task.projectId))
          .map(({ principal: _principal, runs, ...task }) => ({
            ...task,
            runs: (runs ?? []).map((run) => ({ ...run, ...(run.sessionId ? summary(run.sessionId) : {}) })).reverse(),
          })),
      };
    },
  };
}
