import React from 'react';
import type { Comment, PinPosition } from '../../types';
import { commentStatus, isAgent } from '../../lib/feedback.js';
import { PIN, edgePin, spreadPins } from '../../lib/pinLayout.js';

const SHAPE = { width: PIN, height: PIN, borderRadius: `${PIN / 2}px ${PIN / 2}px ${PIN / 2}px 3px` };

/** Red while it is the one being looked at; filled until the agent has been given it, then outlined; yellow when the agent spoke last and it is the user's turn. */
const pinColor = (comment: Comment, active: boolean) =>
  active
    ? 'border-app-point bg-app-point text-white'
    : commentStatus(comment) === 'new'
      ? 'border-app-primary bg-app-primary text-app-surface-elevated'
      : commentStatus(comment) === 'agent'
      ? 'border-app-on-action bg-app-action text-app-on-action'
      : 'border-app-primary bg-app-surface-elevated text-app-primary';
/** On the canvas a pin can sit on any design, light or dark, so a filled one gets a rim in the opposite tone. */
const pinRim = (comment: Comment, active: boolean) =>
  active || commentStatus(comment) === 'new' ? 'border-app-surface-elevated' : '';
const PIN_CLASS = 'grid flex-shrink-0 place-items-center border-[1.5px] text-[13px] font-bold tabular-nums';

/** A comment's number, drawn like its pin. */
export const PinMark: React.FC<{ comment: Comment; number: number; active: boolean }> = ({ comment, number, active }) => (
  <span className={`${PIN_CLASS} ${pinColor(comment, active)}`} style={SHAPE} aria-hidden="true">{number}</span>
);

/** Where a pin's tail goes: the top-right corner of its element. Null once that is scrolled out of the preview. */
function anchorFor(pos: PinPosition | undefined, areaWidth: number, areaHeight: number) {
  if (!pos?.found || pos.x === undefined || pos.y === undefined) return null;
  const right = pos.x + (pos.width ?? 0);
  if (pos.y > areaHeight || pos.y + (pos.height ?? 0) < 0 || right < 0 || pos.x > areaWidth) return null;
  return { left: Math.min(Math.max(right, 0), areaWidth), top: Math.max(pos.y, 0) };
}

const Pin: React.FC<{ comment: Comment; number: number; active: boolean; onClick: () => void }> = ({ comment, number, active, onClick }) => (
  <button
    type="button"
    onPointerDown={(e) => e.stopPropagation()}
    onClick={(e) => {
      e.stopPropagation();
      onClick();
    }}
    aria-label={`${isAgent(comment) ? 'Agent’s comment' : 'Comment'} ${number}${comment.element ? '' : ' on the whole sketch'}: ${comment.text}`}
    aria-pressed={active}
    className={`${PIN_CLASS} pointer-events-auto cursor-pointer transition-colors duration-150 hover:bg-app-point hover:text-white ${pinColor(comment, active)} ${pinRim(comment, active)}`}
    style={SHAPE}
  >
    {number}
  </button>
);

interface CommentPinsProps {
  comments: Comment[];
  /** Where the sandbox found each commented element, in preview pixels. */
  positions: PinPosition[];
  /** Size of the preview area the pins sit over, in canvas units. */
  areaWidth: number;
  areaHeight: number;
  /** The sketch's name bar above that area. */
  headerHeight: number;
  /** Pins on the frame's edge, in screen pixels from this area's top left: these keep clear of them. */
  taken: { x: number; y: number }[];
  /** Canvas zoom: pins keep a constant on-screen size. */
  zoom: number;
  activeCommentId: string | null;
  onPinClick: (commentId: string) => void;
}

/**
 * Numbered pins over a sketch's preview, one per comment on an element.
 * Numbers match the comment list and the text copied for the agent.
 */
export const CommentPins: React.FC<CommentPinsProps> = ({ comments, positions, areaWidth, areaHeight, headerHeight, taken, zoom, activeCommentId, onPinClick }) => {
  const byId = new Map<string, PinPosition>(positions.map((p) => [p.id, p]));
  const pins = comments.flatMap((comment, index) => {
    const anchor = comment.element ? anchorFor(byId.get(comment.id), areaWidth, areaHeight) : null;
    return anchor ? [{ comment, number: index + 1, x: anchor.left * zoom, y: anchor.top * zoom - PIN }] : [];
  });
  // Its own sketch, give or take the half that pins on the edge stick out.
  const places = spreadPins(pins, taken, { left: -PIN / 2, top: -headerHeight * zoom - PIN / 2, right: areaWidth * zoom - PIN / 2, bottom: areaHeight * zoom - PIN / 2 });
  return (
    <div className="absolute left-0 top-0 z-20 h-0 w-0" style={{ transform: `scale(${1 / zoom})`, transformOrigin: '0 0' }}>
      {pins.map(({ comment, number }, i) => (
        <div key={comment.id} className="absolute" style={{ left: places[i].x, top: places[i].y }}>
          <Pin comment={comment} number={number} active={comment.id === activeCommentId} onClick={() => onPinClick(comment.id)} />
        </div>
      ))}
    </div>
  );
};

/** Pins with no element to sit on. They hang on the frame's right edge, one under the other. */
export const EdgePins: React.FC<{
  comments: Comment[];
  /** The ones that belong here, in the order they hang; the rest are on their elements. */
  onEdge: Comment[];
  frameWidth: number;
  zoom: number;
  activeCommentId: string | null;
  onPinClick: (commentId: string) => void;
}> = ({ comments, onEdge, frameWidth, zoom, activeCommentId, onPinClick }) => (
  <div className="absolute left-0 top-0 z-20 h-0 w-0" style={{ transform: `scale(${1 / zoom})`, transformOrigin: '0 0' }}>
    {onEdge.map((comment, i) => {
      const { x, y } = edgePin(i, frameWidth * zoom);
      return (
        <div key={comment.id} className="absolute" style={{ left: x, top: y }}>
          <Pin comment={comment} number={comments.indexOf(comment) + 1} active={comment.id === activeCommentId} onClick={() => onPinClick(comment.id)} />
        </div>
      );
    })}
  </div>
);
