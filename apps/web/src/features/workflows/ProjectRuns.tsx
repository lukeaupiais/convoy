import type { RuntimeState } from '../../shared/api/runtime';
import { projectRuns, type ProjectRunRow, type ProjectRunTarget } from './project-runs';
import { formatDateTime } from '../../shared/lib/time';
import './project-runs.css';
import { RunWord } from '../../shared/ui/RunWord';

/** The project's Runs tab: the runs that need you at the top, then every other run. */
export function ProjectRuns({
  state,
  projectId,
  onOpen,
}: {
  state: RuntimeState;
  projectId: string;
  onOpen: (target: ProjectRunTarget) => void;
}) {
  const rows = projectRuns(state, projectId);
  const needsYou = rows.filter((row) => row.needsYou);
  const others = rows.filter((row) => !row.needsYou);
  const group = (title: string, shown: ProjectRunRow[]) => (
    <section aria-label={title}>
      <h2>
        {title} <span>{shown.length}</span>
      </h2>
      <ul>
        {shown.map((row) => (
          <li key={row.run.id} className={row.needsYou ? 'is-needs-you' : undefined}>
            <button type="button" onClick={() => onOpen(row.target)}>
              <strong>{row.name}</strong>
              <span className="project-run-ticket">
                {row.ticket ? `CVY-${row.ticket.id} ${row.ticket.title}` : 'No ticket'}
              </span>
              <RunWord word={row.status} className="project-run-status" />
              <time dateTime={row.at}>{formatDateTime(row.at)}</time>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
  return (
    <section className="project-runs" aria-label="Runs">
      {!rows.length ? (
        <p className="field-hint">
          No runs in this project yet. Open a ticket and choose Start workflow to run one.
        </p>
      ) : (
        <>
          {needsYou.length > 0 && group('Needs you', needsYou)}
          {others.length > 0 && group(needsYou.length ? 'Other runs' : 'Runs', others)}
        </>
      )}
    </section>
  );
}
