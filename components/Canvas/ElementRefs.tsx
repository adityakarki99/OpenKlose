import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AtSign } from 'lucide-react';
import type { DraftRef, ElementRef, SelectedElementInfo } from '../../types';
import { describeElement } from '../../lib/feedback.js';
import { refAt, splitRefs, startsRef, stepRef } from '../../server/refs.js';

/** What is typed so far, and the elements it names. */
export interface Draft {
  text: string;
  refs: DraftRef[];
}
export const NO_DRAFT: Draft = { text: '', refs: [] };

/** An element somewhere on the canvas; with no `nodeId`, in the sketch the comment is on. */
export type Place = Pick<ElementRef, 'element' | 'nodeId' | 'variant'>;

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
  /** Outlines an element while it is being considered. */
  onPreview: (place: Place | null) => void;
  /** Brings a named element into view. */
  onShow: (ref: ElementRef) => void;
}

const CRUMB = {
  /** The one thing pointed at. */
  point: 'bg-app-point font-semibold text-white',
  /** One the comment names: dashed, as on the canvas. */
  named: 'font-semibold text-app-primary outline-1 -outline-offset-1 outline-dashed outline-app-point-line',
  /** Already on red right above. */
  plain: 'bg-app-surface-soft font-semibold text-app-primary',
};

/** What to call an element among those around it: its tag, and where that is not enough a class only it has. */
function crumbName(element: SelectedElementInfo, around: SelectedElementInfo[]) {
  const alike = around.filter((other) => other !== element && other.tagName === element.tagName);
  const own = alike.length && element.classes.split(/\s+/).find((name) => name && !alike.some((other) => other.classes.split(/\s+/).includes(name)));
  return own ? `${element.tagName}.${own.length > 14 ? `${own.slice(0, 13)}…` : own}` : element.tagName;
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
  /** The one under the pointer or the keyboard, if it isn't the current one. */
  onPreview?: (element: SelectedElementInfo | null) => void;
  look?: keyof typeof CRUMB;
  /** What to call each, if not its tag. */
  nameOf?: (index: number) => string;
  title?: (element: SelectedElementInfo, index: number) => string;
  className?: string;
}> = ({ label, around, index, onIndexChange, onPreview, look = 'point', nameOf, title = describeElement, className = '' }) => {
  const preview = useRef(onPreview);
  preview.current = onPreview;
  useEffect(() => () => preview.current?.(null), []);
  return (
    <nav aria-label={label} className={`flex min-w-0 flex-wrap items-center gap-0.5 ${nameOf ? 'text-[13px]' : 'font-mono text-xs'} ${className}`} onMouseLeave={() => onPreview?.(null)} onBlur={() => onPreview?.(null)}>
      {around.map((element, i) => ({ element, i })).reverse().map(({ element, i }) => {
        const consider = () => onPreview?.(i === index ? null : element);
        return (
          <React.Fragment key={i}>
            {i < around.length - 1 && <span className="text-app-muted" aria-hidden="true">›</span>}
            <button
              type="button"
              aria-current={i === index}
              onMouseEnter={consider}
              onFocus={consider}
              onClick={() => {
                onPreview?.(null);
                onIndexChange(i);
              }}
              title={title(element, i)}
              className={`min-h-6 whitespace-nowrap rounded px-1.5 ${i === index ? CRUMB[look] : 'text-app-muted hover:bg-app-surface-soft hover:text-app-primary'}`}
            >
              {nameOf ? nameOf(i) : crumbName(element, around)}
            </button>
          </React.Fragment>
        );
      })}
    </nav>
  );
};

/** Drawn like the outline a named element has on the canvas. */
const NAME = 'rounded-[3px] outline-1 outline-dashed outline-app-point-line';

/** A comment's words, with the elements they name standing out. While it is open, each name leads to its element. */
export const RefText: React.FC<{ text: string; refs?: ElementRef[]; onShow?: (ref: ElementRef) => void }> = ({ text, refs, onShow }) => (
  <>
    {splitRefs(text, refs).map((part, i) => {
      const { ref } = part;
      if (!ref) return part.text;
      const type = 'whitespace-nowrap font-mono text-[0.87em] font-semibold';
      return onShow ? (
        <button key={i} type="button" onClick={() => onShow(ref)} title={describeElement(ref.element)} aria-label={`Show @${ref.name} on the canvas`} className={`${type} ${NAME} px-1 hover:bg-app-surface-soft`}>
          {part.text}
        </button>
      ) : (
        <span key={i} title={describeElement(ref.element)} className={type}>{part.text}</span>
      );
    })}
  </>
);

interface RefFieldProps extends Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange' | 'about'> {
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
  /** What the line under the field holds while the caret is on no name. */
  about?: React.ReactNode;
}

/**
 * A field for words that can name elements: "@", then click one. The line
 * under it is about the name the caret is on, one at a time.
 */
export const RefField = React.forwardRef<HTMLTextAreaElement, RefFieldProps>(function RefField(
  { draft, known, onDraftChange, onSubmit, onEscape, pointing, sketchName, offer, about, className = '', ...field },
  outer
) {
  const box = useRef<HTMLTextAreaElement | null>(null);
  const marks = useRef<HTMLDivElement>(null);
  const { caret } = pointing;
  const [at, setAt] = useState(-1);
  const current = refAt(draft.text, draft.refs, at)?.ref;
  // A name that changed under the caret leaves it at the end of the new one.
  const moveTo = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (moveTo.current === null) return;
    box.current?.setSelectionRange(moveTo.current, moveTo.current);
    moveTo.current = null;
  }, [draft.text]);
  // The click left the keyboard in the preview's frame: back to where the words go on.
  useEffect(() => {
    if (!caret) return;
    setAt(caret.at);
    const id = requestAnimationFrame(() => {
      box.current?.focus({ preventScroll: true });
      box.current?.setSelectionRange(caret.at, caret.at);
    });
    return () => cancelAnimationFrame(id);
  }, [caret]);
  return (
    <>
      <div className="relative">
        {/* The field's own text can't be marked in part: the same words lie behind it, unseen but for the marks. */}
        <div ref={marks} aria-hidden="true" className={`${className} pointer-events-none absolute inset-0 !h-full overflow-hidden whitespace-pre-wrap break-words !text-transparent`}>
          {splitRefs(draft.text, draft.refs).map((part, i) => (part.ref ? <mark key={i} data-testid="name-mark" className={`bg-app-surface-soft text-transparent ${NAME}`}>{part.text}</mark> : part.text))}
          {'\n'}
        </div>
        <textarea
          {...field}
          className={`${className} relative block !bg-transparent [scrollbar-width:none]`}
          ref={(el) => {
            box.current = el;
            if (typeof outer === 'function') outer(el);
            else if (outer) outer.current = el;
          }}
          value={draft.text}
          onScroll={(e) => {
            if (marks.current) marks.current.scrollTop = e.currentTarget.scrollTop;
          }}
          onSelect={(e) => setAt(e.currentTarget.selectionEnd)}
          onChange={(e) => {
            const { value, selectionStart } = e.target;
            setAt(selectionStart);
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
      </div>
      {(pointing.on || current || about || offer) && (
        <div className="-mt-1 flex items-start gap-1">
          <div className="min-w-0 flex-1 py-0.5">
            {pointing.on ? (
              <p role="status" className="min-h-6 content-center text-[13px] font-medium leading-snug text-app-primary">Click the element you mean</p>
            ) : current ? (
              <div className="flex items-start gap-1.5">
                <span className="min-h-6 flex-shrink-0 content-center font-mono text-xs font-semibold text-app-primary" title={describeElement(current.element)}>@{current.name}</span>
                <span className="flex min-w-0 flex-col">
                  <Crumbs
                    label={`What @${current.name} is`}
                    around={current.around}
                    index={current.step}
                    look="named"
                    onPreview={(element) => pointing.onPreview(element && { ...current, element })}
                    onIndexChange={(step) => {
                      const next = stepRef({ ...draft, known }, current.name, step);
                      const name = next.refs[draft.refs.indexOf(current)].name;
                      const start = (refAt(draft.text, draft.refs, at)?.end ?? 0) - current.name.length;
                      const earlier = splitRefs(draft.text.slice(0, start - 1), draft.refs).filter((part) => part.ref === current).length;
                      moveTo.current = start + name.length + earlier * (name.length - current.name.length);
                      setAt(moveTo.current);
                      onDraftChange(next);
                    }}
                  />
                  {current.nodeId && <span className="truncate px-1.5 text-xs text-app-muted">in {sketchName(current.nodeId)}</span>}
                </span>
              </div>
            ) : (
              about
            )}
          </div>
          {offer && pointing.possible && (
            <button
              type="button"
              aria-pressed={pointing.on}
              onClick={() => {
                if (pointing.on) pointing.onStop();
                else pointing.onStart(box.current?.selectionEnd ?? draft.text.length, false);
              }}
              className="btn-icon !min-h-7 !w-7 flex-shrink-0"
              aria-label="Point at another element"
              title="Point at another element (type @)"
            >
              <AtSign size={15} />
            </button>
          )}
        </div>
      )}
    </>
  );
});
