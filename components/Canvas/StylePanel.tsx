import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, MessageSquarePlus, X } from 'lucide-react';
import type { SelectedElementInfo, StyleTarget } from '../../types';
import { choicesFor, classFor, editClass, locateElement, readTheme, replaceClass, styleRows } from '../../lib/styleEdit.js';
import { loadThemeCss } from '../Runtime/Preview';

const REFUSED: Record<string, string> = {
  elsewhere: "This element isn't written in the sketch's code: a component it uses draws it.",
  ambiguous: "The code has several elements like this one, and Klose can't tell which you clicked.",
  unreadable: "The sketch's code can't be read as React.",
  refused: 'That class is put together in code, so it can\'t be changed safely here.',
};

interface StylePanelProps {
  /** The sketch being styled: the panel sits away from it. */
  name: string;
  code: string;
  /** The clicked element, then its ancestors. Null until something is clicked. */
  targets: StyleTarget[] | null;
  /** Which of `targets` is being styled. */
  index: number;
  onIndexChange: (index: number) => void;
  onChange: (code: string) => void;
  /** Hand the element to the comment box instead. */
  onComment: (element: SelectedElementInfo) => void;
  /** The code is no longer the version the element was picked in. */
  onStale: () => void;
  onClose: () => void;
}

/**
 * Restyles one element of a sketch with the repo's own tokens. Every choice is
 * written straight into the sketch's code (lib/styleEdit.js), so it is a normal
 * edit: it undoes, saves, and the agent reads it with the rest of the sketch.
 */
export default function StylePanel({ name, code, targets, index, onIndexChange, onChange, onComment, onStale, onClose }: StylePanelProps) {
  const [css, setCss] = useState<string | null>(null);
  const [openRow, setOpenRow] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let current = true;
    loadThemeCss().then((text) => { if (current) setCss(text); });
    return () => { current = false; };
  }, []);
  const theme = useMemo(() => readTheme(css ?? ''), [css]);

  const target = targets?.[index] ?? null;
  // Where the element is in the code, and the classes it has in each version of
  // that code this panel wrote, so undo and redo keep working. Any other
  // version came from elsewhere (the agent): what was picked may be gone.
  const picked = useMemo(() => {
    if (!target) return null;
    const place = locateElement(code, target);
    return { ...place, versions: new Map([[code, target.fullClasses]]) };
    // Only a new pick asks again; edits are followed through `versions`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);
  useEffect(() => { setOpenRow(null); setProblem(null); }, [target]);
  // The click left the keyboard in the preview's iframe; Escape and Tab belong here.
  useEffect(() => { if (targets) panel.current?.focus(); }, [targets]);

  const classes = picked?.versions.get(code);
  const stale = !!picked && classes === undefined;
  useEffect(() => { if (stale) onStale(); }, [stale, onStale]);

  const start = picked && 'start' in picked ? picked.start : null;
  const reason = problem ?? (picked && 'reason' in picked ? REFUSED[picked.reason] : null);
  const rows = useMemo(() => (classes === undefined ? [] : styleRows(classes, theme)), [classes, theme]);

  const change = (row: (typeof rows)[number], to: string | null) => {
    if (!picked || start === null || classes === undefined || to === row.class) return;
    const next = editClass(code, start, row.class, to);
    if (next === null) {
      setProblem(REFUSED.refused);
      return;
    }
    setProblem(null);
    picked.versions.set(next, replaceClass(classes, row.class, to));
    onChange(next);
  };

  return (
    <div
      ref={panel}
      role="dialog"
      aria-label="Style"
      tabIndex={-1}
      className="flex min-h-0 w-full flex-col text-sm text-app-secondary !outline-none"
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        // Close only this; the canvas would otherwise also deselect the sketch.
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }}
    >
      <div className="flex items-center justify-between gap-2 px-3 pt-3">
        <h3 className="min-w-0 truncate text-[15px] font-bold text-app-primary">Style <span className="font-medium text-app-muted">{name}</span></h3>
        <button type="button" onClick={onClose} aria-label="Close style" className="grid h-7 w-7 place-items-center rounded-md text-app-secondary hover:bg-app-surface-soft hover:text-app-primary">
          <X size={16} />
        </button>
      </div>
      {!target && <p className="px-3 pb-3 pt-1 leading-snug text-app-muted">Click an element in the preview to change it with your design tokens.</p>}
      {target && targets && (
        <>
          <nav aria-label="Element" className="flex flex-wrap items-center gap-0.5 px-1.5 pb-2 pt-1 font-mono text-xs">
            {targets.map((t, i) => ({ t, i })).reverse().map(({ t, i }) => (
              <React.Fragment key={i}>
                {i < targets.length - 1 && <span className="text-app-muted" aria-hidden="true">›</span>}
                <button
                  type="button"
                  aria-current={i === index}
                  onClick={() => onIndexChange(i)}
                  title={t.fullClasses || 'No classes'}
                  className={`min-h-6 rounded px-1.5 ${i === index ? 'bg-app-point font-semibold text-white' : 'text-app-muted hover:bg-app-surface-soft hover:text-app-primary'}`}
                >
                  {t.tagName}
                </button>
              </React.Fragment>
            ))}
          </nav>
          {reason && (
            <div role="alert" className="mx-3 mb-3 flex flex-col gap-2 rounded-lg bg-app-surface-soft p-2.5 leading-snug text-app-primary">
              <p>{reason}</p>
              <button
                type="button"
                className="flex items-center gap-1.5 self-start rounded font-semibold text-app-primary underline underline-offset-2"
                onClick={() => {
                  const { fullClasses, fullText, index: _index, count: _count, ...element } = target;
                  onComment(element);
                }}
              >
                <MessageSquarePlus size={13} /> Ask the agent in a comment
              </button>
            </div>
          )}
          {start !== null && css !== null && (
            <>
              {target.count > 1 && <p className="px-3 pb-2 leading-relaxed text-app-muted">{target.count} elements look like this. Those drawn by the same line of code change together.</p>}
              <ul className="flex flex-col overflow-y-auto border-t-[1.5px] border-app-border p-1 canvas-scroll">
                {rows.map((row) => {
                  const choices = choicesFor(row, theme);
                  const currentSwatch = choices.find((c) => classFor(row, c) === row.class)?.swatch;
                  const expanded = openRow === row.id;
                  return (
                    <li key={row.id}>
                      <button
                        type="button"
                        aria-expanded={expanded}
                        onClick={() => setOpenRow(expanded ? null : row.id)}
                        className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-app-surface-soft"
                      >
                        <span className="flex-1">{row.label}</span>
                        {currentSwatch && <span className="h-3 w-3 flex-shrink-0 rounded-full border border-app-border" style={{ backgroundColor: currentSwatch }} />}
                        <span
                          className={`max-w-32 truncate font-mono text-xs ${!row.class ? 'text-app-muted' : row.kind === 'color' && !row.isToken ? 'text-app-primary underline decoration-dotted underline-offset-2' : 'text-app-primary'}`}
                          title={row.class ? `${row.class}${row.kind === 'color' && !row.isToken ? ': not one of your tokens' : ''}` : undefined}
                        >
                          {row.class ? row.value : 'none'}
                        </span>
                        <ChevronDown size={12} className={`flex-shrink-0 text-app-muted ${expanded ? 'rotate-180' : ''}`} />
                      </button>
                      {expanded && (
                        <div role="group" aria-label={`${row.label} choices`} className="flex flex-wrap gap-1 px-2 pb-2 pt-1">
                          {choices.length === 0 && <p className="leading-relaxed text-app-muted">Klose found no colour tokens in this repo.</p>}
                          {choices.map((choice) => {
                            const to = classFor(row, choice);
                            return (
                              <button
                                key={choice.utility}
                                type="button"
                                aria-pressed={to === row.class}
                                title={choice.token ? `${to} · ${choice.token}` : to}
                                onClick={() => change(row, to)}
                                className={`flex min-w-6 items-center justify-center gap-1.5 rounded-md border px-1.5 py-1 font-mono text-xs ${
                                  to === row.class ? 'border-app-primary bg-app-primary text-app-surface-elevated' : 'border-app-border text-app-primary hover:border-app-border-strong'
                                }`}
                              >
                                {choice.swatch && <span className="h-3 w-3 rounded-full border border-app-border" style={{ backgroundColor: choice.swatch }} />}
                                {choice.label}
                              </button>
                            );
                          })}
                          {row.class && (
                            <button type="button" onClick={() => change(row, null)} className="rounded-md border border-dashed border-app-border px-1.5 py-1 text-xs text-app-muted hover:text-app-primary">
                              Remove
                            </button>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </>
      )}
    </div>
  );
}
