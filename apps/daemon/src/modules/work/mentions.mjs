import { randomUUID } from 'node:crypto';

/** A mention as comments write it: `@[Kim Lee](user:kim)`. The name is display text only. */
const mentionPattern = /@\[([^\]\n]{1,100})\]\(user:([\w.@-]{1,200})\)/g;
const excerptLength = 280;

/** The user IDs a comment mentions, each once, in order. */
export function mentionedUserIds(body) {
  return [...new Set([...body.matchAll(mentionPattern)].map((match) => match[2]))];
}

/** A comment as plain text, with each mention shown as `@Name`, cut for the Inbox. */
function excerpt(body) {
  const text = body.replace(mentionPattern, '@$1').replace(/\s+/g, ' ').trim();
  return text.length > excerptLength ? `${text.slice(0, excerptLength - 1).trimEnd()}…` : text;
}

/**
 * Per-person mentions from ticket comments. Each mentioned project member gets
 * one mention per comment, which stays until they mark it done.
 */
export function createMentions({ state, isProjectMember = async () => false, now = () => new Date().toISOString() }) {
  state.mentions ??= [];
  const ticket = (id) => state.tickets.find((value) => value.id === id);
  return {
    commands: ['dismissMention'],
    /** Brings a comment's mentions up to date after it is written, edited or deleted. */
    async recordComment(entry) {
      if (entry.data.deleted) {
        state.mentions = state.mentions.filter((value) => value.entryId !== entry.id || value.doneAt);
        return;
      }
      const projectId = ticket(entry.ticketId)?.projectId;
      const author = entry.actor.kind === 'user' ? entry.actor.id : undefined;
      for (const userId of mentionedUserIds(entry.data.body)) {
        if (userId === author || state.mentions.some((value) => value.entryId === entry.id && value.userId === userId))
          continue;
        if (!projectId || !(await isProjectMember(projectId, userId))) continue;
        state.mentions.push({
          id: randomUUID(),
          userId,
          ticketId: entry.ticketId,
          entryId: entry.id,
          by: entry.actor,
          at: entry.data.editedAt ?? entry.at,
          excerpt: excerpt(entry.data.body),
        });
      }
      // An edit refreshes the text people see for mentions still waiting on them.
      for (const value of state.mentions)
        if (value.entryId === entry.id && !value.doneAt) value.excerpt = excerpt(entry.data.body);
    },
    async command(c, { principal } = {}) {
      const mention = state.mentions.find((value) => value.id === c.id);
      if (!mention || principal?.kind !== 'user' || mention.userId !== principal.userId)
        throw new Error('Mention not found.');
      mention.doneAt ??= now();
      return mention;
    },
    /** Mentions still waiting on one person. */
    open(userId) {
      return state.mentions.filter((value) => value.userId === userId && !value.doneAt);
    },
  };
}
