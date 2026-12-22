import React, { useMemo } from 'react';
import type { ComponentNode } from '../../types';
import { arrowLine, arrowsFor } from '../../lib/arrows.js';
import { recordingsOf } from '../../server/recording.js';
import type { FlowGraph } from '../../services/stageService';

/**
 * The arrows between cards, and the name of each recorded flow over its first
 * screen. Drawn under the cards, in the canvas's own coordinates.
 */
export const FlowArrows: React.FC<{ nodes: ComponentNode[]; graph: FlowGraph | null; selectedId: string | null; zoom: number }> = ({ nodes, graph, selectedId, zoom }) => {
  const arrows = useMemo(() => arrowsFor(nodes, { graph, selectedId }), [nodes, graph, selectedId]);
  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const recordings = useMemo(() => recordingsOf(nodes), [nodes]);
  if (!arrows.length && !recordings.length) return null;
  const stroke = 2 / zoom;
  const head = 11 / zoom;
  const both = new Set(arrows.map((a) => a.key));
  const lines = arrows.map((arrow) => {
    const there = both.has(`${arrow.to}>${arrow.from}`);
    return { arrow, line: arrowLine(byId.get(arrow.from)!, byId.get(arrow.to)!, { shift: there ? (arrow.from < arrow.to ? -14 : 14) / zoom : 0 }) };
  });
  return (
    <div aria-hidden="true" className="pointer-events-none absolute left-0 top-0" data-flow-arrows>
      <svg className="absolute left-0 top-0 overflow-visible text-app-primary" width="1" height="1" fill="none">
        {lines.map(({ arrow, line }) => {
          const { to, dir } = line;
          const wing = { x: -dir.x * head, y: -dir.y * head };
          const side = { x: -dir.y * head * 0.55, y: dir.x * head * 0.55 };
          return (
            <g key={arrow.key} data-arrow={arrow.kind} stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round">
              <path d={line.path} strokeDasharray={arrow.kind === 'in' ? `${stroke} ${stroke * 3}` : undefined} />
              <path d={`M${to.x + wing.x + side.x} ${to.y + wing.y + side.y} L${to.x} ${to.y} L${to.x + wing.x - side.x} ${to.y + wing.y - side.y}`} />
            </g>
          );
        })}
      </svg>
      {lines.map(({ arrow, line }) => {
        if (!arrow.label || (line.length < 40 && !line.across)) return null;
        const from = byId.get(arrow.from)!;
        const to = byId.get(arrow.to)!;
        // Between two cards side by side there is only the gap to write in; when that is too small on screen, the words stand over it.
        const inGap = !line.across || line.length * zoom >= 90;
        const step = Math.abs(to.x + to.width / 2 - from.x - from.width / 2);
        if (!inGap && step * zoom < 60) return null;
        return (
          <span
            key={arrow.key}
            className={`absolute rounded-md bg-app-bg px-[0.4em] py-[0.1em] text-center font-semibold leading-tight text-app-primary ${inGap ? 'line-clamp-3' : 'truncate'}`}
            style={{
              left: line.middle.x,
              top: inGap ? line.middle.y : Math.min(from.y, to.y),
              width: 'max-content',
              maxWidth: !line.across ? 220 / zoom : inGap ? line.length - 2.6 * head : step - 8 / zoom,
              fontSize: 13 / zoom,
              // Left of the selected card, above the arrow, is where its size panel stands.
              transform: !line.across ? 'translate(-50%, -50%)' : inGap && arrow.to === selectedId ? `translate(-50%, ${8 / zoom}px)` : `translate(-50%, calc(-100% - ${(inGap ? 6 : 5) / zoom}px))`,
            }}
          >
            {arrow.label}
          </span>
        );
      })}
      {recordings.map(({ flow, name, frames }) => (
        <span key={flow} className="absolute whitespace-nowrap font-bold text-app-primary" style={{ left: frames[0].x, top: frames[0].y, fontSize: Math.min(160, 20 / zoom), transform: `translateY(calc(-100% - ${30 / zoom}px))` }}>
          {name}
        </span>
      ))}
    </div>
  );
};
