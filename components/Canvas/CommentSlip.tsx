import React, { useEffect, useRef, useState } from 'react';
import { Check, Copy, Paintbrush, Trash2, X } from 'lucide-react';
import type { Comment, CommentTriage, ElementRef, SelectedElementInfo } from '../../types';
import { elementLabel, elementName } from '../../lib/elementWords.js';
import { commentStatus, describeElement, isAgent, timeAgo } from '../../lib/feedback.js';
import { threadRefs } from '../../server/refs.js';
import { Crumbs, Draft, Pointing, RefField, RefText } from './ElementRefs';

const EFFORT_TITLE: Record<CommentTriage['effort'], string> = {
  quick: 'Jev: a small, local change',
  moderate: 'Jev: a contained change that takes some care',
  rethink: 'Jev: changes the design or is ambiguous; worth a conversation first',
};

const STATUS = {
  new: ['New', 'Not copied for the agent yet'],
  sent: ['Sent', 'Copied for the agent; waiting for it to resolve this'],
  agent: ['For you', 'The agent spoke last. Answer it, or resolve it.'],
  resolved: ['Resolved', 'Done'],
} as const;

/** "New · 5m ago · quick · visual": where a comment is, and what Jev made of it. */
export const CommentMeta: React.FC<{ comment: Comment }> = ({ comment }) => {
  const [word, title] = STATUS[commentStatus(comment)];
  const { triage } = comment;
  const sure = triage?.effortConfidence != null ? ` (${Math.round(triage.effortConfidence * 100)}% sure of the effort)` : '';
  return (
    <span className="flex flex-wrap items-center gap-x-1.5 text-xs text-app-muted">
      <span className="font-semibold text-app-primary" title={title}>
        {word}
      </span>
      <span>{timeAgo(comment.createdAt)}</span>
      {triage && <span title={`${EFFORT_TITLE[triage.effort] || EFFORT_TITLE.moderate}${sure}`}>{triage.effort} · {triage.kind}</span>}
    </span>
  );
};

/** Who is speaking, where the agent is one of the voices. */
const Said: React.FC<{ by?: 'agent' | 'user'; at?: number; refs?: ElementRef[]; onShow: (ref: ElementRef) => void; children: string; named: boolean }> = ({ by, at, refs, onShow, children, named }) => (
  <div className="flex flex-col gap-0.5">
    {named && (
      <span className="text-[13px] font-bold text-app-primary">
        {by === 'agent' ? 'Agent' : 'You'}
        {at !== undefined && <span className="ml-1.5 font-normal text-app-muted">{timeAgo(at)}</span>}
      </span>
    )}
    <p className="whitespace-pre-wrap break-words text-[15px] leading-snug text-app-primary"><RefText text={children} refs={refs} onShow={onShow} /></p>
  </div>
);

/** What can be done with one comment, wherever it is shown. */
export const CommentActions: React.FC<{
  number: number;
  /** Copies just this comment for the agent; resolves to whether it reached the clipboard. Absent when there is nothing in it for the agent. */
  onCopy?: () => Promise<boolean>;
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
      {onCopy && <button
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
      </button>}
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

/** The same element of the same preview. */
export const sameElement = (a: SelectedElementInfo, b: SelectedElementInfo) => (a.locator || a.path) === (b.locator || b.path);

interface ComposeProps {
  sketchName: string;
  element: SelectedElementInfo | null;
  /** That element and what is around it, nearest first, when it was just clicked. */
  around: SelectedElementInfo[];
  /** Means one of those instead. */
  onStep: (index: number) => void;
  /** One of those is under the pointer. */
  onConsider: (element: SelectedElementInfo | null) => void;
  /** Whether an element of this sketch can be clicked, and if not, what would make that work. */
  canPoint: boolean;
  pointHint?: string;
  draft: Draft;
  onDraftChange: (draft: Draft) => void;
  pointing: Pointing;
  nameOf: (nodeId: string) => string;
  onAdd: (text: string) => void;
  onDetach: () => void;
  onClose: () => void;
  /** Change the element by hand instead. Absent where it can't be. */
  onStyle?: () => void;
}

/** Writing a comment. Opens on what was clicked; another click moves it to another element. */
export const CommentComposer: React.FC<ComposeProps> = ({ sketchName, element, around, onStep, onConsider, canPoint, pointHint, draft, onDraftChange, pointing, nameOf, onAdd, onDetach, onClose, onStyle }) => {
  const box = useRef<HTMLTextAreaElement>(null);
  // The click left the keyboard in the preview's frame; the comment is typed here.
  useEffect(() => {
    const id = requestAnimationFrame(() => box.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(id);
  }, [element]);
  const submit = () => {
    const text = draft.text.trim();
    if (text) onAdd(text);
  };
  const about = element ? elementLabel(element) : null;
  return (
    <div className="flex flex-col gap-2.5 p-3">
      <div className="flex items-center justify-between gap-2">
        {element ? (
          <span className="point-tag !font-sans !text-sm !py-0 !pr-0">
            <span className="truncate" title={describeElement(element)}>{about}</span>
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
      <RefField
        id="feedback-composer"
        ref={box}
        aria-label={`Comment on ${sketchName}${about ? `, about ${about}` : ''}`}
        draft={draft}
        onDraftChange={onDraftChange}
        onSubmit={submit}
        // Escape lets go of the element, then closes the box.
        onEscape={() => (element ? onDetach() : onClose())}
        pointing={pointing}
        sketchName={nameOf}
        offer
        about={
          element ? (
            around.length > 1 && (
              <Crumbs
                label="Element"
                around={around}
                index={around.findIndex((a) => sameElement(a, element))}
                onIndexChange={onStep}
                onPreview={onConsider}
                look="plain"
                nameOf={(i) => elementName({ tagName: around[i].tagName, fullClasses: around[i].classes })}
                className="-mx-1"
              />
            )
          ) : (canPoint || pointHint) && (
            <p className="min-h-6 content-center text-[13px] leading-snug text-app-muted" data-testid={canPoint ? undefined : 'pick-unavailable'}>
              {canPoint ? 'Click an element in the sketch to comment on just that.' : pointHint}
            </p>
          )
        }
        placeholder={element ? 'What should change about it?' : 'What should change about this sketch?'}
        className="field h-20 resize-none text-[15px]"
      />
      <div className="flex gap-2">
        <button type="button" onClick={submit} disabled={!draft.text.trim()} className="btn-primary flex-1" title="Add comment (Enter)">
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

/** Reading one comment in place, opened from its pin, and answering it. */
export const CommentThread: React.FC<{
  comment: Comment;
  number: number;
  /** The version of the design it is about, when the card has more than one. */
  version?: string;
  /** Kept outside, so closing the box doesn't cost what was typed. */
  draft: Draft;
  onDraftChange: (draft: Draft) => void;
  pointing: Pointing;
  nameOf: (nodeId: string) => string;
  onReply: (text: string) => void;
  onCopy?: () => Promise<boolean>;
  onResolve: () => void;
  onDelete: () => void;
  onClose: () => void;
}> = ({ comment, number, version, draft, onDraftChange, pointing, nameOf, onReply, onCopy, onResolve, onDelete, onClose }) => {
  const replies = comment.replies || [];
  // A name means the same all through the conversation, whoever says it.
  const refs = threadRefs(comment);
  const talk = useRef<HTMLDivElement>(null);
  // A long conversation opens on its newest words.
  useEffect(() => {
    if (talk.current) talk.current.scrollTop = talk.current.scrollHeight;
  }, [comment.id, replies.length]);
  const named = isAgent(comment) || replies.length > 0;
  const submit = () => {
    if (draft.text.trim()) onReply(draft.text.trim());
  };
  return (
    <div className="flex min-h-0 flex-col gap-2 p-3">
      <div className="flex flex-shrink-0 items-center justify-between gap-2">
        {comment.element ? (
          <span className="point-tag !font-sans !text-sm"><span className="truncate" title={describeElement(comment.element)}>{elementLabel(comment.element)}</span></span>
        ) : (
          <span className="text-[15px] font-bold text-app-primary">{version ? `All of version ${version}` : 'Whole sketch'}</span>
        )}
        <CloseButton label="Close comment" onClick={onClose} />
      </div>
      <div ref={talk} className="flex max-h-72 min-h-0 flex-col gap-2.5 overflow-y-auto -mx-1 px-1 py-0.5">
        <Said by={comment.by} at={comment.createdAt} refs={refs} onShow={pointing.onShow} named={named}>{comment.text}</Said>
        {replies.map((reply) => <Said key={reply.id} by={reply.by} at={reply.createdAt} refs={refs} onShow={pointing.onShow} named>{reply.text}</Said>)}
      </div>
      <CommentMeta comment={comment} />
      <div className="flex flex-shrink-0 flex-col gap-2 border-t-[1.5px] border-app-border pt-2.5">
        <RefField
          aria-label={`Reply to comment ${number}`}
          draft={draft}
          known={refs}
          rows={draft.text ? 3 : 1}
          onDraftChange={onDraftChange}
          onSubmit={submit}
          onEscape={onClose}
          pointing={pointing}
          sketchName={nameOf}
          offer={!!draft.text}
          placeholder="Reply"
          className="field resize-none text-[15px]"
        />
        {draft.text.trim() && <button type="button" onClick={submit} className="btn-primary" title="Reply (Enter)">Reply</button>}
      </div>
      <span className="-mx-1.5 -mb-1 flex flex-shrink-0 flex-col">
        <CommentActions number={number} onCopy={onCopy} onResolve={onResolve} onDelete={onDelete} />
      </span>
    </div>
  );
};
