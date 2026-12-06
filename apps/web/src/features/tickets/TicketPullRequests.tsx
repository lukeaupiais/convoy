import { ArrowUpRight, Check, GitPullRequest, Plus, X } from 'lucide-react';
import { useState } from 'react';
import {
  command,
  type PullRequestLink,
  type RuntimeState,
  type Ticket,
} from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';
import { countLabel } from '../../shared/lib/number';
import { shippedPull } from '../../shared/lib/shipped';
import { formatDateTime } from '../../shared/lib/time';
import { NumberInput } from '../../shared/ui/NumberInput';
import { Select } from '../../shared/ui/Select';
import { fixCiStatus } from '../review';
import './ticket-pull-requests.css';

/** "2 checks passed", "1 check failed" or "1 check running", whichever matters most. */
function checksSummary(pull: PullRequestLink) {
  const count = (state: string) => pull.checks.filter((check) => check.state === state).length;
  if (count('failed'))
    return { tone: 'failed', text: `${countLabel(count('failed'), 'check')} failed` };
  if (count('pending'))
    return { tone: 'pending', text: `${countLabel(count('pending'), 'check')} running` };
  if (count('passed'))
    return { tone: 'passed', text: `${countLabel(count('passed'), 'check')} passed` };
  return undefined;
}

function PullRequestRow({
  pull,
  runtimeAvailable,
  openReview,
}: {
  pull: PullRequestLink;
  runtimeAvailable: boolean;
  openReview?: (reviewId: string) => void;
}) {
  const [error, setError] = useState('');
  const checks = checksSummary(pull);
  const fixCi = pull.state === 'open' ? fixCiStatus(pull) : undefined;
  const approvals = [
    ...new Set(
      pull.reviews.filter((review) => review.state === 'approved').map((review) => review.login),
    ),
  ];
  const when = pull.state === 'merged' ? 'merged' : pull.state === 'closed' ? 'closed' : 'updated';
  return (
    <li className={`ticket-pull is-${pull.state}`}>
      <GitPullRequest size={16} aria-hidden="true" />
      <div>
        <strong>
          #{pull.number} {pull.title}
        </strong>
        <p>
          <span>{pull.author.login}</span>
          <code>
            {pull.branch} → {pull.base}
          </code>
          {checks && <span className={`ticket-pull-${checks.tone}`}>{checks.text}</span>}
          {approvals.length > 0 && <span>approved by {approvals.join(', ')}</span>}
          {fixCi && <span className={`ticket-pull-fix is-${fixCi.tone}`}>{fixCi.title}</span>}
          <span>
            {when} {formatDateTime(pull.updatedAt)}
          </span>
        </p>
        {error && <p role="alert">{error}</p>}
      </div>
      <div className="ticket-pull-actions">
        {pull.state === 'open' ? (
          <>
            {pull.requestedReviewers.length > 0 && (
              <span className="ticket-pull-badge">Review requested</span>
            )}
            {openReview && (
              <button
                type="button"
                className={pull.requestedReviewers.length ? 'primary' : 'secondary'}
                onClick={() => openReview(`pull-${pull.id}`)}
              >
                Review changes
              </button>
            )}
          </>
        ) : (
          <span className="ticket-pull-badge">{pull.state === 'merged' ? 'Merged' : 'Closed'}</span>
        )}
        <a className="ticket-text-action" href={pull.url} target="_blank" rel="noreferrer">
          GitHub
          <ArrowUpRight size={14} aria-hidden="true" />
        </a>
        {pull.linkedBy === 'hand' && (
          <button
            type="button"
            className="ticket-icon-action"
            aria-label={`Unlink pull request #${pull.number}`}
            title="Unlink"
            disabled={!runtimeAvailable}
            onClick={() =>
              void command('unlinkPullRequest', { id: pull.id }).catch((caught) =>
                setError(errorMessage(caught)),
              )
            }
          >
            <X size={14} aria-hidden="true" />
          </button>
        )}
      </div>
    </li>
  );
}

/** GitHub pull requests linked to a ticket, by its ID or by hand. */
export function TicketPullRequests({
  state,
  ticket,
  runtimeAvailable,
  openReview,
}: {
  state: RuntimeState;
  ticket: Ticket;
  runtimeAvailable: boolean;
  openReview?: (reviewId: string) => void;
}) {
  const organizationId = state.projects.find(
    (project) => project.id === ticket.projectId,
  )?.organizationId;
  const connections = (state.githubConnections ?? []).filter(
    (connection) => connection.organizationId === organizationId && connection.enabled,
  );
  const pulls = (state.pullRequests ?? [])
    .filter((pull) => pull.ticketId === ticket.id)
    // Open ones first, then the most recently changed.
    .sort(
      (a, b) =>
        Number(b.state === 'open') - Number(a.state === 'open') ||
        b.updatedAt.localeCompare(a.updatedAt),
    );
  const shipped = shippedPull(pulls, ticket.id);
  const [linking, setLinking] = useState(false);
  const [connectionId, setConnectionId] = useState('');
  const [repository, setRepository] = useState('');
  const [number, setNumber] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!pulls.length && !connections.length) return null;
  const connection =
    connections.find((value) => value.id === connectionId) ?? connections[0] ?? undefined;
  const repositories = connection?.repositories ?? [];
  const chosenRepository = repositories.includes(repository) ? repository : repositories[0];
  async function link() {
    if (!connection || !chosenRepository || busy) return;
    setBusy(true);
    setError('');
    try {
      await command('linkPullRequest', {
        ticketId: ticket.id,
        connectionId: connection.id,
        repository: chosenRepository,
        number,
      });
      setLinking(false);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="ticket-pull-requests" aria-label="Pull requests">
      <div className="ticket-pull-heading">
        <h3>Pull requests</h3>
        {pulls.length > 0 && <span className="ticket-pull-count">{pulls.length}</span>}
        {connections.length > 0 && !linking && (
          <button
            type="button"
            className="ticket-text-action"
            disabled={!runtimeAvailable}
            onClick={() => setLinking(true)}
          >
            <Plus size={14} aria-hidden="true" />
            Link a pull request
          </button>
        )}
      </div>
      {linking && connection && (
        <form
          className="ticket-pull-link"
          onSubmit={(event) => {
            event.preventDefault();
            void link();
          }}
        >
          {connections.length > 1 && (
            <label>
              Connection
              <Select
                value={connection.id}
                onChange={(event) => setConnectionId(event.target.value)}
              >
                {connections.map((value) => (
                  <option key={value.id} value={value.id}>
                    {value.name}
                  </option>
                ))}
              </Select>
            </label>
          )}
          <label>
            Repository
            <Select
              value={chosenRepository}
              onChange={(event) => setRepository(event.target.value)}
            >
              {repositories.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </Select>
          </label>
          <label>
            Number
            <NumberInput value={number} min={1} max={10_000_000} onChange={setNumber} />
          </label>
          <button className="primary" disabled={busy || !runtimeAvailable}>
            {busy ? 'Linking…' : 'Link'}
          </button>
          <button type="button" className="secondary" onClick={() => setLinking(false)}>
            Cancel
          </button>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
      {shipped && (
        <p className="ticket-shipped" role="status">
          <Check size={15} aria-hidden="true" />
          <strong>Shipped</strong>
          <span>
            #{shipped.number} merged into {shipped.base} {formatDateTime(shipped.updatedAt)}
          </span>
        </p>
      )}
      {pulls.length ? (
        <ul>
          {pulls.map((pull) => (
            <PullRequestRow
              key={pull.id}
              pull={pull}
              runtimeAvailable={runtimeAvailable}
              openReview={openReview}
            />
          ))}
        </ul>
      ) : (
        <p className="ticket-pull-empty">
          No pull requests yet. Put CVY-{ticket.id} in a branch name or title to link one.
        </p>
      )}
    </section>
  );
}
