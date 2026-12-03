import type { TicketActivityEntry } from '../../shared/api/runtime';

type Names = { currentUserId?: string; userName?: (id: string) => string | undefined };

/** Who did it, as the timeline shows them: "You" for the viewer, an agent by its name. */
export function activityActorName(actor: TicketActivityEntry['actor'], names: Names) {
  if (actor.kind === 'system') return 'Convoy';
  if (actor.kind !== 'user') return actor.id;
  if (actor.id === names.currentUserId) return 'You';
  return names.userName?.(actor.id) ?? 'Unavailable person';
}

/** A person or agent written as `user:<id>` or `agent:<name>` in activity, by name. */
function refName(ref: string | undefined, names: Names) {
  if (!ref) return '';
  if (ref.startsWith('agent:')) return ref.slice(6);
  const id = ref.startsWith('user:') ? ref.slice(5) : ref;
  return activityActorName({ kind: 'user', id }, names);
}

/** The same name as the object of a sentence: "you", or "yourself" when the viewer acted on themselves. */
function objectName(ref: string | undefined, who: string, names: Names) {
  const name = refName(ref, names);
  if (name !== 'You') return name;
  return who === 'You' ? 'yourself' : 'you';
}

const runStates: Record<string, string> = {
  started: 'started',
  finished: 'finished',
  failed: 'failed',
  cancelled: 'was cancelled',
};

/** A run shows only when it started and how it ended; its steps are in the Workflow tab. */
export function shownInTimeline(entry: TicketActivityEntry) {
  return entry.kind !== 'run' || entry.data.state in runStates;
}

/** One plain sentence for an entry other than a comment. */
export function activitySentence(entry: TicketActivityEntry, names: Names) {
  const who = activityActorName(entry.actor, names);
  switch (entry.kind) {
    case 'created':
      return `${who} created this ticket`;
    case 'fieldChanged': {
      if (entry.data.field === 'assignee') {
        const to = objectName(entry.data.to, who, names);
        return to
          ? `${who} assigned this to ${to}`
          : `${who} unassigned ${objectName(entry.data.from, who, names)}`;
      }
      if (entry.data.field === 'reviewerId') {
        const to = objectName(entry.data.to, who, names);
        return to ? `${who} asked ${to} to review` : `${who} removed the reviewer`;
      }
      const { field } = entry.data;
      return entry.data.from === undefined && entry.data.to === undefined
        ? `${who} changed the ${field}`
        : `${who} changed the ${field} from ${entry.data.from || 'none'} to ${entry.data.to || 'none'}`;
    }
    case 'moved':
      return entry.data.from
        ? `${who} moved this from ${entry.data.from} to ${entry.data.to}`
        : `${who} moved this to ${entry.data.to}`;
    case 'relationChanged':
      return `${who} ${entry.data.change} CVY-${entry.data.ticketId}`;
    case 'run':
      return `${entry.data.workflow} ${runStates[entry.data.state] ?? entry.data.state}`;
    case 'comment':
      return `${who} commented`;
  }
}

/** A short relative time such as "now", "5m", "3h" or "2d". */
export function relativeTime(at: string, now: number) {
  const minutes = Math.max(0, Math.floor((now - Date.parse(at)) / 60000));
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}
