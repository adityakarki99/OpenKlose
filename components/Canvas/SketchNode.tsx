import React, { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, FileCode2, Sparkles } from 'lucide-react';
import { Comment, ComponentNode, LintResult, PinPosition, SelectedElementInfo, StyleTarget } from '../../types';
import { RESIZE_HANDLE_HIT_SIZE, RESIZE_HANDLE_SIZE } from '../../constants';
import { copyImageToClipboard, downloadDataUrl, screenshotFileName } from '../../services/exportService';
import Preview, { PreviewHandle } from '../Runtime/Preview';
import LivePreview from '../Runtime/LivePreview';
import CodeView from './CodeView';
import { SketchSizePanel, SketchToolbar } from './SketchToolbar';
import { CommentPins, EdgePins } from './CommentPins';
import { CommentComposer, CommentThread } from './CommentSlip';
import { Rect, Slip, SlipView } from './Slip';
import type { Tool } from './ActionBar';
import { FlowApproval, FlowChip } from './FlowApproval';
import { PIN, edgePin } from '../../lib/pinLayout.js';
import { openComments } from '../../lib/feedback.js';
import { MAX_SNAPSHOT_CHARS } from '../../server/storeCore.js';
import { harnessAddress } from '../../server/harnessCore.js';
import { stageAddress } from '../../server/stageCore.js';
import { startStage, useStage } from '../../services/stageService';
import { acceptSketch, getHarness, HARNESS_AVAILABLE, HarnessInfo } from '../../services/harnessService';
import { repoImports } from '../../lib/sketchImports.js';
import RealOnlyNotice from './RealOnlyNotice';

// Its own chunk: it brings a parser, and most sessions never open it.
const StylePanel = lazy(() => import('./StylePanel'));
/** What the preview reports a picked element's place under. Another pick is another id, so an old place is never taken for the new one. */
const pickId = (use: 'comment' | 'style', element: SelectedElementInfo) => `${use}:${element.locator || element.path}`;

/** Whether an element can be restyled by hand: a built card shows its real file and a live card its page, neither drawn from this sketch's code. */
export const canStyleSketch = (node: ComponentNode) => !!node.code && !node.url && node.status !== 'built';

/** A bridged live card refreshes its fallback snapshot at most this often (per card, per page session). */
const SNAPSHOT_MIN_INTERVAL_MS = 3 * 60 * 1000;
/** Let the page paint before the screenshot is taken. */
const SNAPSHOT_SETTLE_MS = 800;
/** Delays between re-reads of the harness registry for a built card that isn't in it yet. */
const RETRY_DELAYS_MS = [400, 1200, 3000];
const lastSnapshotAt = new Map<string, number>();

const BRIDGE_HINT =
  'To comment on an element in this page, add <script src="http://localhost:<klose-port>/klose-bridge.js"></script> to it. Until then, comments attach to the whole card.';

const STAGE_HINT = 'To comment on an element in this page, let Klose run your app: open Pages in the bar below and start it. Until then, comments attach to the whole card.';

interface SketchNodeProps {
  node: ComponentNode;
  isSelected: boolean;
  /** The tool that is on: while one is, clicking an element in any preview picks it. */
  tool: Tool;
  /** Canvas zoom, so handles, pins and the toolbar keep a constant on-screen size. */
  zoom: number;
  /** True while a drag/resize/pan is in progress anywhere on the canvas. */
  isGesturing?: boolean;
  /** True while this node in particular is being resized. */
  isResizing?: boolean;
  /** True while a comment on this sketch is being written. */
  composing: boolean;
  /** The element that comment is about. */
  draftElement?: SelectedElementInfo | null;
  draft: string;
  onDraftChange: (id: string, text: string) => void;
  /** The comment opened from its pin or from the list. */
  activeComment?: Comment | null;
  /** Where on screen a slip may go. */
  slipView: SlipView;
  onSelect: (id: string, e: React.MouseEvent) => void;
  onDelete: (id: string) => void;
  onDuplicate: (id: string) => void;
  onDragStart: (id: string, e: React.PointerEvent) => void;
  onResizeStart: (id: string, handle: string, e: React.PointerEvent) => void;
  /** An element was clicked with a tool on. */
  onPick: (id: string, info: SelectedElementInfo | null) => void;
  onAddComment: (id: string, text: string, element: SelectedElementInfo | null) => void;
  onDetach: () => void;
  /** Close whatever slip is open on this sketch. */
  onCloseSlip: () => void;
  onTool: (tool: Tool) => void;
  /** Resize this node so the preview fits exactly, with sizes already in canvas units. */
  onFitToContent?: (id: string, width: number, height: number) => void;
  onUpdate: (id: string, updates: Partial<ComponentNode>) => void;
  /** Screen pixels from the frame's left edge to what floats over the canvas on the right. */
  toolbarRoom?: number;
  /** Enter or Space on the focused frame. */
  onKeyboardSelect: (id: string) => void;
  /** The style panel rewrote the sketch's code. */
  onStyleCode: (id: string, code: string) => void;
  onResize: (id: string, size: { width?: number; height?: number }) => void;
  onPinClick: (nodeId: string, commentId: string) => void;
  onDeleteComment: (nodeId: string, commentId: string) => void;
  onResolveComment: (nodeId: string, commentId: string) => void;
  onCopyComment: (node: ComponentNode, commentId: string) => Promise<boolean>;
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
      className="field h-full resize-none text-[15px]"
    />
  );
};

const SketchNode: React.FC<SketchNodeProps> = ({
  node,
  isSelected,
  tool,
  zoom,
  isGesturing = false,
  isResizing = false,
  composing,
  draftElement = null,
  draft,
  onDraftChange,
  activeComment = null,
  slipView,
  onSelect,
  onDelete,
  onDuplicate,
  onDragStart,
  onResizeStart,
  onPick,
  onAddComment,
  onDetach,
  onCloseSlip,
  onTool,
  onFitToContent,
  onUpdate,
  toolbarRoom,
  onKeyboardSelect,
  onStyleCode,
  onResize,
  onPinClick,
  onDeleteComment,
  onResolveComment,
  onCopyComment,
  agentBadge = null,
  jevAvailable = false,
  onClassify,
  onLint,
}) => {
  const isBuilt = node.status === 'built';
  const classification = node.classification;
  const overlaps = classification?.overlaps || [];
  // Resolved comments are history: no pins, not counted. Numbers match the list's.
  const comments = useMemo(() => openComments(node.comments), [node.comments]);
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
  const usualUrl = node.url || (harnessUrl && !showSketch ? harnessUrl : null);
  // While Klose runs the app itself, its pages come from there, with stand-ins.
  const stage = useStage();
  const stageUrl = usualUrl && stage.phase === 'ready' ? stageAddress(usualUrl, stage, { state: node.state }) : null;
  const frameUrl = stageUrl || usualUrl;
  const [reloads, setReloads] = useState(0);
  const app = useMemo(
    () => (usualUrl && stage.available ? { phase: stage.phase, onStage: !!stageUrl, log: stage.log, onStart: () => void startStage() } : undefined),
    [usualUrl, stage.available, stage.phase, stage.log, stageUrl]
  );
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
  const [headerHeight, setHeaderHeight] = useState(40);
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

  // Restyling an element by hand (StylePanel).
  const styling = tool === 'style' && canStyleSketch(node);
  const [stylePick, setStylePick] = useState<{ targets: StyleTarget[]; index: number } | null>(null);
  const styledElement = styling && isSelected && stylePick ? stylePick.targets[stylePick.index] : null;
  const dropStylePick = useCallback(() => setStylePick(null), []);
  useEffect(() => {
    if (tool) setShowCode(false);
    if (!styling || !isSelected) setStylePick(null);
  }, [tool, styling, isSelected]);
  const canPick = hasPreview && (!frameUrl || bridged || (!!node.code && !realOnly));
  const isPicking = (tool === 'comment' || styling) && canPick;
  // What was clicked for a comment can be handed to Style, and the other way round.
  const lastTargets = useRef<StyleTarget[]>([]);
  const handleElementSelect = (info: SelectedElementInfo, targets: StyleTarget[]) => {
    lastTargets.current = targets;
    if (!styling) onPick(node.id, info);
    else if (targets.length) {
      setStylePick({ targets, index: 0 });
      onPick(node.id, null);
    }
  };
  const interactive = (isSelected || isPicking) && !isGesturing;

  const handleContentSize = useCallback((size: { width: number; height: number }) => {
    contentSizeRef.current = size;
    setCanFit(size.width > 0 && size.height > 0);
  }, []);

  // Asks the sandbox where the commented and picked elements are.
  const pinTargets = useMemo(() => {
    const targets = comments
      .filter((c) => c.element)
      .map((c) => ({ id: c.id, element: c.element as SelectedElementInfo }));
    if (draftElement) targets.push({ id: pickId('comment', draftElement), element: draftElement });
    if (styledElement) targets.push({ id: pickId('style', styledElement), element: styledElement });
    return targets;
  }, [comments, draftElement, styledElement]);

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
    // The header sits above the preview area; the edge is drawn outside the frame.
    onFitToContent(node.id, size.width, size.height + (headerRef.current?.offsetHeight ?? 0));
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
  // Zoomed far out, full-size controls would bury the sketch they belong to.
  const roomForControls = Math.min(node.width, node.height) * zoom >= 120;
  const showPins = hasPreview && !showCode && !isResizing;
  const previewArea = { width: node.width, height: node.height - headerHeight };

  // One slip at a time: what is being styled, read or written about.
  const slip: 'style' | 'thread' | 'compose' | null =
    !isSelected || isGesturing ? null : styling && node.code ? 'style' : activeComment ? 'thread' : composing ? 'compose' : null;
  const slipElement = slip === 'style' ? styledElement : slip === 'thread' ? activeComment!.element : slip === 'compose' ? draftElement : null;
  const slipPinId = !slipElement ? null : slip === 'thread' ? activeComment!.id : pickId(slip === 'style' ? 'style' : 'comment', slipElement);
  const slipPosition = slipPinId && showPins ? pinPositions.find((p) => p.id === slipPinId) : undefined;
  /** The element pointed at, as far as the preview shows it, in its own coordinates. */
  const pointed = ((): Rect | null => {
    if (!slipPosition?.found) return null;
    const { x = 0, y = 0, width = 0, height = 0 } = slipPosition;
    const left = Math.max(0, x);
    const top = Math.max(0, y);
    const right = Math.min(previewArea.width, x + width);
    const bottom = Math.min(previewArea.height, y + height);
    return right > left && bottom > top ? { x: left, y: top, width: right - left, height: bottom - top } : null;
  })();
  // Comments whose element isn't there any more, or can't be seen now, still need a place.
  const onEdge = comments.filter((c) => !c.element || !showPins || pinPositions.some((p) => p.id === c.id && !p.found));
  const edgePlaces = onEdge.map((_, i) => edgePin(i, node.width * zoom));
  const slipPin = slip === 'thread' && !pointed ? edgePlaces[onEdge.indexOf(activeComment!)] : undefined;
  /** The comment being written or read is about all of it, so the sketch's own edge is what turns red. */
  const wholePointed = (slip === 'compose' || slip === 'thread') && !slipElement;
  const slipClosed = (selector: string) => () => {
    onCloseSlip();
    // The keyboard goes back to the tool it came from.
    document.querySelector<HTMLElement>(selector)?.focus();
  };
  // The name stays readable when the canvas is zoomed out, as far as the header has room for it.
  const nameSize = Math.min(27, Math.max(15, 13 / zoom));
  const roomForDetails = zoom >= 0.7;
  const edge = isSelected ? 3 : agentBadge ? 2.5 : 1.5;

  return (
    <div
      data-node-id={node.id}
      role="group"
      tabIndex={0}
      aria-label={`${node.name || 'Untitled sketch'}, ${isBuilt ? 'built' : 'sketch'}${isSelected ? ', selected' : ''}`}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
        e.preventDefault();
        onKeyboardSelect(node.id);
      }}
      className={`absolute flex flex-col rounded-[10px] bg-app-surface-elevated outline-solid outline-[length:var(--edge)] ${
        wholePointed ? 'outline-app-point-line' : isSelected || agentBadge ? 'outline-app-primary' : 'outline-app-frame hover:outline-app-primary'
      }`}
      // The edge lies outside the frame, at one width whatever the zoom, so the preview gets the whole frame.
      style={{ left: node.x, top: node.y, width: node.width, height: node.height, '--edge': `${edge / zoom}px` } as React.CSSProperties}
      onPointerDown={(e) => {
        e.stopPropagation();
        // Toolbar buttons, pins and the code panel handle their own pointers;
        // only a primary press on the frame itself starts a drag.
        if (e.button !== 0 || (e.target as HTMLElement).closest('button')) return;
        onDragStart(node.id, e);
      }}
      onClick={(e) => onSelect(node.id, e)}
    >
      {/* While something is being pointed at, only that and its box are up. */}
      {isSelected && !isGesturing && !slip && (
        <SketchToolbar
          node={node}
          zoom={zoom}
          room={toolbarRoom}
          hasPreview={hasPreview}
          showCode={showCode}
          capture={capture}
          onToggleCode={() => {
            onTool(null);
            setShowCode((v) => !v);
          }}
          canShowCode={!!node.code}
          onScreenshot={handleScreenshot}
          onReload={frameUrl && node.url ? () => setReloads((n) => n + 1) : undefined}
          onDuplicate={() => onDuplicate(node.id)}
          onDelete={() => onDelete(node.id)}
          onUpdate={onUpdate}
          jevAvailable={jevAvailable}
          onClassify={onClassify ? () => onClassify(node.id) : undefined}
          onLint={onLint ? () => onLint(node.id) : undefined}
        />
      )}
      {isSelected && !isGesturing && !slip && roomForControls && (
        <SketchSizePanel node={node} zoom={zoom} onResize={onResize} onFit={hasPreview ? handleFit : undefined} canFit={canFit} />
      )}

      {slip && (
        <Slip
          key={slip}
          label={slip === 'compose' ? 'New comment' : slip === 'thread' ? `Comment ${comments.indexOf(activeComment!) + 1}` : undefined}
          anchor={pointed && { ...pointed, y: pointed.y + headerHeight }}
          pin={slipPin && { ...slipPin, width: PIN, height: PIN }}
          frame={node}
          zoom={zoom}
          view={slipView}
          placeKey={`${activeComment?.id ?? ''} ${slipPinId ?? ''}`}
          waiting={!!slipPinId && showPins && !slipPosition}
          width={slip === 'style' ? 320 : 288}
        >
          {slip === 'style' && (
            <Suspense fallback={null}>
              <StylePanel
                name={node.name || 'Untitled sketch'}
                code={node.code!}
                targets={stylePick?.targets ?? null}
                index={stylePick?.index ?? 0}
                onIndexChange={(index) => setStylePick((pick) => pick && { ...pick, index })}
                onChange={(code) => onStyleCode(node.id, code)}
                onComment={(element) => {
                  onTool('comment');
                  onPick(node.id, element);
                }}
                onStale={dropStylePick}
                onClose={slipClosed('[data-tool="style"]')}
              />
            </Suspense>
          )}
          {slip === 'thread' && (
            <CommentThread
              comment={activeComment!}
              number={comments.indexOf(activeComment!) + 1}
              onCopy={() => onCopyComment(node, activeComment!.id)}
              onResolve={() => onResolveComment(node.id, activeComment!.id)}
              onDelete={() => onDeleteComment(node.id, activeComment!.id)}
              onClose={onCloseSlip}
            />
          )}
          {slip === 'compose' && (
            <CommentComposer
              sketchName={node.name || 'Untitled sketch'}
              element={draftElement}
              canPoint={canPick}
              pointHint={frameUrl && !bridged && !stageUrl ? (stage.available ? STAGE_HINT : BRIDGE_HINT) : undefined}
              draft={draft}
              onDraftChange={(text) => onDraftChange(node.id, text)}
              onAdd={(text) => {
                onAddComment(node.id, text, draftElement);
                document.querySelector<HTMLElement>('[data-tool="comment"]')?.focus();
              }}
              onDetach={onDetach}
              onClose={slipClosed('[data-tool="comment"]')}
              onStyle={
                canStyleSketch(node) && lastTargets.current.length
                  ? () => {
                      setStylePick({ targets: lastTargets.current, index: 0 });
                      onTool('style');
                    }
                  : undefined
              }
            />
          )}
        </Slip>
      )}

      {/* The toolbar takes this spot on the selected sketch. */}
      {agentBadge && !isSelected && (
        <div
          className="pointer-events-none absolute left-0 whitespace-nowrap rounded-md bg-app-primary px-2 py-1 text-[13px] font-semibold text-app-surface-elevated"
          style={{ bottom: '100%', marginBottom: 8 / zoom, transform: `scale(${1 / zoom})`, transformOrigin: '0 100%' }}
          role="status"
        >
          {agentBadge}
        </div>
      )}
      <div ref={headerRef} className="flex h-10 flex-shrink-0 items-center gap-2.5 overflow-hidden border-b-[1.5px] border-app-border px-3.5">
        <span className="min-w-[30%] flex-shrink truncate font-bold leading-none text-app-primary" style={{ fontSize: nameSize, lineHeight: 1.3 }} title={node.name}>
          {node.name || 'Untitled sketch'}
        </span>
        {roomForDetails && (
          <>
            <FlowChip node={node} />
            {classification && (
              <span
                className="flex flex-shrink-0 items-center gap-1 text-xs text-app-muted"
                title={`Jev: ${classification.role} · ${classification.kind}${classification.roleConfidence != null ? ` (${Math.round(classification.roleConfidence * 100)}% sure of the role)` : ''}`}
              >
                <Sparkles size={11} aria-hidden="true" />
                {classification.role} · {classification.kind}
              </span>
            )}
            {overlaps.length > 0 && (
              <span
                className="flex-shrink-0 truncate rounded bg-app-surface-soft px-1.5 py-0.5 text-xs font-medium text-app-primary"
                style={{ maxWidth: 140 }}
                title={`Looks like a second ${classification?.kind} primitive. The repo already has: ${overlaps.map((o) => `${o.name} (${o.file})`).join(', ')}`}
              >
                ≈ {overlaps[0].name}{overlaps.length > 1 ? ` +${overlaps.length - 1}` : ''}
              </span>
            )}
            {/* A flow frame (one with `step`) shows its state in its own step chip. */}
            {(node.route || (node.state && !node.step)) && (
              <span
                className="flex-shrink-0 truncate font-mono text-xs text-app-muted"
                style={{ maxWidth: 200 }}
                title={[node.route && `Route ${node.route}`, node.state && `State: ${node.state}`].filter(Boolean).join(' · ')}
              >
                {[node.route, !node.step && node.state].filter(Boolean).join(' · ')}
              </span>
            )}
          </>
        )}
        {/* The built path lives in the header, so it never covers the preview. */}
        <span className="flex min-w-0 flex-1 items-center justify-end gap-2 text-app-built">
          {isBuilt && roomForDetails && node.builtFilePath && (
            <span className="flex min-w-0 items-center gap-1 font-mono text-xs" title={node.builtFilePath}>
              <FileCode2 size={12} className="flex-shrink-0" aria-hidden="true" />
              <span className="truncate">{node.builtFilePath}</span>
            </span>
          )}
          {isBuilt && (
            <span className="flex flex-shrink-0 items-center gap-1 font-semibold" style={{ fontSize: Math.min(nameSize, 22) - 2 }}>
              <Check size="1em" strokeWidth={3} aria-hidden="true" /> Built
            </span>
          )}
        </span>
        {harnessUrl && node.code && (
          <div role="group" aria-label={isBuilt ? 'Show the real component or the sketch' : 'Draw this sketch with your bundler or in the sandbox'} className="flex flex-shrink-0 overflow-hidden rounded-md border-[1.5px] border-app-border text-xs font-semibold">
            {[false, true].map((sketch) => (
              <button
                key={String(sketch)}
                type="button"
                aria-pressed={showSketch === sketch}
                onClick={() => setShowSketch(sketch)}
                className={`min-h-6 px-2 ${showSketch === sketch ? 'bg-app-primary text-app-surface-elevated' : 'text-app-secondary hover:bg-app-surface-soft hover:text-app-primary'}`}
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
            className="min-h-6 flex-shrink-0 rounded-md border-[1.5px] border-app-border-strong px-2 text-xs font-semibold text-app-primary hover:bg-app-surface-soft disabled:opacity-60"
            title="This sketch's code did not come from this machine, so it is only drawn in the sandbox. Accepting writes it into your repo and runs it in your app, through your dev server: read the code first."
          >
            Run in my app
          </button>
        )}
        {stageUrl && stage.states.length > 0 && (
          <select
            aria-label="State of the app"
            title="The same app with different stand-ins (klose.stage/stage.json)"
            value={stage.states.includes(node.state || '') ? node.state : ''}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => onUpdate(node.id, { state: e.target.value || undefined })}
            className="min-h-6 max-w-32 flex-shrink-0 rounded-md border-[1.5px] border-app-border bg-app-surface-elevated px-1 text-xs font-semibold text-app-secondary"
          >
            <option value="">Usual state</option>
            {stage.states.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
        )}
        <FlowApproval node={node} onUpdate={onUpdate} />
      </div>
      {frameUrl ? (
        // A live card: the page runs in its own frame. Element targeting, pins
        // and screenshots need the page to load klose-bridge.js; without it,
        // comments attach to the whole card.
        <div className="relative flex-1 overflow-hidden rounded-b-[10px]" style={{ background: 'rgb(var(--app-surface))' }}>
          <LivePreview
            // The stand-in data was put back, or the page was asked for again.
            key={`${stageUrl ? stage.epoch : ''} ${reloads}`}
            ref={previewRef}
            url={frameUrl}
            app={app}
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
                  interactive={interactive}
                  isInspecting={isPicking}
                  onElementSelect={handleElementSelect}
                  onContentSize={handleContentSize}
                  pinTargets={pinTargets}
                  onPins={setPinPositions}
                />
              ) : undefined
            }
            title={node.name}
            interactive={interactive}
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
          {captureError && (
            <div role="alert" className="box pointer-events-none absolute inset-x-2 bottom-2 flex items-center gap-2 px-2.5 py-1.5 text-[13px] font-medium text-app-primary">
              <AlertTriangle size={14} className="flex-shrink-0" aria-hidden="true" /> {captureError}
            </div>
          )}
        </div>
      ) : node.code ? (
        <div
          className="relative flex-1 overflow-hidden rounded-b-[10px]"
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
              interactive={interactive}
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
          {captureError && (
            <div role="alert" className="box pointer-events-none absolute inset-x-2 bottom-2 flex items-center gap-2 px-2.5 py-1.5 text-[13px] font-medium text-app-primary">
              <AlertTriangle size={14} className="flex-shrink-0" aria-hidden="true" /> {captureError}
            </div>
          )}
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto px-4 py-3">
          {isSelected && !isBuilt ? (
            <DescribeSketch key={node.id} node={node} onUpdate={onUpdate} />
          ) : (
            <p className="whitespace-pre-wrap text-[15px] leading-snug text-app-secondary">
              {node.description || (isBuilt ? 'No description.' : 'Nothing drawn yet. Select this sketch to say what it should be.')}
            </p>
          )}
        </div>
      )}

      {showPins && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0" style={{ top: headerHeight }}>
          {pointed && (
            <div
              {...(slip === 'compose' ? { role: 'img', 'aria-label': 'Element for the next comment' } : { 'aria-hidden': true })}
              data-testid={slip === 'style' ? 'style-outline' : undefined}
              className="absolute rounded-[3px] outline-solid outline-app-point-line"
              style={{ left: pointed.x, top: pointed.y, width: pointed.width, height: pointed.height, outlineWidth: 2.5 / zoom }}
            />
          )}
          <CommentPins
            comments={comments}
            positions={pinPositions}
            areaWidth={previewArea.width}
            areaHeight={previewArea.height}
            headerHeight={headerHeight}
            taken={edgePlaces.map((p) => ({ x: p.x, y: p.y - headerHeight * zoom }))}
            zoom={zoom}
            activeCommentId={activeComment?.id ?? null}
            onPinClick={(commentId) => onPinClick(node.id, commentId)}
          />
        </div>
      )}
      <EdgePins
        comments={comments}
        onEdge={onEdge}
        frameWidth={node.width}
        zoom={zoom}
        activeCommentId={activeComment?.id ?? null}
        onPinClick={(commentId) => onPinClick(node.id, commentId)}
      />

      {/* Live size readout, so a resize can hit an exact number instead of being eyeballed. */}
      {isResizing && (
        <div
          className="pointer-events-none absolute left-1/2 whitespace-nowrap rounded-md bg-app-primary px-2 py-0.5 text-[13px] font-semibold tabular-nums text-app-surface-elevated"
          style={{ top: `calc(100% + ${10 / zoom}px)`, transform: `scale(${1 / zoom}) translateX(-50%)`, transformOrigin: '0 0' }}
        >
          {Math.round(node.width)} × {Math.round(node.height)}
        </div>
      )}

      {isSelected && !slip &&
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
              className="rounded-[2px] bg-app-surface-elevated"
              style={{
                width: handleSize,
                height: handleSize,
                border: `${2 / zoom}px solid rgb(var(--app-text-primary))`,
              }}
            />
          </div>
        ))}
    </div>
  );
};

export default SketchNode;
