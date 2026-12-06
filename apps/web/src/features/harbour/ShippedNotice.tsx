import { useEffect, useRef, useState } from 'react';
import type { PullRequestLink, Ticket } from '../../shared/api/runtime';
import { shipPixels } from './harbour-scene';

type Notice = { ticketId: number; title: string; number: number; base: string };

/** Notices a pull request that merges while Convoy is open; pull requests already merged on load stay quiet. */
export function useShippedNotice(
  pullRequests: PullRequestLink[] | undefined,
  tickets: Pick<Ticket, 'id' | 'title'>[],
) {
  const seen = useRef<Map<string, PullRequestLink['state']> | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  useEffect(() => {
    if (!pullRequests) return;
    const before = seen.current;
    seen.current = new Map(pullRequests.map((pull) => [pull.id, pull.state]));
    if (!before) return;
    const merged = pullRequests.find(
      (pull) => pull.state === 'merged' && before.has(pull.id) && before.get(pull.id) !== 'merged',
    );
    const ticket = merged && tickets.find((t) => t.id === merged.ticketId);
    if (merged && ticket)
      setNotice({
        ticketId: ticket.id,
        title: ticket.title,
        number: merged.number,
        base: merged.base,
      });
  }, [pullRequests, tickets]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 8000);
    return () => clearTimeout(timer);
  }, [notice]);
  return [notice, () => setNotice(null)] as const;
}

const SKY = '#f1ebda';
const WATER = '#cfe0de';

/** "CVY-41 shipped": a quiet toast with a small ship heading out. */
export function ShippedNotice({
  notice,
  open,
  dismiss,
}: {
  notice: Notice;
  open: (ticketId: number) => void;
  dismiss: () => void;
}) {
  return (
    <div className="shipped-notice" role="status">
      <svg viewBox="0 0 44 26" shapeRendering="crispEdges" aria-hidden="true">
        <rect width="44" height="16" fill={SKY} />
        <rect y="16" width="44" height="10" fill={WATER} />
        {shipPixels({ x: 7, y: 1, kind: 'sailing' }).map(([x, y, w, h, fill], i) => (
          <rect key={i} x={x} y={y} width={w} height={h} fill={fill} />
        ))}
      </svg>
      <div>
        <strong>CVY-{notice.ticketId} shipped</strong>
        <span>
          #{notice.number} merged into {notice.base}
        </span>
      </div>
      <button
        type="button"
        className="secondary"
        onClick={() => {
          open(notice.ticketId);
          dismiss();
        }}
      >
        View
      </button>
    </div>
  );
}
