import React, { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Crosshair, FileCode2, MessageSquare, Sparkles } from 'lucide-react';
import { ComponentNode, LintResult, PinPosition, SelectedElementInfo, StyleTarget } from '../../types';
import { RESIZE_HANDLE_HIT_SIZE, RESIZE_HANDLE_SIZE } from '../../constants';
import { copyImageToClipboard, downloadDataUrl, screenshotFileName } from '../../services/exportService';
import Preview, { PreviewHandle } from '../Runtime/Preview';
import LivePreview from '../Runtime/LivePreview';
import CodeView from './CodeView';
import { SketchSizePanel, SketchToolbar } from './SketchToolbar';
import { CommentPins, DRAFT_PIN_ID, SketchWidePins } from './CommentPins';
import { FlowApproval, FlowChip } from './FlowApproval';
import { openComments } from '../../lib/feedback.js';
import { MAX_SNAPSHOT_CHARS } from '../../server/storeCore.js';
import { harnessAddress } from '../../server/harnessCore.js';
import { acceptSketch, getHarness, HARNESS_AVAILABLE, HarnessInfo } from '../../services/harnessService';
import { repoImports } from '../../lib/sketchImports.js';
import RealOnlyNotice from './RealOnlyNotice';

// Its own chunk: it brings a parser, and most sessions never open it.
const StylePanel = lazy(() => import('./StylePanel'));
/** The id the preview reports the element being styled under. */
const STYLE_PIN_ID = 'style';

/** A bridged live card refreshes its fallback snapshot at most this often (per card, per page session). */
const SNAPSHOT_MIN_INTERVAL_MS = 3 * 60 * 1000;
/** Let the page paint before the screenshot is taken. */
const SNAPSHOT_SETTLE_MS = 800;
/** Delays between re-reads of the harness registry for a built card that isn't in it yet. */
const RETRY_DELAYS_MS = [400, 1200, 3000];
const lastSnapshotAt = new Map<string, number>();

const BRIDGE_HINT =
  'To comment on an element in this page, add <script src="http://localhost:<klose-port>/klose-bridge.js"></script> to it. Until then, comments attach to the whole card.';

interface SketchNodeProps {
  node: ComponentNode;
  isSelected: boolean;
  /** True while this sketch's preview is accepting element picks. */
  isTargeting?: boolean;
  /** Why it is: the toolbar's Comment button, or the comment composer having focus. */
  targetingReason?: 'pinned' | 'composer' | null;
  /** Canvas zoom, so handles, pins and the toolbar keep a constant on-screen size. */
  zoom: number;
  /** True while a drag/resize/pan is in progress anywhere on the canvas. */
  isGesturing?: boolean;
  /** True while this node in particular is being resized. */
  isResizing?: boolean;
  /** The element picked for the comment being written, when this sketch is selected. */
  draftElement?: SelectedElementInfo | null;
  /** The comment highlighted from its pin or from the feedback tray. */
  activeCommentId?: string | null;
  /** Show the active comment as a popup by its pin (the feedback tray is collapsed). */
  showThread?: boolean;
  onSelect: (id: string, e: React.MouseEvent) => void;
  onDelete: (id: string) => void;
  onDuplicate: (id: string) => void;
  onDragStart: (id: string, e: React.PointerEvent) => void;
  onResizeStart: (id: string, handle: string, e: React.PointerEvent) => void;
  onInspectElement?: (info: SelectedElementInfo) => void;
  /** The toolbar's Comment button: start picking an element for a new comment. */
  onComment?: (id: string) => void;
  /** Resize this node so the preview fits exactly, with sizes already in canvas units. */
  onFitToContent?: (id: string, width: number, height: number) => void;
  onUpdate: (id: string, updates: Partial<ComponentNode>) => void;
  /** Screen pixels from the frame's left edge to what floats over the canvas on the right. */
  toolbarRoom?: number;
  /** True while an element of this sketch is being restyled (StylePanel). */
  styling?: boolean;
  /** Where the style panel is drawn: the feedback tray's column, clear of the sketches. */
  styleDock?: HTMLElement | null;
  onToggleStyle: () => void;
  onStopStyle: () => void;
  /** Enter or Space on the focused frame. */
  onKeyboardSelect: (id: string) => void;
  /** The style panel rewrote the sketch's code. */
  onStyleCode: (id: string, code: string) => void;
  onResize: (id: string, size: { width?: number; height?: number }) => void;
  onPinClick: (nodeId: string, commentId: string) => void;
  onOpenInTray: () => void;
  onDeleteComment: (nodeId: string, commentId: string) => void;
  /** Set for a few seconds after the agent changed this sketch, e.g. "Updated by agent". */
  agentBadge?: string | null;
  /** Whether the server has a TYPESAFE_API_KEY (Jev). */
  jevAvailable?: boolean;
  onClassify?: (id: string) => Promise<void>;
  onLint?: (id: string) => Promise<LintResult>;
}

const HANDLES: { key: string; left: string; top: string; cursor: string; label: string }[] = [
  { key: 'nw', left: '0%', top: '0%', cursor: 'nwse-resize', label: 'top left' },
  { key: 'n', left: '50%', top: '0%', cursor: 'ns-resize', label: 'top' },
  { key: 'ne', left: '100%', top: '0%', cursor: 'nesw-resize', label: 'top right' },
  { key: 'e', left: '100%', top: '50%', cursor: 'ew-resize', label: 'right' },
  { key: 'se', left: '100%', top: '100%', cursor: 'nwse-resize', label: 'bottom right' },
  { key: 's', left: '50%', top: '100%', cursor: 'ns-resize', label: 'bottom' },
  { key: 'sw', left: '0%', top: '100%', cursor: 'nesw-resize', label: 'bottom left' },
  { key: 'w', left: '0%', top: '50%', cursor: 'ew-resize', label: 'left' },
];

type CaptureState = 'idle' | 'working' | 'done' | 'error';

/** What an undrawn sketch should be, written where it will appear. The agent reads it. */
const DescribeSketch: React.FC<{ node: ComponentNode; onUpdate: SketchNodeProps['onUpdate'] }> = ({ node, onUpdate }) => {
  const [text, setText] = useState(node.description || '');
  const save = () => {
    if (text !== (node.description || '')) onUpdate(node.id, { description: text });
  };
  return (
    <textarea
      aria-label="What should this sketch be?"
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={save}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      placeholder="What should this be? Describe it here, then ask your agent to draw it."
      className="h-full w-full resize-none rounded-lg border border-app-border bg-app-surface px-2.5 py-2 text-[13px] leading-relaxed text-app-primary outline-none placeholder:text-app-muted focus:border-blue-500"
    />
  );
};

const SketchNode: React.FC<SketchNodeProps> = ({
  node,
  isSelected,
  isTargeting = false,
  targetingReason = null,
  zoom,
  isGesturing = false,
  isResizing = false,
  draftElement = null,
  activeCommentId = null,
  showThread = false,
  onSelect,
  onDelete,
  onDuplicate,
  onDragStart,
  onResizeStart,
  onInspectElement,
  onComment,
  onFitToContent,
  onUpdate,
  toolbarRoom,
  styling = false,
  styleDock = null,
  onToggleStyle,
  onStopStyle,
  onKeyboardSelect,
  onStyleCode,
  onResize,
  onPinClick,
  onOpenInTray,
  onDeleteComment,
  agentBadge = null,
  jevAvailable = false,
  onClassify,
  onLint,
}) => {
  const isBuilt = node.status === 'built';
  const classification = node.classification;
  const overlaps = classification?.overlaps || [];
  // Resolved comments are history: no pins, not counted. Numbers match the tray's.
  const comments = useMemo(() => openComments(node.comments), [node.comments]);
  const commentCount = comments.length;
  const [bridged, setBridged] = useState(false);
  // A live card can pick elements, pin comments and take screenshots once its
  // page has loaded klose-bridge.js; until then it is a plain frame.
  // A built card whose component is in the repo's harness registry can be drawn
  // as the real thing, through the dev server. So can a sketch, once Klose has
  // written its code into the repo for the bundler (server/harness.js): it then
  // renders with its real imports. Fallback order: that frame, its snapshot,
  // the sandboxed `code`, the placeholder.
  const [harness, setHarness] = useState<HarnessInfo | null>(null);
  const [showSketch, setShowSketch] = useState(false);
  const hasCode = !!node.code;
  // In a Next.js repo each version of a sketch is checked before it gets a page
  // (server/nextApp.js), so new code is a new question.
  const checkedCode = harness?.config?.framework === 'next' && node.status !== 'built' ? node.code : undefined;
  const askedAbout = useRef(checkedCode);
  useEffect(() => {
    if (node.url || (node.status !== 'built' && !hasCode)) return;
    const changed = askedAbout.current !== undefined && askedAbout.current !== checkedCode;
    askedAbout.current = checkedCode;
    let live = true;
    let timer: number | undefined;
    // The registry is rewritten by the server just after a card turns built, and
    // the answer may be cached from before that: ask again, a few times, until
    // the component shows up (or the repo has no harness at all).
    const load = (attempt: number) =>
      getHarness(changed || attempt > 0).then((info) => {
        if (!live) return;
        setHarness(info);
        // A sketch that is waiting to be accepted, or a repo that keeps sketches
        // in the sandbox, will not turn up however often we ask.
        const expected = node.status === 'built' || (info.sketches !== 'sandbox' && !info.pendingSketches?.includes(node.id));
        const listed = !info.config || !expected || harnessAddress(info.config, node, info.registry);
        if (!listed && attempt < RETRY_DELAYS_MS.length) timer = window.setTimeout(() => load(attempt + 1), RETRY_DELAYS_MS[attempt]);
      });
    load(0);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [node.id, node.status, node.url, node.builtFilePath, node.exportName, hasCode, checkedCode]);
  const harnessUrl = !node.url && harness ? harnessAddress(harness.config, node, harness.registry) : null;
  const frameUrl = node.url || (harnessUrl && !showSketch ? harnessUrl : null);
  // Code that imports the repo's own modules can't run in the sandbox at all:
  // say so there, instead of showing the sandbox's "unsupported import" error.
  const needs = useMemo(() => repoImports(node.code), [node.code]);
  const pending = !isBuilt && !!harness?.pendingSketches?.includes(node.id);
  const [accepting, setAccepting] = useState(false);
  const handleAccept = () => {
    setAccepting(true);
    acceptSketch(node.id)
      .then(setHarness, () => {})
      .finally(() => setAccepting(false));
  };
  const realOnly = needs.length ? (
    <RealOnlyNotice
      imports={needs}
      snapshot={node.snapshot}
      pending={pending}
      accepting={accepting}
      onAccept={handleAccept}
      problem={harness?.blockedCards?.[node.id]}
      devServer={HARNESS_AVAILABLE() ? harness?.config?.devServer : undefined}
      nextToRepo={HARNESS_AVAILABLE()}
    />
  ) : null;
  const hasPreview = (!!node.code && (!realOnly || !!frameUrl)) || (!!frameUrl && bridged);

  const previewRef = useRef<PreviewHandle>(null);
  const fallbackRef = useRef<PreviewHandle>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  const contentSizeRef = useRef<{ width: number; height: number } | null>(null);
  const [showCode, setShowCode] = useState(false);
  const [capture, setCapture] = useState<CaptureState>('idle');
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [canFit, setCanFit] = useState(false);
  const [headerHeight, setHeaderHeight] = useState(41);
  const [pinPositions, setPinPositions] = useState<PinPosition[]>([]);

  // Pins sit below the header, so its height is tracked rather than read once:
  // fonts and the preview's own layout can change it after the first paint.
  useLayoutEffect(() => {
    const header = headerRef.current;
    if (!header) return;
    const measure = () => setHeaderHeight(header.offsetHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    return () => observer.disconnect();
  }, []);

  // Restyling an element by hand (StylePanel). A built card shows its real file,
  // and a live card its page: neither is drawn from this sketch's code.
  const canStyle = !!node.code && !node.url && !isBuilt;
  const [stylePick, setStylePick] = useState<{ targets: StyleTarget[]; index: number } | null>(null);
  const styledElement = styling && stylePick ? stylePick.targets[stylePick.index] : null;
  const frameRef = useRef<HTMLDivElement>(null);
  const onStopStyleRef = useRef(onStopStyle);
  onStopStyleRef.current = onStopStyle;
  const stopStyling = useCallback(() => onStopStyleRef.current(), []);
  /** Closed from its own panel: the keyboard goes back to the button that opened it. */
  const closeStyle = () => {
    stopStyling();
    frameRef.current?.querySelector<HTMLElement>('[data-style-button]')?.focus();
  };
  const dropStylePick = useCallback(() => setStylePick(null), []);
  // Starting a comment takes the next click back.
  useEffect(() => {
    if (styling && (!isSelected || !canStyle || isTargeting)) stopStyling();
  }, [styling, isSelected, canStyle, isTargeting, stopStyling]);
  useEffect(() => {
    if (styling) setShowCode(false);
    else setStylePick(null);
  }, [styling]);
  const isPicking = isTargeting || styling;
  const handleElementSelect = (info: SelectedElementInfo, targets: StyleTarget[]) => {
    if (!styling) onInspectElement?.(info);
    else if (targets.length) setStylePick({ targets, index: 0 });
  };
  const pickHint = styling
    ? styledElement
      ? `Styling <${styledElement.tagName}>: click another element to switch`
      : 'Click an element to style it'
    : targetingReason === 'pinned'
      ? 'Click an element to comment on it (Esc to stop)'
      : draftElement
        ? `Attached to <${draftElement.tagName}>: click another element to switch`
        : 'Writing a comment: click an element to attach it';

  const handleContentSize = useCallback((size: { width: number; height: number }) => {
    contentSizeRef.current = size;
    setCanFit(size.width > 0 && size.height > 0);
  }, []);

  // Pins are only drawn on the selected sketch, so only it asks the sandbox
  // where its commented elements are.
  const pinTargets = useMemo(() => {
    if (!isSelected) return [];
    const targets = comments
      .filter((c) => c.element)
      .map((c) => ({ id: c.id, element: c.element as SelectedElementInfo }));
    if (draftElement) targets.push({ id: DRAFT_PIN_ID, element: draftElement });
    if (styledElement) targets.push({ id: STYLE_PIN_ID, element: styledElement });
    return targets;
  }, [isSelected, comments, draftElement, styledElement]);

  // When a bridged page has loaded, keep the fallback image current so the card
  // still shows something real once the dev server is stopped. Once per load,
  // and not again within a few minutes (reloads while editing would otherwise
  // rewrite the project every time).
  const nodeIdRef = useRef(node.id);
  nodeIdRef.current = node.id;
  const snapshotRef = useRef(node.snapshot);
  snapshotRef.current = node.snapshot;
  const onUpdateRef = useRef(onUpdate);
  onUpdateRef.current = onUpdate;
  const handleBridgeReady = useCallback(() => {
    const id = nodeIdRef.current;
    const now = Date.now();
    if (now - (lastSnapshotAt.get(id) ?? 0) < SNAPSHOT_MIN_INTERVAL_MS) return;
    lastSnapshotAt.set(id, now);
    window.setTimeout(async () => {
      try {
        const dataUrl = await previewRef.current?.capture({ scale: 1 });
        if (!dataUrl || !dataUrl.startsWith('data:image/png;base64,') || dataUrl.length > MAX_SNAPSHOT_CHARS) return;
        if (dataUrl === snapshotRef.current) return;
        onUpdateRef.current(id, { snapshot: dataUrl });
      } catch {
        // The page went away or can't be drawn: the old snapshot stays.
      }
    }, SNAPSHOT_SETTLE_MS);
  }, []);

  const handleFit = () => {
    const size = contentSizeRef.current;
    if (!size || !onFitToContent) return;
    // Borders are 1px a side; the header sits above the preview area.
    const chrome = headerRef.current?.offsetHeight ?? 0;
    onFitToContent(node.id, size.width + 2, size.height + chrome + 2);
  };

  // Screenshots are taken inside the sandbox (the parent cannot read a
  // cross-origin frame), so this is always an async round-trip.
  const handleScreenshot = async (toClipboard: boolean) => {
    if (!previewRef.current || capture === 'working') return;
    setCapture('working');
    setCaptureError(null);
    try {
      const dataUrl = await previewRef.current.capture({ scale: 2 });
      if (toClipboard) await copyImageToClipboard(dataUrl);
      else downloadDataUrl(dataUrl, screenshotFileName(node.name || 'sketch'));
      setCapture('done');
      setTimeout(() => setCapture('idle'), 1500);
    } catch (err) {
      setCapture('error');
      setCaptureError(err instanceof Error ? err.message : 'Screenshot failed');
      setTimeout(() => setCapture('idle'), 4000);
    }
  };

  const handleSize = RESIZE_HANDLE_SIZE / zoom;
  const hitSize = RESIZE_HANDLE_HIT_SIZE / zoom;
  const styledPosition = styledElement ? pinPositions.find((p) => p.id === STYLE_PIN_ID && p.found) : undefined;
  // Zoomed far out, full-size controls would bury the sketch they belong to.
  const roomForControls = Math.min(node.width, node.height) * zoom >= 120;
  const showPins = isSelected && hasPreview && !showCode && !isGesturing;

  return (
    <div
      ref={frameRef}
      data-node-id={node.id}
      role="group"
      tabIndex={0}
      aria-label={`${node.name || 'Untitled sketch'}, ${isBuilt ? 'built' : 'sketch'}${isSelected ? ', selected' : ''}`}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
        e.preventDefault();
        onKeyboardSelect(node.id);
      }}
      className={`absolute flex flex-col rounded-2xl border bg-app-surface-elevated shadow-lg outline-none transition-colors focus-visible:ring-4 focus-visible:ring-blue-400 ${
        isPicking
          ? 'border-blue-500 ring-2 ring-blue-500/40'
          : isSelected
            ? 'border-blue-500 ring-2 ring-blue-500/30'
            : agentBadge
              ? 'border-violet-400 ring-4 ring-violet-400/30'
              : node.step && node.approval?.status === 'approved'
                ? 'border-emerald-400/70 ring-2 ring-emerald-400/25'
                : 'border-app-border hover:border-app-border-strong'
      }`}
      style={{ left: node.x, top: node.y, width: node.width, height: node.height }}
      onPointerDown={(e) => {
        e.stopPropagation();
        // Toolbar buttons, pins and the code panel handle their own pointers;
        // only a primary press on the frame itself starts a drag.
        if (e.button !== 0 || (e.target as HTMLElement).closest('button')) return;
        onDragStart(node.id, e);
      }}
      onClick={(e) => onSelect(node.id, e)}
    >
      {isSelected && !isGesturing && (
        <SketchToolbar
          node={node}
          zoom={zoom}
          room={toolbarRoom}
          hasPreview={hasPreview}
          pickUnavailable={frameUrl && !bridged ? BRIDGE_HINT : undefined}
          showCode={showCode}
          capture={capture}
          onToggleCode={() => setShowCode((v) => !v)}
          onComment={() => {
            setShowCode(false);
            onComment?.(node.id);
          }}
          commenting={targetingReason === 'pinned'}
          canShowCode={!!node.code}
          onStyle={canStyle ? onToggleStyle : undefined}
          styling={styling}
          onScreenshot={handleScreenshot}
          onDuplicate={() => onDuplicate(node.id)}
          onDelete={() => onDelete(node.id)}
          onUpdate={onUpdate}
          jevAvailable={jevAvailable}
          onClassify={onClassify ? () => onClassify(node.id) : undefined}
          onLint={onLint ? () => onLint(node.id) : undefined}
        />
      )}
      {isSelected && !isGesturing && roomForControls && (
        <SketchSizePanel node={node} zoom={zoom} onResize={onResize} onFit={hasPreview ? handleFit : undefined} canFit={canFit} />
      )}

      {styling && isSelected && node.code && styleDock && createPortal(
        // React sends events up through the sketch, not the dock: keep them out of its drag and select.
        <div
          className="pointer-events-auto flex max-h-full min-h-0 flex-col"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          <Suspense fallback={null}>
            <StylePanel
              name={node.name || 'Untitled sketch'}
              code={node.code}
              targets={stylePick?.targets ?? null}
              index={stylePick?.index ?? 0}
              onIndexChange={(index) => setStylePick((pick) => pick && { ...pick, index })}
              onChange={(code) => onStyleCode(node.id, code)}
              onComment={(element) => {
                stopStyling();
                onInspectElement?.(element);
              }}
              onStale={dropStylePick}
              onClose={closeStyle}
            />
          </Suspense>
        </div>,
        styleDock
      )}

      {/* The toolbar takes this spot on the selected sketch. */}
      {agentBadge && !isSelected && (
        <div
          className="pointer-events-none absolute left-3 flex items-center gap-1.5 rounded-full bg-violet-600 px-2.5 py-0.5 text-[11px] font-semibold text-violet-50 shadow-lg animate-in fade-in duration-200"
          style={{ bottom: '100%', marginBottom: 8 / zoom, transform: `scale(${1 / zoom})`, transformOrigin: '0 100%' }}
          role="status"
        >
          {agentBadge}
        </div>
      )}
      <div ref={headerRef} className="flex items-center gap-2 border-b border-app-border px-4 py-2.5">
        <span
          className={`flex-shrink-0 rounded-md px-1.5 py-px text-[11px] font-semibold uppercase tracking-wide ${
            isBuilt ? 'bg-emerald-400/15 text-emerald-300' : 'bg-amber-400/15 text-amber-300'
          }`}
        >
          {isBuilt ? 'Built' : 'Sketch'}
        </span>
        <FlowChip node={node} />
        <span className="flex-shrink-0 truncate text-sm font-semibold text-app-primary" style={{ maxWidth: '60%' }}>
          {node.name || 'Untitled sketch'}
        </span>
        {classification && (
          <span
            className="flex flex-shrink-0 items-center gap-1 rounded-md bg-violet-400/10 px-1.5 py-px text-[11px] font-medium text-violet-300"
            title={`Jev: ${classification.role} · ${classification.kind}${classification.roleConfidence != null ? ` (${Math.round(classification.roleConfidence * 100)}% sure of the role)` : ''}`}
          >
            <Sparkles size={10} aria-hidden="true" />
            {classification.role} · {classification.kind}
          </span>
        )}
        {overlaps.length > 0 && (
          <span
            className="flex-shrink-0 truncate rounded-md bg-amber-400/15 px-1.5 py-px text-[11px] font-medium text-amber-300"
            style={{ maxWidth: 140 }}
            title={`Looks like a second ${classification?.kind} primitive. The repo already has: ${overlaps.map((o) => `${o.name} (${o.file})`).join(', ')}`}
          >
            ≈ {overlaps[0].name}{overlaps.length > 1 ? ` +${overlaps.length - 1}` : ''}
          </span>
        )}
        {/* A flow frame (one with `step`) shows its state in its own step chip. */}
        {(node.route || (node.state && !node.step)) && (
          <span
            className="flex-shrink-0 truncate rounded-md bg-sky-400/15 px-1.5 py-px font-mono text-[11px] font-medium text-sky-300"
            style={{ maxWidth: 200 }}
            title={[node.route && `Route ${node.route}`, node.state && `State: ${node.state}`].filter(Boolean).join(' · ')}
          >
            {[node.route, !node.step && node.state].filter(Boolean).join(' · ')}
          </span>
        )}
        {/* The built path lives in the header, so it never covers the preview. */}
        <span className="flex min-w-0 flex-1 items-center gap-1 font-mono text-xs text-emerald-300" title={node.builtFilePath}>
          {isBuilt && node.builtFilePath && (
            <>
              <FileCode2 size={12} className="flex-shrink-0" />
              <span className="truncate">{node.builtFilePath}</span>
            </>
          )}
        </span>
        {harnessUrl && node.code && (
          <div role="group" aria-label={isBuilt ? 'Show the real component or the sketch' : 'Draw this sketch with your bundler or in the sandbox'} className="flex flex-shrink-0 overflow-hidden rounded-md border border-app-border text-[11px] font-medium">
            {[false, true].map((sketch) => (
              <button
                key={String(sketch)}
                type="button"
                aria-pressed={showSketch === sketch}
                onClick={() => setShowSketch(sketch)}
                className={`px-1.5 py-px ${showSketch === sketch ? 'bg-app-surface-muted/20 text-app-primary' : 'text-app-secondary hover:text-app-primary'}`}
              >
                {sketch ? (isBuilt ? 'Sketch' : 'Sandbox') : 'Real'}
              </button>
            ))}
          </div>
        )}
        {pending && !realOnly && (
          <button
            type="button"
            disabled={accepting}
            onClick={handleAccept}
            className="flex-shrink-0 rounded-md border border-app-border px-1.5 py-px text-[11px] font-medium text-app-secondary hover:text-app-primary disabled:opacity-60"
            title="This sketch's code did not come from this machine, so it is only drawn in the sandbox. Accepting writes it into your repo and runs it in your app, through your dev server: read the code first."
          >
            Run in my app
          </button>
        )}
        <FlowApproval node={node} onUpdate={onUpdate} />
        {commentCount > 0 && (
          <span
            className="flex flex-shrink-0 items-center gap-1 rounded-full bg-app-surface-muted/10 px-1.5 py-0.5 text-[11px] font-medium text-app-secondary"
            title={`${commentCount} open comment${commentCount === 1 ? '' : 's'}`}
          >
            <MessageSquare size={11} /> {commentCount}
          </span>
        )}
      </div>
      {frameUrl ? (
        // A live card: the page runs in its own frame. Element targeting, pins
        // and screenshots need the page to load klose-bridge.js; without it,
        // comments attach to the whole card.
        <div className="relative flex-1 overflow-hidden rounded-b-2xl" style={{ background: 'rgb(var(--app-surface))' }}>
          <LivePreview
            ref={previewRef}
            url={frameUrl}
            snapshot={node.snapshot}
            fallbackHandle={fallbackRef}
            fallback={
              harnessUrl && node.code && realOnly ? (
                realOnly
              ) : harnessUrl && node.code ? (
                // The sandboxed restatement, wired like the ordinary sketch preview below.
                <Preview
                  ref={fallbackRef}
                  code={node.code}
                  exportName={node.exportName}
                  interactive={(isSelected || isPicking) && !isGesturing}
                  isInspecting={isPicking}
                  onElementSelect={handleElementSelect}
                  onContentSize={handleContentSize}
                  pinTargets={pinTargets}
                  onPins={setPinPositions}
                />
              ) : undefined
            }
            title={node.name}
            interactive={(isSelected || isPicking) && !isGesturing}
            isInspecting={isPicking && bridged}
            onElementSelect={handleElementSelect}
            onContentSize={handleContentSize}
            pinTargets={pinTargets}
            onPins={setPinPositions}
            onBridgeChange={setBridged}
            onBridgeReady={handleBridgeReady}
          />
          {showCode && node.code && (
            <CodeView
              code={node.code}
              exportName={node.exportName}
              filePath={node.builtFilePath}
              onClose={() => setShowCode(false)}
            />
          )}
          {isPicking && bridged && !isGesturing && !showCode && (
            <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center gap-1.5 border-t border-blue-500/40 bg-app-surface-elevated/95 px-3 py-1.5 text-xs font-medium text-blue-300">
              <Crosshair size={12} className="flex-shrink-0" />
              {pickHint}
            </div>
          )}
          {captureError && (
            <div className="pointer-events-none absolute inset-x-2 bottom-2 rounded-lg border border-red-500/40 bg-app-surface-elevated/95 px-2 py-1 text-xs text-red-300 shadow">
              {captureError}
            </div>
          )}
        </div>
      ) : node.code ? (
        <div
          className="relative flex-1 overflow-hidden rounded-b-2xl"
          // Same surface the sandbox paints inside itself: while a resize is in
          // flight the iframe lags the frame by a paint, and matching colors
          // keeps that from flashing as a dark band.
          style={{ background: 'rgb(var(--app-surface))' }}
        >
          {realOnly || (
            <Preview
              ref={previewRef}
              code={node.code}
              exportName={node.exportName}
              // An interactive iframe eats the pointer events a gesture depends on,
              // so the preview only takes them when the canvas is idle.
              interactive={(isSelected || isPicking) && !isGesturing}
              isInspecting={isPicking}
              onElementSelect={handleElementSelect}
              onContentSize={handleContentSize}
              pinTargets={pinTargets}
              onPins={setPinPositions}
            />
          )}
          {showCode && (
            <CodeView
              code={node.code}
              exportName={node.exportName}
              filePath={node.builtFilePath}
              onClose={() => setShowCode(false)}
            />
          )}
          {isPicking && !showCode && (
            <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center gap-1.5 border-t border-blue-500/40 bg-app-surface-elevated/95 px-3 py-1.5 text-xs font-medium text-blue-300">
              <Crosshair size={12} className="flex-shrink-0" />
              {pickHint}
            </div>
          )}
          {captureError && (
            <div className="pointer-events-none absolute inset-x-2 bottom-2 rounded-lg border border-red-500/40 bg-app-surface-elevated/95 px-2 py-1 text-xs text-red-300 shadow">
              {captureError}
            </div>
          )}
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto px-4 py-3">
          {isSelected && !isBuilt ? (
            <DescribeSketch key={node.id} node={node} onUpdate={onUpdate} />
          ) : (
            <p className="whitespace-pre-wrap text-xs leading-relaxed text-app-secondary">
              {node.description || (isBuilt ? 'No description.' : 'Nothing drawn yet. Select this sketch to say what it should be.')}
            </p>
          )}
        </div>
      )}

      {showPins && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0" style={{ top: headerHeight }}>
          {styledPosition && (
            <div
              data-testid="style-outline"
              className="absolute rounded-sm border-blue-500"
              style={{ left: styledPosition.x, top: styledPosition.y, width: styledPosition.width, height: styledPosition.height, borderWidth: 1.5 / zoom }}
            />
          )}
          <div className="pointer-events-auto">
            <CommentPins
              comments={comments}
              positions={pinPositions}
              draftElement={draftElement}
              areaWidth={node.width - 2}
              areaHeight={node.height - headerHeight - 2}
              zoom={zoom}
              activeCommentId={activeCommentId}
              showThread={showThread}
              onPinClick={(commentId) => onPinClick(node.id, commentId)}
              onOpenInTray={onOpenInTray}
              onDeleteComment={(commentId) => onDeleteComment(node.id, commentId)}
            />
          </div>
        </div>
      )}
      {isSelected && !isGesturing && (
        <SketchWidePins
          comments={comments}
          zoom={zoom}
          activeCommentId={activeCommentId}
          onPinClick={(commentId) => onPinClick(node.id, commentId)}
        />
      )}

      {/* Live size readout, so a resize can hit an exact number instead of being eyeballed. */}
      {isResizing && (
        <div
          className="pointer-events-none absolute left-1/2 -translate-x-1/2 rounded-md border border-app-border bg-app-surface-elevated px-2 py-0.5 font-mono text-app-secondary shadow"
          style={{ top: `calc(100% + ${8 / zoom}px)`, fontSize: 11 / zoom, borderWidth: 1 / zoom }}
        >
          {Math.round(node.width)} × {Math.round(node.height)}
        </div>
      )}

      {isSelected &&
        HANDLES.filter((h) => roomForControls || h.key === 'se').map((h) => (
          <div
            key={h.key}
            role="presentation"
            aria-label={`Resize ${h.label}`}
            className="absolute z-10 flex items-center justify-center"
            style={{
              left: h.left,
              top: h.top,
              width: hitSize,
              height: hitSize,
              transform: 'translate(-50%, -50%)',
              cursor: h.cursor,
              touchAction: 'none',
            }}
            onPointerDown={(e) => { e.stopPropagation(); onResizeStart(node.id, h.key, e); }}
          >
            <div
              className="rounded-full bg-app-surface-elevated"
              style={{
                width: handleSize,
                height: handleSize,
                border: `${Math.max(1, 2 / zoom)}px solid rgb(59 130 246)`,
              }}
            />
          </div>
        ))}
    </div>
  );
};

export default SketchNode;
