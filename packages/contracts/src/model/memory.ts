/** Where a memory document lives: a person's own, a workspace's, a project's or a workflow's. */
export type MemoryScope = { kind: 'user' | 'organization' | 'project' | 'workflow'; id: string };
/** Who changed a memory, and from what. */
export type MemoryAuthor = {
  kind: 'agent' | 'person';
  label: string;
  sessionId?: string;
  userId?: string;
};
export type MemorySource = {
  kind: 'chat' | 'run' | 'manual' | 'restore' | 'import';
  sessionId?: string;
  ticketId?: number;
  label?: string;
  revision?: number;
};
/** One short document agents read and write. See docs/agent-memory-spec.md. */
export type MemoryDocument = {
  id: string;
  scope: MemoryScope;
  scopeLabel: string;
  title: string;
  useWhen: string;
  body: string;
  revision: number;
  createdAt: string;
  updatedAt: string;
  /** Newest first, without their text. */
  versions: {
    revision: number;
    title: string;
    useWhen: string;
    at: string;
    by: MemoryAuthor;
    source?: MemorySource;
  }[];
};
/** An agent's change waiting for a person to keep or dismiss. */
export type MemorySuggestion = {
  id: string;
  op: 'create' | 'edit' | 'delete';
  scope: MemoryScope;
  scopeLabel: string;
  documentId?: string;
  baseRevision?: number;
  proposed?: { title: string; useWhen: string; body: string };
  by: MemoryAuthor;
  source?: MemorySource;
  at: string;
};
/** What agents may do in a scope. Absent means update. */
export type MemoryPolicy = {
  id: string;
  scope: MemoryScope;
  agents: 'update' | 'suggest' | 'read';
};
