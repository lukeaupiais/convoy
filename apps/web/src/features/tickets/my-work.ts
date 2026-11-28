import type { Project, Ticket } from '../../shared/api/runtime';

const finished = /^(done|complete|completed|closed|shipped)$/i;

export type MyWorkRow = { ticket: Ticket; role: 'Assigned' | 'Review' };

/** Open tickets assigned to a person or waiting for their review, grouped by project. */
export function myWork(
  tickets: Ticket[],
  projects: Pick<Project, 'id' | 'name'>[],
  userId?: string,
) {
  if (!userId) return [];
  return projects
    .map((project) => ({
      project,
      rows: tickets
        .filter((ticket) => ticket.projectId === project.id && !finished.test(ticket.status.trim()))
        .flatMap((ticket): MyWorkRow[] =>
          ticket.assignee?.kind === 'user' && ticket.assignee.id === userId
            ? [{ ticket, role: 'Assigned' }]
            : ticket.reviewerId === userId
              ? [{ ticket, role: 'Review' }]
              : [],
        ),
    }))
    .filter((group) => group.rows.length);
}
