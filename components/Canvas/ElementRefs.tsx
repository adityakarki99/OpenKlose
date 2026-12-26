import React, { useEffect, useRef } from 'react';
import { AtSign } from 'lucide-react';
import type { DraftRef, ElementRef, SelectedElementInfo } from '../../types';
import { describeElement } from '../../lib/feedback.js';
import { splitRefs, startsRef, stepRef, usedRefs } from '../../server/refs.js';

/** What is typed so far, and the elements it names. */
export interface Draft {
  text: string;
  refs: DraftRef[];
}
export const NO_DRAFT: Draft = { text: '', refs: [] };

/** Naming another element in a text: the next click in any sketch goes into it. */
export interface Pointing {
  on: boolean;
  /** Where in the text it will go, and whether an "@" typed there stands for it. */
  onStart: (at: number, typed: boolean) => void;
  onStop: () => void;
  /** Whether there is anything on the canvas to point at. */
  possible: boolean;
  /** Where the caret goes once one has been put in. A new object each time. */
  caret: { at: number } | null;
}

/**
 * An element and what is around it, outermost first. A box is mostly covered
 * by what is in it, so this is how you get to it.
 */
export const Crumbs: React.FC<{
  label: string;
  /** Nearest first, as the preview reports them. */
  around: SelectedElementInfo[];
  index: number;
  onIndexChange: (index: number) => void;
  title?: (element: SelectedElementInfo, index: number) => string;
  className?: string;
}> = ({ label, around, index, onIndexChange, title = describeElement, className = '' }) => (
  <nav aria-label={label} className={`flex min-w-0 flex-wrap items-center gap-0.5 font-mono text-xs ${className}`}>
    {around.map((element, i) => ({ element, i })).reverse().map(({ element, i }) => (
      <React.Fragment key={i}>
        {i < around.length - 1 && <span className="text-app-muted" aria-hidden="true">›</span>}
        <button
          type="button"
          aria-current={i === index}
          onClick={() => onIndexChange(i)}
          title={title(element, i)}
          className={`min-h-6 rounded px-1.5 ${i === index ? 'bg-app-point font-semibold text-white' : 'text-app-muted hover:bg-app-surface-soft hover:text-app-primary'}`}
        >
          {element.tagName}
        </button>
      </React.Fragment>
    ))}
  </nav>
);

/** A comment's words, with the elements they name standing out: red where they are being pointed at on the canvas. */
export const RefText: React.FC<{ text: string; refs?: ElementRef[]; pointed?: boolean }> = ({ text, refs, pointed = false }) => (
  <>
    {splitRefs(text, refs).map((part, i) =>
      part.ref ? (
        <span key={i} title={describeElement(part.ref.element)} className={`whitespace-nowrap font-mono text-[0.87em] font-semibold ${pointed ? 'rounded bg-app-point px-1 py-0.5 text-white' : ''}`}>
          {part.text}
        </span>
      ) : (
        part.text
      )
    )}
  </>
);

interface RefFieldProps extends Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange'> {
  draft: Draft;
  /** Names already taken in the conversation this is part of. */
  known?: ElementRef[];
  onDraftChange: (draft: Draft) => void;
  onSubmit: () => void;
  onEscape: () => void;
  pointing: Pointing;
  /** The name of the sketch a reference is in, when that is another one. */
  sketchName: (nodeId: string) => string;
  /** Offers to point without typing "@". */
  offer: boolean;
}

/** A field for words that can name elements: "@", then click one. */
export const RefField = React.forwardRef<HTMLTextAreaElement, RefFieldProps>(function RefField(
  { draft, known, onDraftChange, onSubmit, onEscape, pointing, sketchName, offer, ...field },
  outer
) {
  const box = useRef<HTMLTextAreaElement | null>(null);
  const { caret } = pointing;
  // The click left the keyboard in the preview's frame: back to where the words go on.
  useEffect(() => {
    if (!caret) return;
    const id = requestAnimationFrame(() => {
      box.current?.focus({ preventScroll: true });
      box.current?.setSelectionRange(caret.at, caret.at);
    });
    return () => cancelAnimationFrame(id);
  }, [caret]);
  return (
    <>
      <textarea
        {...field}
        ref={(el) => {
          box.current = el;
          if (typeof outer === 'function') outer(el);
          else if (outer) outer.current = el;
        }}
        value={draft.text}
        onChange={(e) => {
          const { value, selectionStart } = e.target;
          onDraftChange({ ...draft, text: value });
          if (pointing.possible && startsRef(draft.text, value, selectionStart)) pointing.onStart(selectionStart - 1, true);
          else if (pointing.on) pointing.onStop();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            onSubmit();
          }
          // It never reaches the canvas from here, and the draft survives.
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            if (pointing.on) pointing.onStop();
            else onEscape();
          }
        }}
      />
      {usedRefs(draft.text, draft.refs).map((ref) => (
        <div key={ref.name} className="flex items-start gap-1.5" data-testid="draft-ref">
          <span className="min-h-6 flex-shrink-0 content-center font-mono text-xs font-semibold text-app-primary" title={describeElement(ref.element)}>@{ref.name}</span>
          <span className="flex min-w-0 flex-col">
            <Crumbs label={`What @${ref.name} is`} around={ref.around} index={ref.step} onIndexChange={(step) => onDraftChange(stepRef({ ...draft, known }, ref.name, step))} />
            {ref.nodeId && <span className="truncate px-1.5 text-xs text-app-muted">in {sketchName(ref.nodeId)}</span>}
          </span>
        </div>
      ))}
      {offer && pointing.possible && (
        <button
          type="button"
          aria-pressed={pointing.on}
          onClick={() => {
            if (pointing.on) pointing.onStop();
            else pointing.onStart(box.current?.selectionEnd ?? draft.text.length, false);
          }}
          className="btn-quiet -mx-1 !min-h-7 self-start !px-1.5 !text-[13px]"
          title="Name another element in the comment (type @)"
        >
          <AtSign size={14} /> Point at another element
        </button>
      )}
    </>
  );
});
