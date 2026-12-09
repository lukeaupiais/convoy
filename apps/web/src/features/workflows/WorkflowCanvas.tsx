import { useEffect, useRef } from 'react';
import {
  Bot,
  GitBranch,
  Hourglass,
  Link2,
  ListChecks,
  Maximize2,
  Minus,
  Plus,
  Repeat,
  Sparkles,
  SquareCheck,
  UserCheck,
  Workflow,
  Zap,
} from 'lucide-react';
import { newId } from '../../shared/lib/browser';
import { humanize } from '../../shared/lib/humanize';
import {
  kindLabels,
  outcomesFor,
  stepWho,
  type GraphWorkflow,
  type NodeKind,
} from './workflow-codec';

export const kindIcon: Record<NodeKind, typeof Zap> = {
  agent: Bot,
  check: SquareCheck,
  approval: UserCheck,
  action: Sparkles,
  branch: GitBranch,
  wait: Hourglass,
  child: Workflow,
  parallel: ListChecks,
  map: Repeat,
};

/** A step is a square tile with its name and who does it underneath, like an n8n node. */
const NODE_WIDTH = 150;
const NODE_HEIGHT = 108;
const TILE = 64;
const TILE_LEFT = (NODE_WIDTH - TILE) / 2;
const LOOP_RISE = 70;

export function WorkflowCanvas({
  graph,
  selectedId,
  selectedEdgeId,
  connecting,
  zoom,
  pan,
  onZoom,
  onPan,
  onNode,
  onEdge,
  onBeginConnection,
  readOnly = false,
  currentId,
  visited = new Set<string>(),
  visitedEdges = new Set<string>(),
  onMoveNode = () => undefined,
  onAddAfter,
  members = [],
  fitRequest = 0,
}: {
  graph: GraphWorkflow;
  selectedId: string | null;
  selectedEdgeId: string | null;
  connecting: { from: string; outcome: string } | null;
  zoom: number;
  pan: { x: number; y: number };
  onZoom: (value: number) => void;
  onPan: (value: { x: number; y: number }) => void;
  onNode: (id: string) => void;
  onEdge: (id: string) => void;
  onBeginConnection: (id: string, outcome?: string) => void;
  readOnly?: boolean;
  currentId?: string;
  visited?: Set<string>;
  visitedEdges?: Set<string>;
  onMoveNode?: (id: string, x: number, y: number) => void;
  /** Opens the step picker to add a step after this one (or a first step when null). */
  onAddAfter?: (id: string | null) => void;
  members?: readonly { userId: string; displayName: string }[];
  fitRequest?: number;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const gesture = useRef<{
    id?: string;
    x: number;
    y: number;
    startX: number;
    startY: number;
  } | null>(null);
  const moved = useRef(false);
  const markerId = useRef(newId()).current;
  const nodeMap = new Map(graph.nodes.map((node) => [node.id, node]));
  const width = Math.max(1100, ...graph.nodes.map((node) => node.x + NODE_WIDTH + 80));
  const height = Math.max(600, ...graph.nodes.map((node) => node.y + NODE_HEIGHT + 80));
  const terminal = new Set(
    graph.nodes
      .filter((node) => !graph.edges.some((edge) => edge.from === node.id))
      .map((node) => node.id),
  );
  const graphRef = useRef(graph);
  graphRef.current = graph;
  function fit() {
    const view = viewport.current;
    const current = graphRef.current;
    if (!view || !current.nodes.length || !view.clientWidth) return;
    const left = Math.min(...current.nodes.map((node) => node.x));
    const top = Math.min(...current.nodes.map((node) => node.y)) - LOOP_RISE;
    const right = Math.max(...current.nodes.map((node) => node.x + NODE_WIDTH + 40));
    const bottom = Math.max(...current.nodes.map((node) => node.y + NODE_HEIGHT));
    const scale = Math.max(
      0.05,
      Math.min(
        1,
        (view.clientWidth - 48) / (right - left),
        (view.clientHeight - 88) / (bottom - top),
      ),
    );
    onZoom(scale);
    onPan({
      x: (view.clientWidth - (right - left) * scale) / 2 - left * scale,
      y: Math.max(24, (view.clientHeight - (bottom - top) * scale) / 2) - top * scale,
    });
  }
  // Open fitted to the view.
  useEffect(() => {
    const view = viewport.current;
    if (!view) return;
    fit();
    // Refit when the view first gets a size or its width changes a lot, as when the step panel opens.
    let width = view.clientWidth;
    const observer = new ResizeObserver(() => {
      if (Math.abs(view.clientWidth - width) > 150 || (!width && view.clientWidth)) {
        width = view.clientWidth;
        fit();
      }
    });
    observer.observe(view);
    return () => observer.disconnect();
  }, [graph.id]);
  useEffect(() => {
    if (fitRequest > 0) fit();
  }, [fitRequest]);
  function finishGesture() {
    gesture.current = null;
  }
  return (
    <div
      ref={viewport}
      className={readOnly ? 'workflow-canvas-viewport read-only' : 'workflow-canvas-viewport'}
      onPointerDown={(event) => {
        if (
          (event.target as Element).closest(
            '.graph-node, .workflow-edge-group, .canvas-controls, .graph-add-after, .canvas-empty',
          )
        )
          return;
        event.currentTarget.setPointerCapture(event.pointerId);
        moved.current = false;
        gesture.current = { x: pan.x, y: pan.y, startX: event.clientX, startY: event.clientY };
      }}
      onPointerMove={(event) => {
        const drag = gesture.current;
        if (!drag) return;
        const dx = event.clientX - drag.startX;
        const dy = event.clientY - drag.startY;
        if (Math.abs(dx) + Math.abs(dy) > 4) moved.current = true;
        if (!moved.current) return;
        if (drag.id) onMoveNode(drag.id, drag.x + dx / zoom, drag.y + dy / zoom);
        else onPan({ x: drag.x + dx, y: drag.y + dy });
      }}
      onPointerUp={finishGesture}
      onPointerCancel={finishGesture}
    >
      <div className="canvas-controls">
        <button aria-label="Zoom out" onClick={() => onZoom(Math.max(0.05, zoom - 0.1))}>
          <Minus size={15} />
        </button>
        <button aria-label="Zoom in" onClick={() => onZoom(Math.min(1.75, zoom + 0.1))}>
          <Plus size={15} />
        </button>
        <button aria-label="Fit to view" onClick={fit}>
          <Maximize2 size={14} />
        </button>
      </div>
      <div
        className="workflow-canvas-stage"
        style={{ width, height, transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}
      >
        <svg
          className="workflow-edges"
          width={width}
          height={height}
          aria-label="Workflow connections"
        >
          <defs>
            <marker
              id={markerId}
              markerWidth="8"
              markerHeight="8"
              refX="7"
              refY="3.5"
              orient="auto"
            >
              <path className="workflow-edge-arrow" d="M0,0 L8,3.5 L0,7 z" />
            </marker>
          </defs>
          {graph.edges.map((edge) => {
            const from = nodeMap.get(edge.from);
            const to = nodeMap.get(edge.to);
            if (!from || !to) return null;
            const siblings = graph.edges.filter(
              (item) => item.from === edge.from && item.to === edge.to,
            );
            const offset =
              (siblings.findIndex((item) => item.id === edge.id) - (siblings.length - 1) / 2) * 40;
            const traversed = visitedEdges.has(`${edge.from}:${edge.outcome}:${edge.to}`);
            // Forward routes run tile to tile; a route back (like Changes requested) arcs over.
            const back = to.x <= from.x + 10;
            const x1 = back ? from.x + NODE_WIDTH / 2 : from.x + TILE_LEFT + TILE;
            const y1 = back ? from.y : from.y + TILE / 2;
            const x2 = back ? to.x + NODE_WIDTH / 2 : to.x + TILE_LEFT;
            const y2 = back ? to.y - 2 : to.y + TILE / 2;
            const rise = Math.min(y1, y2) - LOOP_RISE + offset;
            const bend = Math.max(30, Math.abs(x2 - x1) / 2);
            const path = back
              ? `M ${x1} ${y1} C ${x1} ${rise}, ${x2} ${rise}, ${x2} ${y2}`
              : `M ${x1} ${y1} C ${x1 + bend} ${y1 + offset}, ${x2 - bend} ${y2 + offset}, ${x2} ${y2}`;
            const labelY = back ? rise + 12 : (y1 + y2) / 2 + offset * 0.75 - 8;
            return (
              <g
                key={edge.id}
                role={readOnly ? undefined : 'button'}
                tabIndex={readOnly ? undefined : 0}
                aria-label={`Route ${edge.outcome} from ${from.name} to ${to.name}`}
                aria-pressed={readOnly ? undefined : selectedEdgeId === edge.id}
                className={`workflow-edge-group ${selectedEdgeId === edge.id ? 'selected' : ''} ${traversed ? 'traversed' : ''}`}
                onClick={(event) => {
                  event.stopPropagation();
                  if (!readOnly) onEdge(edge.id);
                }}
                onKeyDown={(event) => {
                  if (!readOnly && (event.key === 'Enter' || event.key === ' ')) {
                    event.preventDefault();
                    onEdge(edge.id);
                  }
                }}
              >
                <path className="workflow-edge-hit" d={path} />
                <path className="workflow-edge" d={path} markerEnd={`url(#${markerId})`} />
                {(edge.outcome !== 'success' || selectedEdgeId === edge.id) && (
                  <text x={(x1 + x2) / 2} y={labelY} className="workflow-edge-label">
                    {humanize(edge.outcome)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
        {graph.nodes.map((node) => {
          const Icon = kindIcon[node.type];
          return (
            <div
              key={node.id}
              data-node-id={node.id}
              className={`graph-node node-${node.type} ${selectedId === node.id ? 'selected' : ''} ${connecting?.from === node.id ? 'connecting' : ''} ${currentId === node.id ? 'live-current' : ''} ${visited.has(node.id) ? 'live-visited' : ''}`}
              style={{ left: node.x, top: node.y }}
              role="button"
              aria-label={`${kindLabels[node.type]}: ${node.name}`}
              aria-pressed={selectedId === node.id}
              tabIndex={0}
              onClick={() => {
                if (moved.current) {
                  moved.current = false;
                  return;
                }
                onNode(node.id);
              }}
              onPointerDown={(event) => {
                moved.current = false;
                if (readOnly || connecting || (event.target as Element).closest('button')) return;
                event.stopPropagation();
                event.currentTarget.setPointerCapture(event.pointerId);
                gesture.current = {
                  id: node.id,
                  x: node.x,
                  y: node.y,
                  startX: event.clientX,
                  startY: event.clientY,
                };
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  onNode(node.id);
                }
              }}
            >
              <span className="graph-node-tile">
                <Icon size={26} strokeWidth={1.6} aria-hidden="true" />
                {graph.entryNode === node.id && <em>Start</em>}
              </span>
              <strong>{node.name || 'Untitled step'}</strong>
              <small>{stepWho(node, members)}</small>
              {!readOnly && selectedId === node.id && (
                <div className="node-route-actions">
                  {outcomesFor(node)
                    .filter(
                      (outcome) =>
                        !graph.edges.some(
                          (edge) => edge.from === node.id && edge.outcome === outcome,
                        ),
                    )
                    .map((outcome) => (
                      <button
                        key={outcome}
                        aria-label={`Connect ${humanize(outcome)} from ${node.name}`}
                        onClick={(event) => {
                          event.stopPropagation();
                          onBeginConnection(node.id, outcome);
                        }}
                      >
                        <Link2 size={12} />
                        {humanize(outcome)}
                      </button>
                    ))}
                </div>
              )}
            </div>
          );
        })}
        {!readOnly &&
          onAddAfter &&
          graph.nodes
            .filter((node) => terminal.has(node.id))
            .map((node) => (
              <button
                key={`add-${node.id}`}
                type="button"
                className="graph-add-after"
                style={{ left: node.x + TILE_LEFT + TILE + 18, top: node.y + TILE / 2 - 11 }}
                aria-label={`Add a step after ${node.name || 'this step'}`}
                onClick={() => onAddAfter(node.id)}
              >
                <Plus size={13} aria-hidden="true" />
              </button>
            ))}
        {!graph.nodes.length && (
          <div className="canvas-empty">
            <GitBranch size={28} />
            {readOnly || !onAddAfter ? (
              <strong>Add a step to begin</strong>
            ) : (
              <button type="button" className="secondary" onClick={() => onAddAfter(null)}>
                <Plus size={14} aria-hidden="true" />
                Add a step
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
