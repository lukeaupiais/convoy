import { ArrowLeft, Copy } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  command,
  type ProductionDeploy,
  type PullRequestLink,
  type Ticket,
} from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';
import { countLabel } from '../../shared/lib/number';
import { formatDateTime } from '../../shared/lib/time';
import { useTransient } from '../../shared/ui/useTransient';
import { changelog, releasesFrom, type Release } from './releases';

const stateNames: Record<ProductionDeploy['state'], string> = {
  ready: 'Ready',
  building: 'Building',
  failed: 'Failed',
  inactive: 'Inactive',
};

function Route({ release }: { release: Release }) {
  return (
    <ol className="release-route" aria-label="Environments">
      {release.route.map((deploy) => (
        <li key={deploy.id} className={`is-${deploy.state}`}>
          <i aria-hidden="true" />
          <strong>{deploy.environment}</strong>
          <span>
            {stateNames[deploy.state]} · {formatDateTime(deploy.createdAt)}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** A release's manifest: where it went, the tickets and pull requests aboard, and who wrote them. */
function Manifest({
  release,
  back,
  openTicket,
}: {
  release: Release;
  back: () => void;
  openTicket: (id: number) => void;
}) {
  const [copied, setCopied] = useTransient<string>();
  const pulls = release.cargo.reduce((sum, item) => sum + item.pulls.length, 0);
  return (
    <article className="release-manifest">
      <button type="button" className="ticket-text-action" onClick={back}>
        <ArrowLeft size={14} aria-hidden="true" />
        Releases
      </button>
      <header>
        <p className="release-kicker">Manifest</p>
        <h2>
          Release {release.name}
          {release.shipped && <span className="release-shipped">Shipped</span>}
        </h2>
        <p>
          {release.message && <>{release.message}. </>}
          Left {formatDateTime(release.departedAt)} with{' '}
          {countLabel(release.cargo.length, 'ticket')}, {countLabel(pulls, 'pull request')}
          {release.crew.length > 0 && (
            <> and {countLabel(release.crew.length, 'person', 'people')}</>
          )}{' '}
          aboard.
        </p>
        <button
          type="button"
          className="secondary"
          onClick={() =>
            void navigator.clipboard
              .writeText(changelog(release))
              .then(() => setCopied('Copied'))
              .catch(() => setCopied('Clipboard unavailable'))
          }
        >
          <Copy size={14} aria-hidden="true" />
          {copied ?? 'Copy as changelog'}
        </button>
      </header>
      <Route release={release} />
      <h3>
        Cargo <span>{release.cargo.length}</span>
      </h3>
      {release.cargo.length ? (
        <ul className="release-cargo">
          {release.cargo.map(({ ticket, pulls }) => (
            <li key={ticket.id}>
              <button type="button" onClick={() => openTicket(ticket.id)}>
                <code>CVY-{ticket.id}</code>
                <span>{ticket.title}</span>
              </button>
              {pulls.map((pull) => (
                <a key={pull.id} href={pull.url} target="_blank" rel="noreferrer">
                  #{pull.number} · {pull.author.login}
                </a>
              ))}
            </li>
          ))}
        </ul>
      ) : (
        <p className="field-hint">No linked tickets merged since the release before this one.</p>
      )}
      {release.crew.length > 0 && (
        <p className="release-crew">
          <strong>Crew</strong> {release.crew.join(', ')}
        </p>
      )}
    </article>
  );
}

/** Releases newest first: each commit the deploy source saw, the environments it reached, and what it carried. Convoy never deploys. */
export function Releases({
  projectId,
  sha,
  open,
  openTicket,
  pullRequests,
  tickets,
}: {
  projectId: string;
  sha: string;
  open: (sha: string) => void;
  openTicket: (id: number) => void;
  pullRequests?: PullRequestLink[];
  tickets: Ticket[];
}) {
  const [deploys, setDeploys] = useState<ProductionDeploy[]>();
  const [failure, setFailure] = useState('');
  useEffect(() => {
    let current = true;
    command('productionDeploys', { projectId })
      .then((value) => current && setDeploys(value.result.deploys))
      .catch((e) => current && setFailure(errorMessage(e)));
    return () => {
      current = false;
    };
  }, [projectId]);
  if (failure) return <p role="alert">{failure}</p>;
  if (!deploys) return <p role="status">Loading releases…</p>;
  const releases = releasesFrom(
    deploys,
    pullRequests,
    tickets.filter((t) => t.projectId === projectId),
  );
  const chosen = sha && releases.find((release) => release.sha === sha);
  if (chosen) return <Manifest release={chosen} back={() => open('')} openTicket={openTicket} />;
  if (!releases.length) return <p className="field-hint">No deploys yet.</p>;
  return (
    <table className="production-table production-releases">
      <thead>
        <tr>
          <th>Release</th>
          <th>Environments</th>
          <th>Cargo</th>
          <th>Left</th>
        </tr>
      </thead>
      <tbody>
        {releases.map((release) => (
          <tr key={release.sha} onClick={() => open(release.sha)}>
            <td>
              <button type="button" className="production-key-button">
                {release.name}
              </button>
              <span className="production-commit">{release.message}</span>
            </td>
            <td>
              {release.route.map((deploy) => (
                <span key={deploy.id} className={`production-state is-${deploy.state}`}>
                  {deploy.environment}
                  {deploy.current && ' · current'}
                </span>
              ))}
            </td>
            <td>{countLabel(release.cargo.length, 'ticket')}</td>
            <td>{formatDateTime(release.departedAt)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
