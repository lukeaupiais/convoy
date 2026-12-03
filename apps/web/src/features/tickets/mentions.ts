/**
 * Comments store a mention as `@[Name](user:id)`; the comment box shows it as `@Name`.
 * The daemon reads the same markup to put the mention in that person's Inbox.
 */
export type Mentioned = { name: string; userId: string };
export type MentionCandidate = Mentioned & { role: 'Assignee' | 'Reviewer' | 'Member' };

const stored = /@\[([^\]\n]{1,100})\]\(user:([\w.@-]{1,200})\)/g;
const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The `@word` being typed just before the caret, if any. */
export function mentionQuery(text: string, caret: number) {
  const match = /(^|\s)@([\p{L}\p{N}._-]{0,30})$/u.exec(text.slice(0, caret));
  return match ? { start: caret - match[2].length - 1, query: match[2] } : null;
}

/** People to suggest for a query: the ticket's assignee and reviewer first, never yourself. */
export function mentionCandidates(
  members: { userId: string; displayName: string }[],
  { assigneeId, reviewerId, currentUserId }: Record<string, string | undefined>,
  query: string,
): MentionCandidate[] {
  const wanted = query.toLowerCase();
  const role = (userId: string): MentionCandidate['role'] =>
    userId === assigneeId ? 'Assignee' : userId === reviewerId ? 'Reviewer' : 'Member';
  const order = { Assignee: 0, Reviewer: 1, Member: 2 };
  return members
    .filter(
      (member) =>
        member.userId !== currentUserId &&
        member.displayName
          .toLowerCase()
          .split(/\s+/)
          .some((word) => word.startsWith(wanted)),
    )
    .map((member) => ({
      name: member.displayName,
      userId: member.userId,
      role: role(member.userId),
    }))
    .sort((a, b) => order[a.role] - order[b.role] || a.name.localeCompare(b.name))
    .slice(0, 6);
}

/** Replace the typed `@query` with the chosen name, leaving the caret after it. */
export function insertMention(text: string, start: number, caret: number, name: string) {
  const before = `${text.slice(0, start)}@${name} `;
  const after = text.slice(caret).replace(/^ /, '');
  return { text: before + after, caret: before.length };
}

/** A stored comment as the comment box shows it, with the people it mentions. */
export function editableComment(body: string) {
  const picked: Mentioned[] = [];
  const text = body.replace(stored, (_, name: string, userId: string) => {
    picked.push({ name, userId });
    return `@${name}`;
  });
  return { text, picked };
}

/** The comment box's text as stored: each `@Name` still present becomes a mention. */
export function storedComment(text: string, picked: Mentioned[]) {
  const names = [...new Map(picked.map((value) => [value.name, value])).values()].sort(
    (a, b) => b.name.length - a.name.length,
  );
  if (!names.length) return text;
  const pattern = new RegExp(
    `@(${names.map((value) => escape(value.name)).join('|')})(?![\\p{L}\\p{N}_])`,
    'gu',
  );
  return text.replace(pattern, (_, name: string) => {
    const person = names.find((value) => value.name === name)!;
    return `@[${person.name}](user:${person.userId})`;
  });
}
