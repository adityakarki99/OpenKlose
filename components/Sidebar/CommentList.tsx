import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Copy, Loader2, RotateCcw, Sparkles, Trash2, X } from 'lucide-react';
import type { Comment, ComponentNode } from '../../types';
import { countForAgent, countForUser, countOpen, describeElement, isAgent, openComments, resolvedComments, timeAgo, triageSummaryLine } from '../../lib/feedback.js';
import { elementLabel } from '../../lib/elementWords.js';
import { isFeedback } from '../../server/thread.js';
import { variantLetter } from '../../server/variants.js';
import { prefersReducedMotion } from '../../lib/viewport.js';
import { CommentActions, CommentMeta } from '../Canvas/CommentSlip';
import { PinMark } from '../Canvas/CommentPins';
import { RefText } from '../Canvas/ElementRefs';

export const LIST_WIDTH = 360;

interface CommentListProps {
  top: number;
  nodes: ComponentNode[];
  selectedNodeId: string | null;
  activeCommentId: string | null;
  onClose: () => void;
  onSelectComment: (nodeId: string, commentId: string) => void;
  onSelectNode: (nodeId: string) => void;
  onDeleteComment: (nodeId: string, commentId: string) => void;
  /** Mark a comment addressed (resolved = true) or reopen it. */
  onSetResolved: (nodeId: string, commentId: string, resolved: boolean) => void;
  /** Copies these comments of a sketch for the agent, or what is new on it; resolves to whether it worked. */
  onCopy: (node: ComponentNode, commentId?: string) => Promise<boolean>;
  /** Present when the server has a TYPESAFE_API_KEY: ask Jev what each open comment asks for, and how much work it is. */
  onTriage?: () => Promise<void>;
}

const Row: React.FC<{
  comment: Comment;
  number: number;
  active: boolean;
  version?: string;
  onSelect: () => void;
  onCopy?: () => Promise<boolean>;
  onResolve: () => void;
  onDelete: () => void;
}> = ({ comment, number, active, version, onSelect, ...actions }) => {
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (active) ref.current?.scrollIntoView({ block: 'nearest', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  }, [active]);
  return (
    <li ref={ref} className={`flex gap-3 px-4 py-3 ${active ? 'bg-app-surface-soft' : ''}`}>
      <PinMark comment={comment} number={number} active={active} />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <button type="button" onClick={onSelect} className="flex min-w-0 flex-col gap-0.5 rounded text-left" aria-label={`Show comment ${number} on the canvas`}>
          <span className="max-w-full truncate text-[13px] text-app-muted" title={comment.element && describeElement(comment.element)}>
            {version && <span>Version {version} · </span>}
            {comment.element ? elementLabel(comment.element) : 'Whole sketch'}
          </span>
          <span className="whitespace-pre-wrap text-[15px] leading-snug text-app-primary">
            {isAgent(comment) && <span className="font-bold">Agent: </span>}
            <RefText text={comment.text} refs={comment.refs} />
          </span>
          {!!comment.replies?.length && (
            <span className="mt-1 flex flex-col gap-1 text-sm leading-snug text-app-secondary">
              {comment.replies.length > 1 && <span className="text-xs text-app-muted">{comment.replies.length - 1} earlier {comment.replies.length === 2 ? 'reply' : 'replies'}</span>}
              <span className="line-clamp-3 whitespace-pre-wrap"><span className="font-bold">{isAgent(comment.replies[comment.replies.length - 1]) ? 'Agent' : 'You'}: </span><RefText text={comment.replies[comment.replies.length - 1].text} refs={comment.replies[comment.replies.length - 1].refs} /></span>
            </span>
          )}
        </button>
        <CommentMeta comment={comment} />
        <span className="-ml-1.5 flex flex-col">
          <CommentActions number={number} {...actions} />
        </span>
      </div>
    </li>
  );
};

/** A comment the agent (or the user) marked addressed, with what was changed. */
const ResolvedRow: React.FC<{ comment: Comment; onReopen: () => void; onDelete: () => void }> = ({ comment, onReopen, onDelete }) => {
  const button = 'grid h-7 w-7 place-items-center rounded-md text-app-secondary hover:bg-app-surface-soft hover:text-app-primary';
  return (
    <li className="flex flex-col gap-1 px-4 py-3">
      <span className="whitespace-pre-wrap text-sm leading-snug text-app-muted line-through decoration-app-muted/60">{comment.text}</span>
      {comment.resolution && <span className="text-sm leading-snug text-app-built">{comment.resolution}</span>}
      <span className="flex items-center text-xs text-app-muted">
        <span className="flex-1">Resolved {timeAgo(comment.resolvedAt || 0)}</span>
        <button type="button" onClick={onReopen} className={button} aria-label="Reopen comment" title="Reopen">
          <RotateCcw size={14} />
        </button>
        <button type="button" onClick={onDelete} className={button} aria-label="Delete resolved comment" title="Delete">
          <Trash2 size={14} />
        </button>
      </span>
    </li>
  );
};

/** Every comment on the canvas, by sketch, numbered like the pins. Closed until it is asked for. */
export const CommentList: React.FC<CommentListProps> = ({ top, nodes, selectedNodeId, activeCommentId, onClose, onSelectComment, onSelectNode, onDeleteComment, onSetResolved, onCopy, onTriage }) => {
  const [showResolved, setShowResolved] = useState(false);
  const [triaging, setTriaging] = useState(false);
  const total = countOpen(nodes);
  const waiting = countForUser(nodes);
  const groups = nodes.filter((n) => openComments(n.comments).length > 0);
  const resolved = nodes.flatMap((node) => resolvedComments(node.comments).map((comment) => ({ node, comment })));
  const triageLine = triageSummaryLine(nodes);

  // Selecting a sketch brings its comments into view.
  const sections = useRef<Record<string, HTMLElement | null>>({});
  useEffect(() => {
    if (selectedNodeId && !activeCommentId) sections.current[selectedNodeId]?.scrollIntoView({ block: 'nearest' });
  }, [selectedNodeId, activeCommentId]);

  const runTriage = async () => {
    if (!onTriage || triaging) return;
    setTriaging(true);
    try {
      await onTriage();
    } finally {
      setTriaging(false);
    }
  };

  return (
    <aside
      aria-label="Comments"
      className="absolute bottom-0 right-0 z-30 flex flex-col border-l-[1.5px] border-app-border-strong bg-app-surface-elevated max-sm:!w-full max-sm:border-l-0"
      style={{ top, width: LIST_WIDTH }}
    >
      <header className="flex items-center gap-2 border-b-[1.5px] border-app-border py-2.5 pl-4 pr-2">
        <h2 className="flex-1 text-lg font-bold text-app-primary">
          Comments <span className="ml-1 text-sm font-medium text-app-muted">{total} open{waiting ? `, ${waiting} for you` : ''}</span>
        </h2>
        {onTriage && (
          <button type="button" onClick={runTriage} disabled={total === 0 || triaging} className="btn-quiet" title="Ask Jev what each open comment asks for and how much work it is (one request per sketch; sends the comments' text)">
            {triaging ? <Loader2 size={15} className="animate-spin" /> : <Sparkles size={15} />} Triage
          </button>
        )}
        <button type="button" onClick={onClose} className="btn-icon" aria-label="Close comments" title="Close comments">
          <X size={17} />
        </button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto pb-24">
        {triageLine && <p className="px-4 pt-3 text-sm text-app-secondary" title="How Jev triaged the open comments, by effort">{triageLine}</p>}
        {total === 0 && (
          <p className="px-4 py-5 text-[15px] leading-snug text-app-secondary">
            {resolved.length ? 'All caught up. Nothing is open.' : 'No comments yet. Press C, click what should change in a sketch, and say how.'}
          </p>
        )}
        {groups.map((node) => (
          <section key={node.id} ref={(el) => { sections.current[node.id] = el; }} className="border-b-[1.5px] border-app-border pt-2">
            <div className="flex items-center gap-1 pl-4 pr-2">
              <h3 className="min-w-0 flex-1">
                <button type="button" onClick={() => onSelectNode(node.id)} className="max-w-full truncate rounded text-left text-[15px] font-bold text-app-primary hover:underline" title="Show this sketch">
                  {node.name || 'Untitled sketch'}
                </button>
              </h3>
              <button type="button" disabled={!countForAgent([node])} onClick={() => void onCopy(node)} className="btn-icon" aria-label={`Copy the comments on ${node.name || 'Untitled sketch'} for the agent`} title="Copy just this sketch's comments for the agent">
                <Copy size={15} />
              </button>
            </div>
            <ul>
              {openComments(node.comments).map((comment, index) => (
                <Row
                  key={comment.id}
                  comment={comment}
                  number={index + 1}
                  active={activeCommentId === comment.id}
                  onSelect={() => onSelectComment(node.id, comment.id)}
                  version={comment.variant ? variantLetter(node, comment.variant) : undefined}
                  onCopy={isFeedback(comment) ? () => onCopy(node, comment.id) : undefined}
                  onResolve={() => onSetResolved(node.id, comment.id, true)}
                  onDelete={() => onDeleteComment(node.id, comment.id)}
                />
              ))}
            </ul>
          </section>
        ))}
        {resolved.length > 0 && (
          <section className="pt-2">
            <button type="button" onClick={() => setShowResolved((v) => !v)} aria-expanded={showResolved} className="btn-quiet ml-2">
              {showResolved ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
              Resolved · {resolved.length}
            </button>
            {showResolved && (
              <ul>
                {resolved.map(({ node, comment }) => (
                  <ResolvedRow key={comment.id} comment={comment} onReopen={() => onSetResolved(node.id, comment.id, false)} onDelete={() => onDeleteComment(node.id, comment.id)} />
                ))}
              </ul>
            )}
          </section>
        )}
      </div>
    </aside>
  );
};
