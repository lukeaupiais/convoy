import { Check, CheckCircle2, Circle, Play, X, XCircle } from 'lucide-react';
import { useState } from 'react';
import type { ProofAsk, ProofEvidence } from '../../shared/api/runtime';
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

function Evidence({ sessionId, ask }: { sessionId: string; ask: ProofAsk }) {
  const screens = ask.evidence.filter(
    (item): item is Extract<ProofEvidence, { kind: 'screen' }> => item.kind === 'screen',
  );
  return (
    <>
      {screens.length > 0 && <Screens sessionId={sessionId} screens={screens} />}
      {ask.evidence.map((item, index) =>
        item.kind === 'table' ? (
          <div
            key={index}
            className="proof-table"
            role="table"
            aria-label={`Rows read from ${item.command}`}
          >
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
        ) : item.kind === 'command' ? (
          <pre key={index} className="proof-terminal">
            <span className="proof-terminal-dim">$ {item.command}</span>
            {'\n'}
            {item.output.trim() || '(no output)'}
            {'\n'}
            <span className={item.code === 0 ? 'proof-terminal-ok' : 'proof-terminal-bad'}>
              {item.code === 0 ? 'Exited 0' : `Exited ${item.code}`}
            </span>
          </pre>
        ) : null,
      )}
    </>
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
  agentWrote,
  reviewDigest,
  busy,
  confirm,
  askForTest,
}: {
  sessionId: string;
  asks: ProofAsk[];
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
            {proof && <Evidence sessionId={sessionId} ask={ask} />}
            {proof && ask.note && <p className="proof-note">{ask.note}</p>}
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
