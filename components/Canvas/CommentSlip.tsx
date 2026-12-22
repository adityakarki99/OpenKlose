import React, { useEffect, useRef, useState } from 'react';
import { Check, Copy, Paintbrush, Trash2, X } from 'lucide-react';
import type { Comment, CommentTriage, SelectedElementInfo } from '../../types';
import { commentStatus, describeElement, timeAgo } from '../../lib/feedback.js';

const EFFORT_TITLE: Record<CommentTriage['effort'], string> = {
  quick: 'Jev: a small, local change',
  moderate: 'Jev: a contained change that takes some care',
  rethink: 'Jev: changes the design or is ambiguous; worth a conversation first',
};

/** "New · 5m ago · quick · visual": where a comment is, and what Jev made of it. */
export const CommentMeta: React.FC<{ comment: Comment }> = ({ comment }) => {
  const isNew = commentStatus(comment) === 'new';
  const { triage } = comment;
  const sure = triage?.effortConfidence != null ? ` (${Math.round(triage.effortConfidence * 100)}% sure of the effort)` : '';
  return (
    <span className="flex flex-wrap items-center gap-x-1.5 text-xs text-app-muted">
      <span className="font-semibold text-app-primary" title={isNew ? 'Not copied for the agent yet' : 'Copied for the agent; waiting for it to resolve this'}>
        {isNew ? 'New' : 'Sent'}
      </span>
      <span>{timeAgo(comment.createdAt)}</span>
      {triage && <span title={`${EFFORT_TITLE[triage.effort] || EFFORT_TITLE.moderate}${sure}`}>{triage.effort} · {triage.kind}</span>}
    </span>
  );
};

/** What can be done with one comment, wherever it is shown. */
export const CommentActions: React.FC<{
  number: number;
  /** Copies just this comment for the agent; resolves to whether it reached the clipboard. */
  onCopy: () => Promise<boolean>;
  onResolve: () => void;
  onDelete: () => void;
}> = ({ number, onCopy, onResolve, onDelete }) => {
  const [copied, setCopied] = useState(false);
  const button = 'flex min-h-7 items-center gap-1 rounded-md px-1.5 text-[13px] font-medium text-app-secondary hover:bg-app-surface-soft hover:text-app-primary';
  return (
    <span className="flex items-center gap-0.5">
      <button type="button" onClick={onResolve} className={button} aria-label={`Mark comment ${number} resolved`} title="Mark resolved">
        <Check size={14} /> Resolve
      </button>
      <button
        type="button"
        onClick={async () => {
          if (!(await onCopy())) return;
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1800);
        }}
        className={button}
        aria-label={`Copy comment ${number} for the agent`}
        title="Copy this comment for the agent (marks it sent)"
      >
        {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? 'Copied' : 'Copy'}
      </button>
      <button type="button" onClick={onDelete} className={`${button} ml-auto w-7 justify-center px-0`} aria-label={`Delete comment ${number}`} title="Delete">
        <Trash2 size={14} />
      </button>
    </span>
  );
};

const CloseButton: React.FC<{ label: string; onClick: () => void }> = ({ label, onClick }) => (
  <button type="button" onClick={onClick} className="grid h-7 w-7 flex-shrink-0 place-items-center rounded-md text-app-secondary hover:bg-app-surface-soft hover:text-app-primary" aria-label={label} title={`${label} (Esc)`}>
    <X size={16} />
  </button>
);

interface ComposeProps {
  sketchName: string;
  element: SelectedElementInfo | null;
  /** Whether an element of this sketch can be clicked, and if not, what would make that work. */
  canPoint: boolean;
  pointHint?: string;
  draft: string;
  onDraftChange: (text: string) => void;
  onAdd: (text: string) => void;
  onDetach: () => void;
  onClose: () => void;
  /** Change the element by hand instead. Absent where it can't be. */
  onStyle?: () => void;
}

/** Writing a comment. Opens on what was clicked; another click moves it to another element. */
export const CommentComposer: React.FC<ComposeProps> = ({ sketchName, element, canPoint, pointHint, draft, onDraftChange, onAdd, onDetach, onClose, onStyle }) => {
  const box = useRef<HTMLTextAreaElement>(null);
  // The click left the keyboard in the preview's frame; the comment is typed here.
  useEffect(() => {
    const id = requestAnimationFrame(() => box.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(id);
  }, [element]);
  const submit = () => {
    const text = draft.trim();
    if (text) onAdd(text);
  };
  const about = element ? describeElement(element) : null;
  return (
    <div className="flex flex-col gap-2.5 p-3">
      <div className="flex items-center justify-between gap-2">
        {element ? (
          <span className="point-tag !py-0 !pr-0">
            <span className="truncate" title={about!}>{about}</span>
            <button
              type="button"
              onClick={() => {
                onDetach();
                box.current?.focus({ preventScroll: true });
              }}
              className="ml-1 grid h-6 w-6 flex-shrink-0 place-items-center rounded-r hover:bg-black/20"
              aria-label="Detach the element"
              title="Comment on the whole sketch instead (Esc)"
            >
              <X size={13} />
            </button>
          </span>
        ) : (
          <span className="min-w-0 truncate text-[15px] font-bold text-app-primary">{sketchName}</span>
        )}
        <CloseButton label="Close comment" onClick={onClose} />
      </div>
      <textarea
        id="feedback-composer"
        ref={box}
        aria-label={`Comment on ${sketchName}${about ? `, about ${about}` : ''}`}
        value={draft}
        onChange={(e) => onDraftChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            submit();
          }
          // Escape lets go of the element, then closes the box. It never reaches
          // the canvas from here, and the draft survives.
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            if (element) onDetach();
            else onClose();
          }
        }}
        placeholder={element ? 'What should change about it?' : 'What should change about this sketch?'}
        className="field h-20 resize-none text-[15px]"
      />
      {!element && (canPoint || pointHint) && (
        <p className="text-[13px] leading-snug text-app-muted" data-testid={canPoint ? undefined : 'pick-unavailable'}>
          {canPoint ? 'Click an element in the sketch to comment on just that.' : pointHint}
        </p>
      )}
      <div className="flex gap-2">
        <button type="button" onClick={submit} disabled={!draft.trim()} className="btn-primary flex-1" title="Add comment (Enter)">
          Add comment
        </button>
        {element && onStyle && (
          <button type="button" onClick={onStyle} className="btn" title="Change its colours, spacing and type yourself, with your tokens">
            <Paintbrush size={15} /> Style
          </button>
        )}
      </div>
    </div>
  );
};

/** Reading one comment in place, opened from its pin. */
export const CommentThread: React.FC<{
  comment: Comment;
  number: number;
  onCopy: () => Promise<boolean>;
  onResolve: () => void;
  onDelete: () => void;
  onClose: () => void;
}> = ({ comment, number, onCopy, onResolve, onDelete, onClose }) => (
  <div className="flex flex-col gap-2 overflow-y-auto p-3">
    <div className="flex items-center justify-between gap-2">
      {comment.element ? (
        <span className="point-tag"><span className="truncate" title={describeElement(comment.element)}>{describeElement(comment.element)}</span></span>
      ) : (
        <span className="text-[15px] font-bold text-app-primary">Whole sketch</span>
      )}
      <CloseButton label="Close comment" onClick={onClose} />
    </div>
    <p className="whitespace-pre-wrap text-[15px] leading-snug text-app-primary">{comment.text}</p>
    <CommentMeta comment={comment} />
    <span className="-mx-1.5 -mb-1 flex flex-col">
      <CommentActions number={number} onCopy={onCopy} onResolve={onResolve} onDelete={onDelete} />
    </span>
  </div>
);
