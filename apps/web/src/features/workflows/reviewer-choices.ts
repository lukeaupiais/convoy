type ProjectMember = { projectId: string; userId: string; displayName: string };

/**
 * The people a human step can be limited to: the project's members, plus anyone already
 * chosen who is no longer there, so they can be unticked.
 */
export function reviewerChoices(
  members: readonly ProjectMember[],
  projectId: string | undefined,
  selected: readonly string[],
) {
  const people = new Map(
    members
      .filter((member) => member.projectId === projectId)
      .map((member) => [member.userId, member.displayName]),
  );
  return [
    ...[...people].map(([userId, displayName]) => ({ userId, displayName })),
    ...selected
      .filter((userId) => !people.has(userId))
      .map((userId) => ({ userId, displayName: 'Unavailable person' })),
  ];
}
