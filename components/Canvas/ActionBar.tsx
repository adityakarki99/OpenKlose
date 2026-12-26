import React from 'react';
import { AppWindow, Check, Copy, List, MessageSquarePlus, Paintbrush, Plus, Redo, Undo } from 'lucide-react';
import { MOD } from './ShortcutsDialog';

export type Tool = 'comment' | 'style' | null;

interface ActionBarProps {
  tool: Tool;
  onComment: () => void;
  onStyle: () => void;
  /** Why Style can't be used right now, or null when it can. */
  styleBlocked: string | null;
  canComment: boolean;
  onAdd: () => void;
  /** Opens the list of the app's own pages. Absent on a canvas that isn't next to a repo. */
  onPages?: () => void;
  pagesOpen?: boolean;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  open: number;
  /** What there is for the agent: a comment of its own the user hasn't answered is not. */
  sendable: number;
  /** Open comments where the agent spoke last. */
  waiting: number;
  fresh: number;
  listOpen: boolean;
  onToggleList: () => void;
  onCopy: () => void;
  copied: boolean;
}

const Divider = () => <span className="mx-1 h-7 w-[1.5px] @max-[340px]:mx-0 flex-shrink-0 bg-app-border" aria-hidden="true" />;
/** Words that make way for the icon on a narrow window. */
const Word: React.FC<{ children: React.ReactNode }> = ({ children }) => <span className="@max-[1090px]:hidden">{children}</span>;

/**
 * The one bar of the canvas: the tools on the left, and on the right the
 * comments and handing them to the agent, which is where the work ends. That
 * button is yellow only while there is something the agent hasn't been given.
 */
export const ActionBar: React.FC<ActionBarProps> = ({ tool, onComment, onStyle, styleBlocked, canComment, onAdd, onPages, pagesOpen = false, onUndo, onRedo, canUndo, canRedo, open, sendable, waiting, fresh, listOpen, onToggleList, onCopy, copied }) => (
  <div role="toolbar" aria-label="Canvas tools" className="box flex max-w-full items-center gap-0.5 p-1.5">
    <button type="button" className="btn-quiet @max-[1090px]:px-2" onClick={onAdd} aria-label="New sketch" title="Add a sketch (N)">
      <Plus size={17} /> <Word>New</Word>
    </button>
    {onPages && (
      <button type="button" className="btn-quiet @max-[1090px]:px-2" onClick={onPages} aria-expanded={pagesOpen} aria-label="Pages of your app" title="Put a real page of your app on the canvas (P)">
        <AppWindow size={17} /> <Word>Pages</Word>
      </button>
    )}
    <button type="button" className="btn-quiet @max-[520px]:px-2" data-tool="comment" onClick={onComment} disabled={!canComment} aria-pressed={tool === 'comment'} title="Point at something and say what should change (C)">
      <MessageSquarePlus size={17} /> <span className="@max-[520px]:sr-only">Comment</span>
    </button>
    <button
      type="button"
      className="btn-quiet @max-[1090px]:px-2"
      data-tool="style"
      onClick={onStyle}
      disabled={!!styleBlocked}
      aria-pressed={tool === 'style'}
      aria-label="Style"
      title={styleBlocked || 'Click an element to change its colours, spacing and type with your tokens (S)'}
    >
      <Paintbrush size={17} /> <Word>Style</Word>
    </button>
    <button type="button" className="btn-icon @max-[520px]:w-8" onClick={onUndo} disabled={!canUndo} aria-label={`Undo (${MOD} Z)`} title={`Undo (${MOD} Z)`}>
      <Undo size={17} />
    </button>
    <button type="button" className="btn-icon @max-[520px]:w-8" onClick={onRedo} disabled={!canRedo} aria-label={`Redo (${MOD} ⇧ Z)`} title={`Redo (${MOD} ⇧ Z)`}>
      <Redo size={17} />
    </button>
    <Divider />
    <button
      type="button"
      className="btn-quiet @max-[1090px]:px-2"
      onClick={onToggleList}
      aria-expanded={listOpen}
      aria-label={`${listOpen ? 'Hide' : 'Show'} comments, ${open} open${waiting ? `, ${waiting} for you` : ''}`}
      title={listOpen ? 'Hide the comment list' : 'Every comment on this canvas'}
    >
      <List size={17} />
      {waiting > 0 && <span className="h-2.5 w-2.5 flex-shrink-0 rounded-full border-[1.5px] border-app-on-action bg-app-action" aria-hidden="true" />}
      <span className="tabular-nums">{open}<Word> comment{open === 1 ? '' : 's'}</Word></span>
    </button>
    <button
      type="button"
      className={`${fresh || copied ? 'btn-primary' : 'btn'} ml-1 @max-[460px]:px-2.5`}
      onClick={onCopy}
      disabled={sendable === 0}
      title={fresh ? 'Copy what your agent has not seen yet, then paste it into the chat with your agent' : sendable ? 'You copied these already. Copy them once more' : 'Add a comment first. Then copy it here and paste it into the chat with your agent'}
    >
      {copied ? <Check size={16} /> : <Copy size={16} />}
      <span aria-live="polite">
        {/* On a phone the icon says copy, and the words left are what there is to copy. */}
        <span className="@max-[460px]:sr-only">{copied ? 'Copied' : 'Copy'}</span>
        {!copied && sendable > 0 && <span className="@max-[370px]:sr-only">{fresh ? ` ${fresh} new` : ` ${sendable} again`}</span>}
        <span className={copied ? 'hidden' : '@max-[520px]:sr-only'}> for agent</span>
      </span>
    </button>
  </div>
);
