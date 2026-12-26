import React, { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AlertTriangle, Camera, Check, Code2, Copy, Eye, FileText, Layers, Loader2, MoreHorizontal, Palette, RotateCcw, Scan, Sparkles, Trash2, Waypoints, X } from 'lucide-react';
import type { ComponentNode, LintResult } from '../../types';
import { MIN_NODE_HEIGHT, MIN_NODE_WIDTH, SIZE_PRESETS } from '../../constants';
import { buildLintText, findingLine } from '../../lib/lintText.js';
import { STATIC } from '../../lib/mode';

const ComponentReusePanel = lazy(() => import('./ComponentReusePanel'));

type CaptureState = 'idle' | 'working' | 'done' | 'error';

interface SketchToolbarProps {
  node: ComponentNode;
  zoom: number;
  /** Screen pixels it has before it would run under the comment list. */
  room?: number;
  hasPreview: boolean;
  showCode: boolean;
  capture: CaptureState;
  onToggleCode: () => void;
  /** Whether there is code behind the preview to look at. */
  canShowCode?: boolean;
  onScreenshot: (toClipboard: boolean) => void;
  /** Live pages: load the page again, from the address the card was made for. */
  onReload?: () => void;
  /** Live pages: record what is done in it as a flow. */
  onRecord?: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onUpdate: (id: string, updates: Partial<ComponentNode>) => void;
  /** Whether the server has a TYPESAFE_API_KEY, so Jev can classify the sketch and suggest token replacements. */
  jevAvailable?: boolean;
  /** Ask Jev what this sketch is, and which repo primitives it looks like a copy of. */
  onClassify?: () => Promise<void>;
  /** Check the preview code's literal colours, radii and shadows against the repo's tokens. */
  onLint?: () => Promise<LintResult>;
}

/** Closes a popover when the pointer goes down anywhere outside it. */
function useDismiss(open: boolean, ref: React.RefObject<HTMLElement | null>, close: (byKey?: boolean) => void) {
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Close only the popover; the canvas would otherwise also deselect the sketch.
      e.stopPropagation();
      close(true);
    };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, ref, close]);
}

const Divider = () => <span className="mx-0.5 h-5 w-px bg-app-border" aria-hidden="true" />;

const SketchDetails: React.FC<{
  node: ComponentNode;
  onUpdate: SketchToolbarProps['onUpdate'];
}> = ({ node, onUpdate }) => {
  const [name, setName] = useState(node.name);
  const [description, setDescription] = useState(node.description);
  const [notes, setNotes] = useState(node.notes || '');

  const field = 'field text-sm';
  const label = 'text-[13px] font-semibold text-app-primary';

  return (
    <div className="flex w-80 max-w-full flex-col gap-3 p-3">
      <label className="flex flex-col gap-1.5">
        <span className={label}>Name</span>
        <input value={name} onChange={(e) => setName(e.target.value)} onBlur={() => onUpdate(node.id, { name })} placeholder="Untitled sketch" className={field} />
      </label>
      <label className="flex flex-col gap-1.5">
        <span className={label}>Description</span>
        <textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          onBlur={() => onUpdate(node.id, { description })}
          placeholder="What is this component? What does it show?"
          className={`${field} h-20 resize-none`}
        />
      </label>
      <label className="flex flex-col gap-1.5">
        <span className={label}>Notes for the agent</span>
        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          onBlur={() => onUpdate(node.id, { notes })}
          placeholder="States, interactions, data it needs, edge cases..."
          className={`${field} h-20 resize-none`}
        />
      </label>
      {node.classification && (
        <p className="text-xs leading-relaxed text-app-muted">
          Jev: <span className="text-app-secondary">{node.classification.role} · {node.classification.kind}</span>
          {node.classification.overlaps && node.classification.overlaps.length > 0 && (
            <>
              {' '}· looks like a second {node.classification.kind} primitive next to{' '}
              {node.classification.overlaps.map((o, i) => (
                <React.Fragment key={o.id}>
                  {i > 0 && ', '}
                  <span className="font-mono font-semibold text-app-primary" title={o.file}>{o.name}</span>
                </React.Fragment>
              ))}
            </>
          )}
        </p>
      )}
      <p className="text-xs leading-relaxed text-app-muted">
        {node.status === 'built' && node.builtFilePath
          ? <>Built at <span className="break-all font-mono text-app-secondary">{node.builtFilePath}</span></>
          : <>Happy with it? Ask your agent to build this sketch. It turns green here once the real file exists.</>}
      </p>
    </div>
  );
};

const KIND_WORDS: Record<string, string> = { color: 'Colours', radius: 'Corners', shadow: 'Shadows', text: 'Text sizes', font: 'Fonts', spacing: 'Spacing' };

/** The findings nobody has judged yet, by what they set: one line says it for all of them. */
function byKind(findings: LintResult['findings']) {
  const groups = new Map<string, LintResult['findings']>();
  for (const f of findings) if (!f.verdict) groups.set(f.namespace, [...(groups.get(f.namespace) || []), f]);
  return [...groups];
}

const VERDICT_CLASS: Record<string, string> = {
  replace: 'text-app-primary font-semibold',
  maybe: 'text-app-primary',
  keep: 'text-app-muted',
};

/**
 * The sketch's token check: which literal colours, radii and shadows its
 * preview uses where the repo has a token, and (with Jev) what to use
 * instead. Runs when opened; "Copy for agent" hands the list to the agent.
 */
const SketchLintPanel: React.FC<{ node: ComponentNode; jevAvailable: boolean; onLint: () => Promise<LintResult>; onClose: () => void }> = ({ node, jevAvailable, onLint, onClose }) => {
  const [result, setResult] = useState<LintResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setResult(null);
    setError(null);
    onLint()
      .then((r) => { if (!cancelled) setResult(r); })
      .catch((err: unknown) => { if (!cancelled) setError(err instanceof Error ? err.message : 'The check failed'); });
    return () => { cancelled = true; };
    // Re-run only when the code changes, not on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [node.id, node.code]);

  const copy = async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(buildLintText(result));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error('Copy to clipboard failed:', err);
    }
  };

  const tokenLine = result ? Object.entries(result.tokens).map(([k, n]) => `${n} ${k}`).join(', ') : '';
  return (
    <div role="dialog" aria-label="Token check" className="flex w-96 max-w-full flex-col gap-2 p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[15px] font-bold text-app-primary">Design tokens</span>
        <button type="button" onClick={onClose} className="grid h-6 w-6 place-items-center rounded text-app-muted hover:bg-app-surface-soft hover:text-app-primary" aria-label="Close token check">
          <X size={13} />
        </button>
      </div>
      {!result && !error && (
        <p className="flex items-center gap-2 py-2 text-xs text-app-muted"><Loader2 size={13} className="animate-spin" /> Checking{jevAvailable ? ' with Jev' : ''}…</p>
      )}
      {error && <p role="alert" className="flex items-start gap-1.5 text-[13px] font-medium text-app-primary"><AlertTriangle size={14} className="mt-0.5 flex-shrink-0" /> {error}</p>}
      {result && (
        <>
          <p className="text-sm leading-snug text-app-secondary">
            {result.findings.length === 0
              ? tokenLine ? `Nothing to change. Everything here uses this repo's tokens (${tokenLine}).` : 'Klose found no design tokens in this repo to check against.'
              : `${result.findings.length} style${result.findings.length === 1 ? " isn't" : "s aren't"} from this repo's tokens. Your agent can swap ${result.findings.length === 1 ? 'it' : 'them'} for the closest ones.`}
          </p>
          {result.findings.length > 0 && (
            <ul className="flex max-h-64 flex-col gap-1.5 overflow-y-auto text-[13px] leading-snug">
              {result.findings.filter((f) => f.verdict).map((f) => (
                <li key={f.class} className={`break-all font-mono text-xs ${VERDICT_CLASS[f.verdict || ''] || 'text-app-secondary'}`}>{findingLine(f)}</li>
              ))}
              {byKind(result.findings).map(([kind, found]) => (
                <li key={kind} className="py-0.5">
                  <span className="font-semibold text-app-primary">{KIND_WORDS[kind] || kind}</span>
                  <span className="text-app-muted"> · the repo has {found[0].candidates} of its own</span>
                  <span className="block font-mono text-xs leading-relaxed text-app-secondary">{found.map((f) => f.class).join('  ')}</span>
                </li>
              ))}
              {result.truncated && <li className="text-app-muted">… and more. Check again after fixing these.</li>}
            </ul>
          )}
          {result.jev.error && (
            <p className="flex items-start gap-1.5 text-[13px] leading-snug text-app-primary"><AlertTriangle size={13} className="mt-0.5 flex-shrink-0" /> Jev couldn't suggest replacements: {result.jev.error}</p>
          )}
          {result.findings.length > 0 && (
            <button type="button" onClick={copy} className="btn-primary">
              {copied ? <Check size={14} /> : <Copy size={14} />}
              {copied ? 'Copied' : 'Copy for agent'}
            </button>
          )}
          {!jevAvailable && result.findings.some((f) => f.candidates > 0) && (
            <p className="text-xs leading-relaxed text-app-muted">To see which token fits each one, set <code className="font-mono">TYPESAFE_API_KEY</code> before starting Klose.</p>
          )}
        </>
      )}
    </div>
  );
};

/** How tall that panel is on screen, for whether it has room beside a small sketch. */
export const SIZE_PANEL_HEIGHT = 256;

/**
 * The selected sketch's frame size, as its own small panel floating outside
 * the frame's top-left corner: W and H, the common sizes by name (the one
 * matching the frame is lit), and, for a sketch with a preview, fitting the
 * frame to it. Like the toolbar, it keeps a constant on-screen size whatever
 * the canvas zoom.
 */
export const SketchSizePanel: React.FC<{
  node: ComponentNode;
  zoom: number;
  onResize: (id: string, size: { width?: number; height?: number }) => void;
  /** Present when the sketch has a preview to fit to. */
  onFit?: () => void;
  /** False until the preview has reported the size it wants. */
  canFit?: boolean;
}> = ({ node, zoom, onResize, onFit, canFit = false }) => {
  // Free text while typed and only committed on blur or Enter, so a
  // half-typed "4" doesn't snap the frame to its minimum.
  const [width, setWidth] = useState(String(Math.round(node.width)));
  const [height, setHeight] = useState(String(Math.round(node.height)));
  useEffect(() => {
    setWidth(String(Math.round(node.width)));
    setHeight(String(Math.round(node.height)));
  }, [node.width, node.height]);

  const commit = (axis: 'width' | 'height', raw: string) => {
    const value = Number.parseInt(raw, 10);
    if (Number.isNaN(value)) {
      setWidth(String(Math.round(node.width)));
      setHeight(String(Math.round(node.height)));
      return;
    }
    onResize(node.id, { [axis]: value });
  };

  return (
    <div
      className="absolute right-full top-0 z-30 pr-2.5"
      style={{ transform: `scale(${1 / zoom})`, transformOrigin: '100% 0' }}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <div role="group" aria-label="Frame size" className="box flex w-[84px] flex-col gap-0.5 p-1">
        {(['width', 'height'] as const).map((axis) => (
          <label key={axis} className="flex min-h-7 items-center rounded-lg px-2 focus-within:bg-app-surface-soft hover:bg-app-surface-soft" title={axis === 'width' ? 'Frame width' : 'Frame height'}>
            <span className="text-xs font-semibold text-app-muted">{axis === 'width' ? 'W' : 'H'}</span>
            <input
              type="number"
              aria-label={axis === 'width' ? 'Frame width' : 'Frame height'}
              min={axis === 'width' ? MIN_NODE_WIDTH : MIN_NODE_HEIGHT}
              value={axis === 'width' ? width : height}
              onChange={(e) => (axis === 'width' ? setWidth : setHeight)(e.target.value)}
              onBlur={(e) => commit(axis, e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur();
              }}
              className="w-full min-w-0 rounded bg-transparent text-right text-[13px] font-medium tabular-nums text-app-primary [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
            />
          </label>
        ))}
        <span className="mx-2 my-0.5 h-px bg-app-border" aria-hidden="true" />
        {SIZE_PRESETS.map((preset) => {
          const active = Math.round(node.width) === preset.width && Math.round(node.height) === preset.height;
          return (
            <button
              key={preset.label}
              type="button"
              onClick={() => onResize(node.id, { width: preset.width, height: preset.height })}
              aria-pressed={active}
              aria-label={`${preset.label} size, ${preset.width} by ${preset.height}`}
              title={`${preset.label} · ${preset.width} × ${preset.height}`}
              className={`min-h-7 rounded-lg px-2 text-left text-[13px] font-semibold ${
                active ? 'bg-app-primary text-app-surface-elevated' : 'text-app-secondary hover:bg-app-surface-soft hover:text-app-primary'
              }`}
            >
              {preset.label}
            </button>
          );
        })}
        {onFit && (
          <>
            <span className="mx-2 my-0.5 h-px bg-app-border" aria-hidden="true" />
            <button
              type="button"
              onClick={onFit}
              disabled={!canFit}
              aria-label="Fit frame to preview"
              title="Make the frame just big enough for what is drawn in it"
              className="flex min-h-7 items-center gap-1.5 rounded-lg px-2 text-[13px] font-semibold text-app-secondary hover:bg-app-surface-soft hover:text-app-primary disabled:opacity-40"
            >
              <Scan size={14} aria-hidden="true" /> Fit
            </button>
          </>
        )}
      </div>
    </div>
  );
};

/**
 * Floating toolbar above the selected sketch: a screenshot, the code view, and
 * the rarer actions (name and notes, duplicate, delete) behind ⋯. The words go
 * when the sketch is too narrow on screen for them. Commenting and
 * styling are the canvas's own tools, in the bar at the bottom. Fitting the frame lives with the other sizing controls,
 * in the size panel. The status badge lives
 * on the frame's own header. Drawn at a constant on-screen size whatever the
 * canvas zoom.
 */
export const SketchToolbar: React.FC<SketchToolbarProps> = ({
  node,
  zoom,
  room,
  hasPreview,
  showCode,
  capture,
  onToggleCode,
  canShowCode = true,
  onScreenshot,
  onReload,
  onRecord,
  onDuplicate,
  onDelete,
  onUpdate,
  jevAvailable = false,
  onClassify,
  onLint,
}) => {
  const [open, setOpen] = useState<'details' | 'menu' | 'lint' | 'reuse' | null>(null);
  const [classifying, setClassifying] = useState(false);
  const canCheckReuse = !STATIC && !!node.code && !node.url && node.status !== 'built';
  const ref = useRef<HTMLDivElement>(null);
  // Wider than a narrow sketch, it grows to the left instead when the list is in
  // the way: at most until its right edge meets the sketch's.
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const now = ref.current?.offsetWidth ?? 0;
    if (now !== width) setWidth(now);
  });
  const shift = room === undefined ? 0 : Math.min(0, Math.max(room - width, node.width * zoom - width));
  const moreRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  useDismiss(open !== null, ref, (byKey) => {
    setOpen(null);
    if (byKey) moreRef.current?.focus();
  });
  // The keyboard goes where the popover opened, so it can be used without a mouse.
  useEffect(() => {
    if (open) popoverRef.current?.querySelector<HTMLElement>('button:not(:disabled), input, textarea')?.focus();
  }, [open]);
  const onMenuKey = (e: React.KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1, Home: 0, End: 0 }[e.key];
    if (step === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)')];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : (at + step + items.length) % items.length;
    items[next]?.focus();
  };
  useEffect(() => setOpen(null), [node.id]);

  // A popover opens over its own sketch, and the other way only when that would run off the side.
  const popover = (width: number) =>
    `box absolute top-full mt-1.5 max-w-[calc(100vw-48px)] ${room !== undefined && room < width && room < window.innerWidth - 48 ? 'right-0' : 'left-0'}`;
  const iconBtn = 'btn-icon !min-h-8 !w-8';
  const roomy = node.width * zoom >= 300;
  const wordBtn = roomy ? 'btn-quiet !min-h-8 !px-2.5 !text-sm' : iconBtn;
  const menuItem = 'flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left text-sm text-app-primary hover:bg-app-surface-soft disabled:opacity-40';

  return (
    <div
      ref={ref}
      className="absolute bottom-full left-0 z-40 w-max pb-2.5"
      style={{ transform: `translateX(${shift / zoom}px) scale(${1 / zoom})`, transformOrigin: '0 100%' }}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <div role="toolbar" aria-label={`${node.name || 'Untitled sketch'} actions`} className="box relative flex items-center gap-0.5 whitespace-nowrap p-1">
        {onRecord && (
          <button type="button" className="btn-quiet min-h-8 px-2.5 text-[15px]" onClick={onRecord} title="Click through your app; each screen becomes a card, in a row">
            <Waypoints size={15} aria-hidden="true" /> Record a flow
          </button>
        )}
        {onReload && (
          <button type="button" className={iconBtn} onClick={onReload} aria-label="Back to the start of this page" title="Load this page again, from where the card starts">
            <RotateCcw size={15} />
          </button>
        )}
        {hasPreview && (
          <>
            <button
              type="button"
              className={wordBtn}
              disabled={capture === 'working'}
              onClick={(e) => onScreenshot(e.altKey || e.shiftKey)}
              aria-label="Screenshot"
              title="Save a picture of this sketch (hold Alt to copy it instead)"
            >
              {capture === 'working' ? <Loader2 size={15} className="animate-spin" /> : capture === 'done' ? <Check size={15} /> : capture === 'error' ? <AlertTriangle size={15} /> : <Camera size={15} />}
              {roomy && (capture === 'error' ? 'Failed' : 'Screenshot')}
            </button>
            <Divider />
            {canShowCode && <button type="button" className={wordBtn} onClick={onToggleCode} aria-label={showCode ? 'Show live preview' : 'Show preview code'} title={showCode ? 'Back to the sketch' : 'See the code this sketch is drawn from'}>
              {showCode ? <Eye size={15} /> : <Code2 size={15} />}
              {roomy && (showCode ? 'Sketch' : 'Code')}
            </button>}
          </>
        )}
        <button ref={moreRef} type="button" className={`${iconBtn} ${open === 'menu' ? 'bg-app-surface-soft text-app-primary' : ''}`} aria-label="More actions" title="More actions" aria-haspopup="menu" aria-expanded={open === 'menu'} onClick={() => setOpen(open === 'menu' ? null : 'menu')}>
          <MoreHorizontal size={16} />
        </button>

        {open === 'menu' && (
          <div ref={popoverRef} role="menu" aria-label="More actions" onKeyDown={onMenuKey} className={`${popover(272)} flex w-[17rem] flex-col p-1`}>
            <button type="button" role="menuitem" className={menuItem} onClick={() => setOpen('details')}>
              <span className="flex items-center gap-2"><FileText size={14} /> Name and notes…</span>
            </button>
            {hasPreview && onLint && (
              <button type="button" role="menuitem" className={menuItem} onClick={() => setOpen('lint')} title="Finds colours, corners and shadows that aren't from this repo's design tokens">
                <span className="flex items-center gap-2"><Palette size={14} /> Check it uses your tokens…</span>
              </button>
            )}
            {canCheckReuse && (
              <button type="button" role="menuitem" className={menuItem} onClick={() => setOpen('reuse')} title="Finds things this sketch draws by hand that the repo already has">
                <span className="flex items-center gap-2"><Layers size={14} /> Find components to reuse…</span>
              </button>
            )}
            {jevAvailable && onClassify && (
              <button
                type="button"
                role="menuitem"
                className={menuItem}
                disabled={classifying}
                title="Ask Jev what this sketch is (role, kind) and whether the repo already has a primitive like it. Sends its name, description and notes."
                onClick={async () => {
                  setClassifying(true);
                  try {
                    await onClassify();
                  } finally {
                    setClassifying(false);
                    setOpen(null);
                  }
                }}
              >
                <span className="flex items-center gap-2">{classifying ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />} Classify with Jev</span>
              </button>
            )}
            <span className="my-1 h-px bg-app-border" />
            {hasPreview && (
              <button type="button" role="menuitem" className={menuItem} disabled={capture === 'working'} onClick={() => { onScreenshot(true); setOpen(null); }}>
                <span className="flex items-center gap-2"><Camera size={14} /> Copy as a picture</span>
              </button>
            )}
            <button type="button" role="menuitem" className={menuItem} onClick={() => { onDuplicate(); setOpen(null); }}>
              <span className="flex items-center gap-2"><Copy size={14} /> Duplicate</span>
            </button>
            <button type="button" role="menuitem" className={`${menuItem}`} onClick={() => { onDelete(); setOpen(null); }}>
              <span className="flex items-center gap-2"><Trash2 size={14} /> Delete</span>
              <span className="text-xs text-app-muted">⌫</span>
            </button>
          </div>
        )}

        {open === 'details' && (
          <div ref={popoverRef} role="dialog" aria-label="Sketch details" className={`${popover(320)} whitespace-normal`}>
            <SketchDetails key={node.id} node={node} onUpdate={onUpdate} />
          </div>
        )}
        {open === 'reuse' && canCheckReuse && (
          <div ref={popoverRef} className={`${popover(384)} whitespace-normal`}>
            <Suspense fallback={<p role="status" className="p-3 text-xs text-app-muted">Loading check…</p>}>
              <ComponentReusePanel code={node.code!} onClose={() => setOpen(null)} />
            </Suspense>
          </div>
        )}
        {open === 'lint' && onLint && (
          <div ref={popoverRef} className={`${popover(384)} whitespace-normal`}>
            <SketchLintPanel node={node} jevAvailable={jevAvailable} onLint={onLint} onClose={() => setOpen(null)} />
          </div>
        )}
      </div>
    </div>
  );
};
