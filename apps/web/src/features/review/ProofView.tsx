import { Check, CheckCircle2, Circle, Play, X, XCircle } from 'lucide-react';
import { Fragment, useState } from 'react';
import type { ProofAsk, ProofEvidence, ProofRerun } from '../../shared/api/runtime';
import { countLabel } from '../../shared/lib/number';

const screenUrl = (sessionId: string, fileId: string) => `/api/context/${sessionId}/${fileId}`;

/** A row of numbered frames from Convoy's browser. Play steps through them, as a short recording. */
function Screens({
  sessionId,
  screens,
}: {
  sessionId: string;
  screens: Extract<ProofEvidence, { kind: 'screen' }>[];
}) {
  const [playing, setPlaying] = useState<number>();
  function play() {
    let frame = 0;
    setPlaying(0);
    const timer = window.setInterval(() => {
      frame += 1;
      if (frame >= screens.length) {
        window.clearInterval(timer);
        setPlaying(undefined);
      } else setPlaying(frame);
    }, 1200);
  }
  if (playing !== undefined)
    return (
      <figure className="proof-player">
        <img src={screenUrl(sessionId, screens[playing].fileId)} alt={screens[playing].caption} />
        <figcaption>
          {playing + 1}. {screens[playing].caption}
        </figcaption>
      </figure>
    );
  return (
    <div className="proof-frames">
      {screens.map((screen, index) => (
        <figure key={screen.fileId}>
          <div className="proof-shot">
            {screen.url && <span className="proof-shot-url">{screen.url}</span>}
            <img src={screenUrl(sessionId, screen.fileId)} alt={screen.caption} loading="lazy" />
            {index === 0 && screens.length > 1 && (
              <button
                type="button"
                className="proof-play"
                aria-label="Play the recording"
                onClick={play}
              >
                <Play size={14} aria-hidden="true" />
              </button>
            )}
          </div>
          <figcaption>
            {screens.length > 1 && `${index + 1}. `}
            {screen.caption}
          </figcaption>
        </figure>
      ))}
    </div>
  );
}

/** What the clean-copy rerun of one command showed, under the command's own evidence. */
function Rerun({ command, rerun }: { command: string; rerun?: ProofRerun }) {
  const result = rerun?.commands.find((value) => value.command === command);
  if (!result) return null;
  if (result.code === 0)
    return (
      <p className="proof-rerun">
        <Check size={14} className="review-passed" aria-hidden="true" />
        Passed again in a clean copy
      </p>
    );
  return (
    <details className="proof-rerun disclosure">
      <summary>
        <X size={14} className="review-failed" aria-hidden="true" />
        Failed in a clean copy · exited {result.code}
      </summary>
      <pre className="proof-terminal">{result.output.trim() || '(no output)'}</pre>
    </details>
  );
}

/** Whether the clean copy ran against the change as it is now. */
export const rerunCurrent = (rerun?: ProofRerun, reviewDigest?: string) =>
  !!rerun && (!rerun.digest || !reviewDigest || rerun.digest === reviewDigest);

/** One line on the clean copy as a whole: whether it ran, and what failed. */
export function rerunLine(rerun?: ProofRerun, reviewDigest?: string) {
  if (!rerun) return '';
  if (!rerunCurrent(rerun, reviewDigest)) return 'Clean copy ran on an earlier version';
  if (rerun.error) return `Clean copy couldn’t run: ${rerun.error}`;
  if (rerun.install && rerun.install.code !== 0) return 'Clean copy failed to install';
  const failed = rerun.commands.filter((value) => value.code !== 0).length;
  return failed ? `Clean copy: ${countLabel(failed, 'command')} failed` : 'Clean copy passed';
}

function Evidence({
  sessionId,
  ask,
  rerun,
}: {
  sessionId: string;
  ask: ProofAsk;
  rerun?: ProofRerun;
}) {
  const shown = new Set<string>();
  const rerunFor = (command: string) => {
    if (shown.has(command)) return null;
    shown.add(command);
    return <Rerun command={command} rerun={rerun} />;
  };
  const screens = ask.evidence.filter(
    (item): item is Extract<ProofEvidence, { kind: 'screen' }> => item.kind === 'screen',
  );
  return (
    <>
      {screens.length > 0 && <Screens sessionId={sessionId} screens={screens} />}
      {ask.evidence.map((item, index) =>
        item.kind === 'table' ? (
          <Fragment key={index}>
            <div className="proof-table" role="table" aria-label={`Rows read from ${item.command}`}>
              {item.rows.map((row, rowIndex) => (
                <div key={rowIndex} role="row">
                  {row.cells.map((cell, cellIndex) => (
                    <span key={cellIndex} role="cell">
                      {cellIndex > 0 && '→ '}
                      <code>{cell}</code>
                    </span>
                  ))}
                  {row.ok ? (
                    <Check size={14} className="review-passed" aria-label="As expected" />
                  ) : (
                    <X size={14} className="review-failed" aria-label="Not as expected" />
                  )}
                </div>
              ))}
              <small>
                From <code>{item.command}</code>
              </small>
            </div>
            {rerunFor(item.command)}
          </Fragment>
        ) : item.kind === 'command' ? (
          <Fragment key={index}>
            <pre className="proof-terminal">
              <span className="proof-terminal-dim">$ {item.command}</span>
              {'\n'}
              {item.output.trim() || '(no output)'}
              {'\n'}
              <span className={item.code === 0 ? 'proof-terminal-ok' : 'proof-terminal-bad'}>
                {item.code === 0 ? 'Exited 0' : `Exited ${item.code}`}
              </span>
            </pre>
            {rerunFor(item.command)}
          </Fragment>
        ) : null,
      )}
    </>
  );
}

/** Each try a second model made at breaking the ask, with what Convoy saw it do. */
function Challenges({ sessionId, ask }: { sessionId: string; ask: ProofAsk }) {
  if (!ask.challenges?.length) return null;
  return (
    <div className="proof-challenges">
      {ask.challenges.map((challenge, index) => (
        <div key={index} className={`proof-challenge ${challenge.held ? 'is-held' : 'is-broken'}`}>
          <p>
            {challenge.held ? (
              <Check size={14} className="review-passed" aria-hidden="true" />
            ) : (
              <X size={14} className="review-failed" aria-hidden="true" />
            )}
            <strong>Second model tried:</strong> {challenge.tried}
            <span className="proof-challenge-result">
              {challenge.held ? 'Held' : 'Broke'}
              {challenge.model && ` · ${challenge.model}`}
            </span>
          </p>
          <Evidence
            sessionId={sessionId}
            ask={{ text: ask.text, status: ask.status, evidence: challenge.evidence }}
          />
        </div>
      ))}
    </div>
  );
}

/** Where an ask stands now: proven evidence no longer counts once the change was edited. */
export function askState(ask: ProofAsk, reviewDigest?: string) {
  if (ask.status === 'proven' && ask.digest && reviewDigest && ask.digest !== reviewDigest)
    return 'stale';
  return ask.status;
}

/**
 * Each thing the ticket asked for, with the evidence Convoy recorded for it in the open, as
 * screenshots sit in a good pull request description.
 */
export function ProofView({
  sessionId,
  asks,
  rerun,
  agentWrote,
  reviewDigest,
  busy,
  confirm,
  askForTest,
}: {
  sessionId: string;
  asks: ProofAsk[];
  rerun?: ProofRerun;
  agentWrote: boolean;
  reviewDigest?: string;
  busy: boolean;
  confirm: (number: number) => void;
  askForTest?: (ask: ProofAsk) => void;
}) {
  const proven = asks.filter((ask) => askState(ask, reviewDigest) === 'proven').length;
  return (
    <section className="proof" aria-label="Proof">
      <p className="proof-summary">
        <strong>Proof</strong> collected by Convoy, not by the agent · {proven} of{' '}
        {countLabel(asks.length, 'ask')} proven
        {agentWrote && ' · the ticket listed no asks, so the agent wrote these'}
        {rerun && ` · ${rerunLine(rerun, reviewDigest)}`}
      </p>
      {asks.map((ask, index) => {
        const state = askState(ask, reviewDigest);
        const proof = state === 'proven';
        return (
          <article key={index} className="proof-ask">
            <h3>
              {proof ? (
                <CheckCircle2 size={16} className="review-passed" aria-label="Proven" />
              ) : state === 'failed' ? (
                <XCircle size={16} className="review-failed" aria-label="Failed" />
              ) : (
                <Circle size={16} className="proof-open" aria-label="Not proven" />
              )}
              <span>{ask.text}</span>
            </h3>
            {proof && (
              <Evidence
                sessionId={sessionId}
                ask={ask}
                rerun={rerunCurrent(rerun, reviewDigest) ? rerun : undefined}
              />
            )}
            {proof && ask.note && <p className="proof-note">{ask.note}</p>}
            {state !== 'stale' && <Challenges sessionId={sessionId} ask={ask} />}
            {!proof && (
              <div className="proof-needs">
                <p>
                  {state === 'stale'
                    ? 'The change was edited after this was proven.'
                    : (ask.note ?? 'Nothing shows this yet.')}
                  {ask.checkedBy &&
                    ` Marked as checked by a reviewer on ${new Date(ask.checkedBy.at).toLocaleDateString()}.`}
                </p>
                {!ask.checkedBy && (
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy}
                    onClick={() => confirm(index + 1)}
                  >
                    I checked it
                  </button>
                )}
                {askForTest && (
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy}
                    onClick={() => askForTest(ask)}
                  >
                    Ask for a test
                  </button>
                )}
              </div>
            )}
            {!proof && state !== 'stale' && ask.evidence.length > 0 && (
              <Evidence sessionId={sessionId} ask={ask} />
            )}
          </article>
        );
      })}
    </section>
  );
}
