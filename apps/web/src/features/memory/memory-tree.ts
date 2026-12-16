import type { MemoryDocument, MemoryScope, RuntimeState } from '../../shared/api/runtime';

export type MemoryGroup = { heading: string; scopes: { scope: MemoryScope; label: string }[] };

export const scopeKey = (scope: MemoryScope) => `${scope.kind}:${scope.id}`;

/**
 * Settings › Memory's tree: you, the workspace, each project and each workflow a person can
 * open, each with its documents. Scopes without documents still show, so one can be started.
 */
export function memoryGroups(state: RuntimeState): MemoryGroup[] {
  const organizationId = state.activeContext?.organizationId;
  const organization = state.organizations?.find((value) => value.id === organizationId);
  const workflows = new Map<string, string>();
  for (const value of state.workflows ?? []) workflows.set(value.id, value.name);
  return [
    {
      heading: 'You',
      scopes: [{ scope: { kind: 'user', id: state.currentUser?.id ?? 'local' }, label: 'You' }],
    },
    ...(organizationId
      ? [
          {
            heading: 'Workspace',
            scopes: [
              {
                scope: { kind: 'organization' as const, id: organizationId },
                label: organization?.displayName ?? 'Workspace',
              },
            ],
          },
        ]
      : []),
    {
      heading: 'Projects',
      scopes: state.projects.map((project) => ({
        scope: { kind: 'project' as const, id: project.id },
        label: project.name,
      })),
    },
    {
      heading: 'Workflows',
      scopes: [...workflows].map(([id, name]) => ({
        scope: { kind: 'workflow' as const, id },
        label: name,
      })),
    },
  ];
}

export const documentsIn = (documents: MemoryDocument[], scope: MemoryScope) =>
  documents
    .filter((value) => scopeKey(value.scope) === scopeKey(scope))
    .sort((a, b) => a.title.localeCompare(b.title));

/** Who made a change: agents are named by what they do, not by their chat's title. */
export const authorLine = (by: MemoryDocument['versions'][number]['by']) =>
  by.kind === 'agent' ? 'An agent' : by.label;

/** "in the chat “Fix login”" or "in a run of CVY-9". */
export const sourceLine = (source: NonNullable<MemoryDocument['versions'][number]['source']>) =>
  source.kind === 'chat'
    ? `in the chat “${source.label}”`
    : source.kind === 'run'
      ? `in a run${source.label ? ` of ${source.label}` : ''}`
      : source.label
        ? `from ${source.label}`
        : '';

/** "from Answer on CVY-9 · 14 Dec" for a version's line in the history. */
export function versionLine(version: MemoryDocument['versions'][number]) {
  const when = new Date(version.at).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
  });
  const from =
    version.source?.kind === 'restore'
      ? `restored version ${version.source.revision}`
      : version.source?.kind === 'import'
        ? 'imported'
        : version.source?.label
          ? sourceLine(version.source)
          : '';
  return [from, when].filter(Boolean).join(' · ');
}
