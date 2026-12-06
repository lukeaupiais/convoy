import { useMemo } from 'react';
import {
  BERTHS,
  SCENE_HEIGHT,
  SCENE_WIDTH,
  harbourPixels,
  shipPixels,
  type Pixel,
} from './harbour-scene';
import type { HarbourSummary } from './harbour-summary';
import './harbour.css';

type Props = {
  projectName: string;
  summary: HarbourSummary;
  openInbox: () => void;
  openBoard: () => void;
};

const ticketList = (items: { id: number; title: string }[]) =>
  items
    .slice(0, 5)
    .map((t) => `CVY-${t.id} ${t.title}`)
    .join('\n') + (items.length > 5 ? `\n+ ${items.length - 5} more` : '');

const rects = (pixels: Pixel[]) =>
  pixels.map(([x, y, w, h, fill], i) => (
    <rect key={i} x={x} y={y} width={w} height={h} fill={fill} />
  ));

/** A small pixel harbour for the current project: ships are tickets, rough water is failing work, the lit beacon is something waiting on you, and a ship leaving port is work that just shipped. */
export function Harbour({ projectName, summary, openInbox, openBoard }: Props) {
  const rough = summary.failing.length > 0;
  const beacon = summary.needsYou.length > 0;
  const scene = useMemo(() => rects(harbourPixels({ rough, beacon })), [rough, beacon]);
  const sailing = summary.underway.slice(0, BERTHS.sailing.length);
  const rows = [
    {
      key: 'sea',
      label: rough ? 'Rough seas, checks failing' : 'Calm seas',
      count: rough ? summary.failing.length : null,
      open: openBoard,
    },
    { key: 'needs', label: 'Needs you', count: summary.needsYou.length, open: openInbox },
    { key: 'underway', label: 'Underway', count: summary.underway.length, open: openBoard },
    { key: 'port', label: 'In port', count: summary.inPort.length, open: openBoard },
    ...(summary.shipped.length
      ? [
          {
            key: 'shipped',
            label: 'Shipped lately',
            count: summary.shipped.length,
            open: openBoard,
          },
        ]
      : []),
  ];
  return (
    <section className="harbour" aria-label={`${projectName} harbour`}>
      <button className="harbour-title" onClick={openBoard}>
        <span>{projectName}</span>
        <small>live</small>
      </button>
      <svg
        className="harbour-view"
        viewBox={`0 0 ${SCENE_WIDTH} ${SCENE_HEIGHT}`}
        shapeRendering="crispEdges"
        aria-hidden="true"
      >
        {scene}
        {summary.inPort.length > 0 && (
          <g>
            <title>{`${summary.inPort.length} in port\n${ticketList(summary.inPort)}`}</title>
            {rects(shipPixels({ ...BERTHS.moored[0], kind: 'moored' }))}
          </g>
        )}
        {sailing.map((ticket, i) => (
          <g key={ticket.id}>
            <title>{`CVY-${ticket.id} ${ticket.title}\nAn agent is working on it`}</title>
            {rects(shipPixels({ ...BERTHS.sailing[i], kind: 'sailing' }))}
          </g>
        ))}
        {summary.shipped.length > 0 && (
          <g>
            <title>{`Shipped\n${ticketList(summary.shipped)}`}</title>
            {rects(shipPixels({ ...BERTHS.leaving[0], kind: 'leaving' }))}
          </g>
        )}
      </svg>
      <ul className="harbour-legend">
        {rows.map((row) => (
          <li key={row.key}>
            <button className={`harbour-row is-${row.key}`} onClick={row.open}>
              <i aria-hidden="true" />
              <span>{row.label}</span>
              {row.count !== null && <b>{row.count}</b>}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
