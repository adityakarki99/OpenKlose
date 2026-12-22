import React from 'react';
import type { Comment, PinPosition } from '../../types';
import { commentStatus } from '../../lib/feedback.js';

export const PIN = 26;
const SHAPE = { width: PIN, height: PIN, borderRadius: `${PIN / 2}px ${PIN / 2}px ${PIN / 2}px 3px` };

/** Red while it is the one being looked at; filled until the agent has been given it, then outlined. */
const pinColor = (comment: Comment, active: boolean) =>
  active
    ? 'border-app-point bg-app-point text-white'
    : commentStatus(comment) === 'new'
      ? 'border-app-primary bg-app-primary text-app-surface-elevated'
      : 'border-app-border-strong bg-app-surface-elevated text-app-primary';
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

const Pin: React.FC<{ comment: Comment; number: number; active: boolean; onClick: () => void; className?: string }> = ({ comment, number, active, onClick, className = '' }) => (
  <button
    type="button"
    onPointerDown={(e) => e.stopPropagation()}
    onClick={(e) => {
      e.stopPropagation();
      onClick();
    }}
    aria-label={`Comment ${number}${comment.element ? '' : ' on the whole sketch'}: ${comment.text}`}
    aria-pressed={active}
    className={`${PIN_CLASS} pointer-events-auto cursor-pointer transition-colors duration-150 hover:border-app-point hover:bg-app-point hover:text-white ${pinColor(comment, active)} ${className}`}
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
  /** Canvas zoom: pins keep a constant on-screen size. */
  zoom: number;
  activeCommentId: string | null;
  onPinClick: (commentId: string) => void;
}

/**
 * Numbered pins over a sketch's preview, one per comment on an element.
 * Numbers match the comment list and the text copied for the agent.
 */
export const CommentPins: React.FC<CommentPinsProps> = ({ comments, positions, areaWidth, areaHeight, zoom, activeCommentId, onPinClick }) => {
  const byId = new Map<string, PinPosition>(positions.map((p) => [p.id, p]));
  return (
    <>
      {comments.map((comment, index) => {
        const anchor = comment.element ? anchorFor(byId.get(comment.id), areaWidth, areaHeight) : null;
        return (
          anchor && (
            <div key={comment.id} className="absolute z-20 h-0 w-0" style={{ ...anchor, transform: `scale(${1 / zoom})`, transformOrigin: '0 0' }}>
              <Pin comment={comment} number={index + 1} active={comment.id === activeCommentId} onClick={() => onPinClick(comment.id)} className="absolute bottom-0 left-0" />
            </div>
          )
        );
      })}
    </>
  );
};

/** Pins with no element to sit on. They hang on the frame's top-right edge, stacked downwards. */
export const EdgePins: React.FC<{
  comments: Comment[];
  /** Which of them belong here; the rest are on their elements. */
  belongs: (comment: Comment) => boolean;
  zoom: number;
  activeCommentId: string | null;
  onPinClick: (commentId: string) => void;
}> = ({ comments, belongs, zoom, activeCommentId, onPinClick }) => {
  const pins = comments.map((comment, index) => ({ comment, number: index + 1 })).filter(({ comment }) => belongs(comment));
  if (!pins.length) return null;
  return (
    <div className="absolute left-full top-0 z-20 flex flex-col gap-1 pt-3" style={{ transform: `scale(${1 / zoom}) translateX(-50%)`, transformOrigin: '0 0' }}>
      {pins.map(({ comment, number }) => (
        <Pin key={comment.id} comment={comment} number={number} active={comment.id === activeCommentId} onClick={() => onPinClick(comment.id)} />
      ))}
    </div>
  );
};
