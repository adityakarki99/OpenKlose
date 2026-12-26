import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, MessageSquarePlus, Undo2, X } from 'lucide-react';
import type { SelectedElementInfo, StyleTarget } from '../../types';
import { choicesFor, editClass, editsFor, locateElement, readTheme, replaceClass, styleRows, type StyleRow } from '../../lib/styleEdit.js';
import { elementName, elementWords, isMain, whenName } from '../../lib/styleWords.js';
import { toElement } from '../../lib/targeting.js';
import { loadThemeCss } from '../Runtime/Preview';
import { Crumbs } from './ElementRefs';
import { StyleControl } from './StyleControls';

const REFUSED: Record<string, string> = {
  elsewhere: "This part comes from a component the sketch uses, so it can't be changed here.",
  ambiguous: "Several parts look just like this one, and Klose can't tell which you clicked.",
  unreadable: "The sketch's code has a mistake in it, so it can't be changed here.",
  refused: "That style is worked out by the sketch's code, so it can't be changed here.",
};

interface StylePanelProps {
  code: string;
  /** The clicked element, then its ancestors. Null until something is clicked. */
  targets: StyleTarget[] | null;
  /** Which of `targets` is being styled. */
  index: number;
  onIndexChange: (index: number) => void;
  onChange: (code: string) => void;
  /** Shows the styled element with other classes, the code left alone. Null puts it back. */
  onTry: (classes: string | null) => void;
  /** Outlines an element of the path while it is being considered. */
  onConsider: (element: SelectedElementInfo | null) => void;
  /** Hand the element to the comment box instead. */
  onComment: (element: SelectedElementInfo) => void;
  /** The code is no longer the version the element was picked in. */
  onStale: () => void;
  onClose: () => void;
}

type Place = { classes: string; at: ReturnType<typeof locateElement> };
interface Session {
  /** The code when the element was clicked. */
  first: string;
  /** Each version of the code this panel wrote since, with where every element of the pick is in it. */
  versions: Map<string, Map<StyleTarget, Place>>;
}
// Kept by pick, not by panel: going to a comment and back must not lose track of what was changed.
const sessions = new WeakMap<StyleTarget[], Session>();

function sessionFor(targets: StyleTarget[], code: string): Session {
  let session = sessions.get(targets);
  if (!session) {
    const places = new Map(targets.map((t) => [t, { classes: t.fullClasses, at: locateElement(code, t) }]));
    session = { first: code, versions: new Map([[code, places]]) };
    sessions.set(targets, session);
  }
  return session;
}

/**
 * Restyles one element of a sketch with the repo's own tokens. Every choice is
 * written straight into the sketch's code (lib/styleEdit.js), so it is a normal
 * edit: it undoes, saves, and the agent reads it with the rest of the sketch.
 */
export default function StylePanel({ code, targets, index, onIndexChange, onChange, onTry, onConsider, onComment, onStale, onClose }: StylePanelProps) {
  const [css, setCss] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let current = true;
    loadThemeCss().then((text) => { if (current) setCss(text); });
    return () => { current = false; };
  }, []);
  const theme = useMemo(() => readTheme(css ?? ''), [css]);

  const target = targets?.[index] ?? null;
  // Undo and redo stay within the versions this panel wrote. Any other came
  // from elsewhere (the agent): what was picked may be gone.
  const session = useMemo(() => {
    return targets && sessionFor(targets, code);
    // Only a new pick asks again; edits are followed through `versions`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targets]);
  const places = session?.versions.get(code);
  const stale = !!session && !places;
  useEffect(() => { if (stale) onStale(); }, [stale, onStale]);
  useEffect(() => { setProblem(null); }, [target]);
  // The click left the keyboard in the preview's iframe; Escape and Tab belong here.
  useEffect(() => { if (targets) panel.current?.focus(); }, [targets]);
  const tried = useRef<string | null>(null);
  const tryRef = useRef(onTry);
  tryRef.current = onTry;
  useEffect(() => () => { tried.current = null; tryRef.current(null); }, [target]);

  const place = target && places?.get(target);
  const start = place && 'start' in place.at ? place.at.start : null;
  const classes = place?.classes ?? '';
  const reason = problem ?? (place && 'reason' in place.at ? REFUSED[place.at.reason] : null);
  const rows = useMemo(() => (start === null ? [] : styleRows(classes, theme)), [start, classes, theme]);
  const originals = useMemo(() => new Map(styleRows(target?.fullClasses ?? '', theme).map((row) => [row.id, row.class])), [target, theme]);

  const show = (next: string | null) => {
    if (next !== tried.current) onTry(next);
    tried.current = next;
  };
  const tryOut = (row: StyleRow, to: string | null | undefined) =>
    show(to === undefined || to === row.class ? null : editsFor(rows, row, to, theme).reduce((all, [from, next]) => replaceClass(all, from, next), classes));

  const change = (row: StyleRow, to: string | null) => {
    if (!session || !places || !target || start === null || to === row.class) return;
    let next: string | null = code;
    let nextClasses = classes;
    for (const [from, into] of editsFor(rows, row, to, theme)) {
      next = next && editClass(next, start, from, into);
      nextClasses = replaceClass(nextClasses, from, into);
    }
    show(null);
    if (next === null) {
      setProblem(REFUSED.refused);
      return;
    }
    setProblem(null);
    // What is written further on has moved by as much as this grew.
    const moved = next.length - code.length;
    session.versions.set(
      next,
      new Map([...places].map(([t, p]) => {
        if (t === target) return [t, { ...p, classes: nextClasses }];
        return [t, 'start' in p.at && p.at.start > start ? { ...p, at: { start: p.at.start + moved } } : p];
      }))
    );
    onChange(next);
  };

  // The closest thing around a refused element that can be changed.
  const around = reason && targets && places ? targets.findIndex((t, i) => i > index && 'start' in places.get(t)!.at) : -1;
  const main = rows.filter((row) => isMain(row, target!.tagName));
  const rest = rows.filter((row) => !main.includes(row));
  const states = [...new Set(rest.map((row) => row.when).filter(Boolean))];
  const control = (row: StyleRow) => (
    <StyleControl
      // Its own class is part of it where one thing is decided twice (`text-sm text-title`).
      key={`${row.id} ${rows.filter((r) => r.id === row.id).indexOf(row)}`}
      row={row}
      name={row.when ? `${row.label}, ${whenName(row.when).toLowerCase()}` : row.label}
      choices={choicesFor(row, theme)}
      theme={theme}
      look={row.when ? undefined : target!.look}
      was={originals.get(row.id) ?? null}
      onChange={(to) => change(row, to)}
      onTry={(to) => tryOut(row, to)}
    />
  );
  const said = target && elementWords(target);
  const title = target && `${elementName(target)}${said ? ` “${said}”` : ''}`;

  return (
    <div
      ref={panel}
      role="dialog"
      aria-label="Style"
      tabIndex={-1}
      className="flex min-h-0 w-full flex-col text-sm text-app-secondary !outline-none"
      onKeyDown={(e) => {
        // On a slider these are for the slider, and nowhere here for the sketch behind.
        if (/^(Arrow|Page)|^(Home|End|Delete|Backspace)$/.test(e.key)) e.stopPropagation();
        if (e.key !== 'Escape') return;
        // Close only this; the canvas would otherwise also deselect the sketch.
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }}
    >
      <div className="flex flex-shrink-0 items-center justify-between gap-2 px-3 pt-3">
        {title ? (
          <span className="point-tag !font-sans !text-sm" title={`<${target.tagName}> ${classes}`}><span className="truncate">{title}</span></span>
        ) : (
          <h3 className="text-[15px] font-bold text-app-primary">Style</h3>
        )}
        <button type="button" onClick={onClose} aria-label="Close style" className="grid h-7 w-7 flex-shrink-0 place-items-center rounded-md text-app-secondary hover:bg-app-surface-soft hover:text-app-primary">
          <X size={16} />
        </button>
      </div>
      {!target && <p className="px-3 pb-3 pt-1 text-[15px] leading-snug text-app-muted">Click what you want to change.</p>}
      {target && targets && (
        <>
          {targets.length > 1 && (
            <Crumbs label="Element" around={targets} index={index} onIndexChange={onIndexChange} onPreview={onConsider} look="plain" nameOf={(i) => elementName(targets[i])} title={(_, i) => `<${targets[i].tagName}> ${targets[i].fullClasses}`} className="flex-shrink-0 px-1.5 pt-1.5" />
          )}
          {reason && (
            <div role="alert" className="mx-3 mt-2 flex flex-shrink-0 flex-col gap-2 rounded-lg bg-app-surface-soft p-2.5 leading-snug text-app-primary">
              <p>{reason}</p>
              {around > 0 && (
                <button type="button" className="self-start text-left font-semibold underline underline-offset-2" onClick={() => onIndexChange(around)}>
                  Change the {elementName(targets[around]).toLowerCase()} around it
                </button>
              )}
            </div>
          )}
          {start !== null && css !== null && (
            <div className="mt-2 min-h-0 overflow-y-auto border-t-[1.5px] border-app-border px-3 py-1.5">
              {target.count > 1 && <p className="py-1 text-[13px] leading-snug text-app-muted">There are {target.count} like this. If the sketch repeats it, they all change together.</p>}
              {main.map(control)}
              {rest.length > 0 && (
                <button type="button" aria-expanded={more} onClick={() => setMore(!more)} className="-mx-1.5 mt-0.5 flex min-h-8 items-center gap-1 rounded-md px-1.5 font-medium text-app-secondary hover:bg-app-surface-soft hover:text-app-primary">
                  {more ? 'Fewer options' : 'More options'} <ChevronDown size={14} className={more ? 'rotate-180' : ''} aria-hidden="true" />
                </button>
              )}
              {more && (
                <>
                  {rest.filter((row) => !row.when).map(control)}
                  {states.map((when) => (
                    <section key={when} className="mt-1.5 border-t-[1.5px] border-app-border pt-1.5">
                      <h4 className="font-bold text-app-primary">{whenName(when)}</h4>
                      {rest.filter((row) => row.when === when).map(control)}
                    </section>
                  ))}
                </>
              )}
            </div>
          )}
          <div className={`flex flex-shrink-0 items-center justify-between gap-2 p-1.5 ${start !== null ? 'border-t-[1.5px] border-app-border' : ''}`}>
            <button type="button" className="btn-quiet !min-h-8 !px-1.5" disabled={!session || code === session.first} onClick={() => session && onChange(session.first)} title="Undo everything changed since you clicked it">
              <Undo2 size={15} /> Put it back
            </button>
            <button type="button" className="btn-quiet !min-h-8 !px-1.5" onClick={() => onComment(toElement(target))} title="Say in a comment what should change about it">
              <MessageSquarePlus size={15} /> Ask the agent
            </button>
          </div>
        </>
      )}
    </div>
  );
}
