import React, { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, Copy, FileCode2, Sparkles } from 'lucide-react';
import { Comment, ComponentNode, ElementRef, LintResult, PinPosition, SelectedElementInfo, StyleTarget } from '../../types';
import { RESIZE_HANDLE_HIT_SIZE, RESIZE_HANDLE_SIZE } from '../../constants';
import { copyImageToClipboard, downloadDataUrl, screenshotFileName } from '../../services/exportService';
import Preview, { PreviewHandle } from '../Runtime/Preview';
import LivePreview, { LiveHandle, RecordedEvent, Shot } from '../Runtime/LivePreview';
import CodeView from './CodeView';
import { SIZE_PANEL_HEIGHT, SketchSizePanel, SketchToolbar } from './SketchToolbar';
import { CommentPins, EdgePins } from './CommentPins';
import { CommentComposer, CommentThread, sameElement } from './CommentSlip';
import type { Draft, Pointing } from './ElementRefs';
import { Rect, Slip, SlipView } from './Slip';
import type { Tool } from './ActionBar';
import { FlowApproval, FlowChip } from './FlowApproval';
import { PIN, edgePin } from '../../lib/pinLayout.js';
import { READABLE_ZOOM } from '../../lib/viewport.js';
import { openComments } from '../../lib/feedback.js';
import { toElement } from '../../lib/targeting.js';
import { MAX_SNAPSHOT_CHARS } from '../../server/storeCore.js';
import { harnessAddress } from '../../server/harnessCore.js';
import { stageAddress } from '../../server/stageCore.js';
import { resetStage, startStage, useStage } from '../../services/stageService';
import { acceptSketch, getHarness, HARNESS_AVAILABLE, HarnessInfo } from '../../services/harnessService';
import { repoImports } from '../../lib/sketchImports.js';
import { variantLetter, variantNode } from '../../server/variants.js';
import { isFeedback } from '../../server/thread.js';
import { VariantTabs } from './VariantTabs';
import RealOnlyNotice from './RealOnlyNotice';

// Its own chunk: it brings a parser, and most sessions never open it.
const StylePanel = lazy(() => import('./StylePanel'));
/** What the preview reports a picked element's place under. Another pick is another id, so an old place is never taken for the new one. */
const pickId = (use: 'comment' | 'style', element: SelectedElementInfo) => `${use}:${element.locator || element.path}`;

export type RefPlace = Rect & { name: string };

/** Room for a named element's name, on screen. */
const NAME_HEIGHT = 22;
const CONSIDERED = 'considered';
const refId = (ref: ElementRef) => `ref:${ref.name}:${ref.element.locator || ref.element.path}`;

/** Whether an element can be restyled by hand: a built card shows its real file and a live card its page, neither drawn from this sketch's code. */
export const canStyleSketch = (node: ComponentNode) => !!node.code && !node.url && node.status !== 'built';

/** Which version of the design a comment is about: null is the original. */
export const versionOf = (node: ComponentNode, comment: { variant?: string }): string | null => (node.variants?.some((v) => v.id === comment.variant) ? comment.variant! : null);

/** What a card shows: itself, or the version of it that is being looked at. */
export const drawnNode = (node: ComponentNode, viewing: string | null): ComponentNode => {
  const variant = node.variants?.find((v) => v.id === viewing);
  return variant ? variantNode(node, variant) : node;
};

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

/** The copy of the app's data a flow on this card is recorded in. */
export const recordingWorld = (id: string) => `rec-${id}`;

const RECORDED_HINT = 'This is a picture of the screen. To point at something in it, press Live at the top of the card first.';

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
  draft: Draft;
  onDraftChange: (id: string, draft: Draft) => void;
  /** Elements of this sketch that the comment being written or read names. */
  refs: ElementRef[];
  /** Says where those are, in canvas units from the frame's top left. */
  onRefPlaces: (nodeId: string, places: RefPlace[]) => void;
  /** An element of this sketch that is being considered, in the version it is in. */
  considered: { element: SelectedElementInfo; variant?: string } | null;
  pointing: Pointing;
  /** An element was clicked to be named in the comment: it, then what is around it. */
  onPointAt: (nodeId: string, around: SelectedElementInfo[], variantId: string | null) => void;
  nameOf: (nodeId: string) => string;
  /** The comment opened from its pin or from the list. */
  activeComment?: Comment | null;
  /** What is typed as an answer to it. */
  replyDraft: Draft;
  onReplyDraftChange: (commentId: string, draft: Draft) => void;
  onReply: (nodeId: string, commentId: string, text: string) => void;
  /** The version of the design on show; null is the original. */
  viewing: string | null;
  onView: (nodeId: string, variantId: string | null) => void;
  onKeep: (nodeId: string, variantId: string | null) => void;
  /** Where on screen a slip may go. */
  slipView: SlipView;
  onSelect: (id: string, e: React.MouseEvent) => void;
  onDelete: (id: string) => void;
  onDuplicate: (id: string) => void;
  onDragStart: (id: string, e: React.PointerEvent) => void;
  onResizeStart: (id: string, handle: string, e: React.PointerEvent) => void;
  /** An element was clicked with a tool on. */
  onPick: (id: string, info: SelectedElementInfo | null) => void;
  onAddComment: (id: string, text: string, element: SelectedElementInfo | null, variantId: string | null) => void;
  onDetach: () => void;
  /** Close whatever slip is open on this sketch. */
  onCloseSlip: () => void;
  onTool: (tool: Tool) => void;
  /** Resize this node so the preview fits exactly, with sizes already in canvas units. */
  onFitToContent?: (id: string, width: number, height: number) => void;
  onUpdate: (id: string, updates: Partial<ComponentNode>) => void;
  /** Copies what an empty sketch should be, for the agent to draw it. */
  onAskToDraw: (id: string, description: string) => void;
  /** Screen pixels from the frame's left edge to what floats over the canvas on the right. */
  toolbarRoom?: number;
  /** Enter or Space on the focused frame. */
  onKeyboardSelect: (id: string) => void;
  /** Its name bar was double-clicked: bring it close enough to read. */
  onZoomTo: (id: string) => void;
  /** The style panel rewrote the sketch's code. */
  onStyleCode: (id: string, code: string, variantId: string | null) => void;
  onResize: (id: string, size: { width?: number; height?: number }) => void;
  onPinClick: (nodeId: string, commentId: string) => void;
  onDeleteComment: (nodeId: string, commentId: string) => void;
  onResolveComment: (nodeId: string, commentId: string) => void;
  onCopyComment: (node: ComponentNode, commentId: string) => Promise<boolean>;
  /** What is done in this card's page is being recorded as a flow. */
  recording?: boolean;
  /** Starts recording one. Absent where nothing can be recorded now. */
  onRecord?: (id: string) => void;
  onRecorded?: (event: RecordedEvent) => void;
  /** Filled while recording: takes the picture of the last screen. */
  shotRef?: React.MutableRefObject<(() => Promise<Shot | null>) | null>;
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
const DescribeSketch: React.FC<{ node: ComponentNode; onUpdate: SketchNodeProps['onUpdate']; onCopy?: (description: string) => void }> = ({ node, onUpdate, onCopy }) => {
  const [text, setText] = useState(node.description || '');
  const save = () => {
    if (text !== (node.description || '')) onUpdate(node.id, { description: text });
  };
  return (
    <div className="flex h-full flex-col gap-2" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
    <textarea
      aria-label="What should this sketch be?"
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={save}
      placeholder="What should this be? For example: a pricing card with three plans, the middle one highlighted."
      className="field min-h-0 flex-1 resize-none text-[15px]"
    />
    {onCopy && (
      <button type="button" className="btn-primary flex-shrink-0" disabled={!text.trim()} onClick={() => { save(); onCopy(text); }} title="Copies your description, to paste into the chat with your agent">
        <Copy size={15} aria-hidden="true" /> Copy for agent to draw
      </button>
    )}
    </div>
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
  refs,
  onAskToDraw,
  onRefPlaces,
  considered,
  pointing,
  onPointAt,
  nameOf,
  activeComment = null,
  replyDraft,
  onReplyDraftChange,
  onReply,
  viewing,
  onView,
  onKeep,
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
  onZoomTo,
  onStyleCode,
  onResize,
  onPinClick,
  onDeleteComment,
  onResolveComment,
  onCopyComment,
  recording = false,
  onRecord,
  onRecorded,
  shotRef,
  agentBadge = null,
  jevAvailable = false,
  onClassify,
  onLint,
}) => {
  const drawn = useMemo(() => drawnNode(node, viewing), [node, viewing]);
  const variantId = drawn === node ? null : viewing;
  const isBuilt = drawn.status === 'built';
  const classification = node.classification;
  const overlaps = classification?.overlaps || [];
  // Resolved comments are history: no pins, not counted. Numbers match the list's.
  const comments = useMemo(() => openComments(node.comments), [node.comments]);
  const shown = useMemo(() => comments.filter((c) => versionOf(node, c) === variantId), [comments, node, variantId]);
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
  const hasCode = !!drawn.code;
  // In a Next.js repo each version of a sketch is checked before it gets a page
  // (server/nextApp.js), so new code is a new question.
  const checkedCode = harness?.config?.framework === 'next' && drawn.status !== 'built' ? drawn.code : undefined;
  const askedAbout = useRef(checkedCode);
  useEffect(() => {
    if (drawn.url || (drawn.status !== 'built' && !hasCode)) return;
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
        const expected = drawn.status === 'built' || (info.sketches !== 'sandbox' && !info.pendingSketches?.includes(drawn.id));
        const listed = !info.config || !expected || harnessAddress(info.config, drawn, info.registry);
        if (!listed && attempt < RETRY_DELAYS_MS.length) timer = window.setTimeout(() => load(attempt + 1), RETRY_DELAYS_MS[attempt]);
      });
    load(0);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [drawn.id, drawn.status, drawn.url, drawn.builtFilePath, drawn.exportName, hasCode, checkedCode]);
  const harnessUrl = !drawn.url && harness ? harnessAddress(harness.config, drawn, harness.registry) : null;
  // A recorded screen shows its picture; live, the page is brought back to it by doing the same again.
  const recorded = drawn.recorded;
  const [live, setLive] = useState(false);
  const usualUrl = recorded ? (live ? recorded.start : null) : drawn.url || (harnessUrl && !showSketch ? harnessUrl : null);
  // While Klose runs the app itself, its pages come from there, with stand-ins.
  const stage = useStage();
  // A recording, and going back to a screen of one, both start from the stand-in data as it is written, so they have a world of their own.
  const world = recorded ? node.id : recording ? recordingWorld(node.id) : undefined;
  const stageUrl = usualUrl && stage.phase === 'ready' ? stageAddress(usualUrl, stage, { state: node.state, world }) : null;
  const frameUrl = recorded ? stageUrl : stageUrl || usualUrl;
  const [reloads, setReloads] = useState(0);
  const waking = !!recorded && live && !stageUrl;
  const handleLive = (value: boolean) => {
    if (!value) return setLive(false);
    if (stage.phase !== 'ready') {
      setLive(true);
      if (stage.phase !== 'starting') void startStage();
      return;
    }
    resetStage(node.id)
      .catch(() => {})
      .finally(() => {
        setLive(true);
        setReloads((n) => n + 1);
      });
  };
  const app = useMemo(
    () => (usualUrl && stage.available ? { phase: stage.phase, onStage: !!stageUrl, log: stage.log, onStart: () => void startStage() } : undefined),
    [usualUrl, stage.available, stage.phase, stage.log, stageUrl]
  );
  // Code that imports the repo's own modules can't run in the sandbox at all:
  // say so there, instead of showing the sandbox's "unsupported import" error.
  const needs = useMemo(() => repoImports(drawn.code), [drawn.code]);
  const pending = !isBuilt && !!harness?.pendingSketches?.includes(drawn.id);
  const [accepting, setAccepting] = useState(false);
  const handleAccept = () => {
    setAccepting(true);
    acceptSketch(drawn.id)
      .then(setHarness, () => {})
      .finally(() => setAccepting(false));
  };
  const realOnly = needs.length ? (
    <RealOnlyNotice
      imports={needs}
      snapshot={drawn.snapshot}
      pending={pending}
      accepting={accepting}
      onAccept={handleAccept}
      problem={harness?.blockedCards?.[drawn.id]}
      devServer={HARNESS_AVAILABLE() ? harness?.config?.devServer : undefined}
      nextToRepo={HARNESS_AVAILABLE()}
    />
  ) : null;
  const hasPreview = (!recorded && !!drawn.code && (!realOnly || !!frameUrl)) || (!!frameUrl && bridged);

  const previewRef = useRef<LiveHandle>(null);
  useEffect(() => {
    if (!recording || !shotRef) return;
    shotRef.current = async () => previewRef.current?.shot() ?? null;
    return () => {
      shotRef.current = null;
    };
  }, [recording, shotRef]);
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
  const styling = tool === 'style' && canStyleSketch(drawn);
  const [stylePick, setStylePick] = useState<{ targets: StyleTarget[]; index: number } | null>(null);
  const styledElement = styling && isSelected && stylePick ? stylePick.targets[stylePick.index] : null;
  // A style shown on it but not chosen.
  const [trial, setTrial] = useState<{ element: SelectedElementInfo; classes: string } | null>(null);
  const dropStylePick = useCallback(() => setStylePick(null), []);
  useEffect(() => {
    if (tool) setShowCode(false);
    if (!styling || !isSelected) setStylePick(null);
  }, [tool, styling, isSelected]);
  const canPick = hasPreview && (!frameUrl || bridged || (!!drawn.code && !realOnly));
  const isPicking = (tool === 'comment' || styling || pointing.on) && canPick;
  // What was clicked for a comment can be handed to Style, and the other way round.
  const lastTargets = useRef<StyleTarget[]>([]);
  const handleElementSelect = (info: SelectedElementInfo, targets: StyleTarget[]) => {
    if (pointing.on) return onPointAt(node.id, targets.length ? targets.map(toElement) : [info], variantId);
    lastTargets.current = targets;
    if (!styling) onPick(node.id, info);
    else if (targets.length) {
      setStylePick({ targets, index: 0 });
      onPick(node.id, null);
    }
  };
  const interactive = (isSelected || isPicking || recording) && !isGesturing;

  const handleContentSize = useCallback((size: { width: number; height: number }) => {
    contentSizeRef.current = size;
    setCanFit(size.width > 0 && size.height > 0);
  }, []);

  const shownRefs = useMemo(() => refs.filter((ref) => versionOf(node, ref) === variantId), [refs, node, variantId]);

  const consideredHere = considered && versionOf(node, considered) === variantId ? considered.element : null;

  // Asks the sandbox where the commented, picked and named elements are.
  const pinTargets = useMemo(() => {
    const targets = shown
      .filter((c) => c.element)
      .map((c) => ({ id: c.id, element: c.element as SelectedElementInfo }));
    if (draftElement) targets.push({ id: pickId('comment', draftElement), element: draftElement });
    if (styledElement) targets.push({ id: pickId('style', styledElement), element: styledElement });
    for (const ref of shownRefs) targets.push({ id: refId(ref), element: ref.element });
    if (consideredHere) targets.push({ id: `${CONSIDERED}:${consideredHere.locator || consideredHere.path}`, element: consideredHere });
    return targets;
  }, [shown, draftElement, styledElement, shownRefs, consideredHere]);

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
  const variantRef = useRef(variantId);
  variantRef.current = variantId;
  const keepsPicture = useRef(false);
  keepsPicture.current = !!recorded || recording;
  const handleBridgeReady = useCallback(() => {
    // The card's picture is of the original.
    if (variantRef.current || keepsPicture.current) return;
    const id = nodeIdRef.current;
    const now = Date.now();
    if (now - (lastSnapshotAt.get(id) ?? 0) < SNAPSHOT_MIN_INTERVAL_MS) return;
    lastSnapshotAt.set(id, now);
    window.setTimeout(async () => {
      try {
        const dataUrl = await previewRef.current?.capture({ scale: 1 });
        if (variantRef.current || keepsPicture.current || !dataUrl || !dataUrl.startsWith('data:image/png;base64,') || dataUrl.length > MAX_SNAPSHOT_CHARS) return;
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
  // The size panel is taller than that: far out it would lie over the sketch next door.
  const roomForSizes = roomForControls && (zoom >= READABLE_ZOOM || node.height * zoom >= SIZE_PANEL_HEIGHT);
  const showPins = hasPreview && !showCode && !isResizing && !recording;
  const previewArea = { width: node.width, height: node.height - headerHeight };

  // One slip at a time: what is being styled, read or written about.
  const slip: 'style' | 'thread' | 'compose' | null =
    !isSelected || isGesturing ? null : styling && drawn.code ? 'style' : activeComment ? 'thread' : composing ? 'compose' : null;
  const slipElement = slip === 'style' ? styledElement : slip === 'thread' ? activeComment!.element : slip === 'compose' ? draftElement : null;
  const slipPinId = !slipElement ? null : slip === 'thread' ? activeComment!.id : pickId(slip === 'style' ? 'style' : 'comment', slipElement);
  const slipPosition = slipPinId && showPins ? pinPositions.find((p) => p.id === slipPinId) : undefined;
  /** An element, as far as the preview shows it, in its own coordinates. */
  const visible = (position: PinPosition | undefined): Rect | null => {
    if (!position?.found) return null;
    const { x = 0, y = 0, width = 0, height = 0 } = position;
    const left = Math.max(0, x);
    const top = Math.max(0, y);
    const right = Math.min(previewArea.width, x + width);
    const bottom = Math.min(previewArea.height, y + height);
    return right > left && bottom > top ? { x: left, y: top, width: right - left, height: bottom - top } : null;
  };
  const pointed = visible(slipPosition);
  const refRects = showPins ? shownRefs.flatMap((ref) => {
    const at = visible(pinPositions.find((p) => p.id === refId(ref)));
    return at ? [{ ref, at }] : [];
  }) : [];
  const consideredAt = consideredHere && visible(pinPositions.find((p) => p.id === `${CONSIDERED}:${consideredHere.locator || consideredHere.path}`));
  // With the name above it.
  const refPlaces = refRects.map(({ ref, at }) => ({ name: ref.name, ...at, y: at.y + headerHeight - NAME_HEIGHT / zoom, height: at.height + NAME_HEIGHT / zoom }));
  const refPlacesKey = JSON.stringify(refPlaces);
  useEffect(() => {
    onRefPlaces(node.id, refPlaces);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refPlacesKey]);
  // Comments whose element isn't there any more, or can't be seen now, still need a place.
  const onEdge = shown.filter((c) => !c.element || !showPins || pinPositions.some((p) => p.id === c.id && !p.found));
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
  // Far out the bar grows over the top of the preview to fit it, without the preview being laid out again.
  const barHeight = Math.min(88, Math.max(40, 23 / zoom));
  const nameSize = Math.min(54, Math.max(15, 13 / zoom));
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
      style={{ left: node.x, top: node.y, width: node.width, height: node.height, '--edge': `${edge / zoom}px`, '--on-screen': Math.min(3, 1 / zoom) } as React.CSSProperties}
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
      {isSelected && !isGesturing && !slip && !recording && (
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
          canShowCode={!!drawn.code}
          onScreenshot={handleScreenshot}
          onReload={frameUrl && drawn.url ? () => (recorded ? handleLive(true) : setReloads((n) => n + 1)) : undefined}
          onRecord={onRecord && bridged && frameUrl && node.url && !recorded && !variantId ? () => onRecord(node.id) : undefined}
          onDuplicate={() => onDuplicate(node.id)}
          onDelete={() => onDelete(node.id)}
          onUpdate={onUpdate}
          jevAvailable={jevAvailable}
          onClassify={onClassify ? () => onClassify(node.id) : undefined}
          onLint={onLint ? () => onLint(node.id) : undefined}
        />
      )}
      {isSelected && !isGesturing && !slip && !recording && roomForSizes && (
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
                code={drawn.code!}
                targets={stylePick?.targets ?? null}
                index={stylePick?.index ?? 0}
                onIndexChange={(index) => setStylePick((pick) => pick && { ...pick, index })}
                onChange={(code) => onStyleCode(node.id, code, variantId)}
                onTry={(classes) => setTrial(classes !== null && styledElement ? { element: styledElement, classes } : null)}
                onConsider={(element) => pointing.onPreview(element && { element, variant: variantId ?? undefined, nodeId: node.id })}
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
              version={activeComment!.variant ? variantLetter(node, versionOf(node, activeComment!)) : undefined}
              draft={replyDraft}
              onDraftChange={(next) => onReplyDraftChange(activeComment!.id, next)}
              pointing={pointing}
              nameOf={nameOf}
              onReply={(text) => onReply(node.id, activeComment!.id, text)}
              onCopy={isFeedback(activeComment!) ? () => onCopyComment(node, activeComment!.id) : undefined}
              onResolve={() => onResolveComment(node.id, activeComment!.id)}
              onDelete={() => onDeleteComment(node.id, activeComment!.id)}
              onClose={onCloseSlip}
            />
          )}
          {slip === 'compose' && (
            <CommentComposer
              sketchName={drawn.name || 'Untitled sketch'}
              element={draftElement}
              around={draftElement && lastTargets.current.some((t) => sameElement(t, draftElement)) ? lastTargets.current : []}
              onStep={(index) => onPick(node.id, toElement(lastTargets.current[index]))}
              onConsider={(element) => pointing.onPreview(element && { element, variant: variantId ?? undefined })}
              canPoint={canPick}
              pointHint={recorded && !frameUrl ? RECORDED_HINT : frameUrl && !bridged && !stageUrl ? (stage.available ? STAGE_HINT : BRIDGE_HINT) : undefined}
              draft={draft}
              onDraftChange={(next) => onDraftChange(node.id, next)}
              pointing={pointing}
              nameOf={nameOf}
              onAdd={(text) => {
                onAddComment(node.id, text, draftElement, variantId);
                document.querySelector<HTMLElement>('[data-tool="comment"]')?.focus();
              }}
              onDetach={onDetach}
              onClose={slipClosed('[data-tool="comment"]')}
              onStyle={
                canStyleSketch(drawn) && lastTargets.current.length
                  ? () => {
                      setStylePick({ targets: lastTargets.current, index: Math.max(0, lastTargets.current.findIndex((t) => draftElement && sameElement(t, draftElement))) });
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
      <div ref={headerRef} className="relative z-[1] flex-shrink-0">
      <div
        className={`flex flex-shrink-0 items-center gap-2.5 overflow-hidden rounded-t-[10px] border-b-[1.5px] border-app-border bg-app-surface-elevated px-3.5 ${
          // What it covers can still be pointed at.
          isPicking && barHeight > 40 ? 'pointer-events-none [&_button]:pointer-events-auto' : ''
        }`}
        style={{ height: barHeight, marginBottom: node.variants?.length ? 0 : 40 - barHeight }}
        onDoubleClick={(e) => {
          if (tool || (e.target as HTMLElement).closest('button, select')) return;
          onZoomTo(node.id);
        }}
      >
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
        <span className={`flex items-center justify-end gap-2 text-app-built ${roomForDetails ? 'min-w-0 flex-1' : 'ml-auto flex-shrink-0'}`}>
          {isBuilt && roomForDetails && node.builtFilePath && (
            <span className="flex min-w-0 items-center gap-1 font-mono text-xs" title={node.builtFilePath}>
              <FileCode2 size={12} className="flex-shrink-0" aria-hidden="true" />
              <span className="truncate">{node.builtFilePath}</span>
            </span>
          )}
          {isBuilt && (
            <span className="flex flex-shrink-0 items-center gap-1 font-semibold" style={{ fontSize: Math.min(nameSize, 44) - 2 }}>
              <Check size="1em" strokeWidth={3} aria-hidden="true" /> Built
            </span>
          )}
        </span>
        {harnessUrl && drawn.code && (
          <div role="group" aria-label={isBuilt ? 'Show the real component or the sketch' : 'Draw this sketch with your real components or on its own'} className="flex flex-shrink-0 overflow-hidden rounded-md border-[1.5px] border-app-border text-xs font-semibold">
            {[false, true].map((sketch) => (
              <button
                key={String(sketch)}
                type="button"
                aria-pressed={showSketch === sketch}
                onClick={() => setShowSketch(sketch)}
                title={sketch ? (isBuilt ? 'The sketch it was built from' : 'Drawn on its own, apart from your app') : isBuilt ? 'The component, running in your app' : "Drawn in your app, with this repo's components"}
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
            title="This sketch came from another machine, so for now it is drawn apart from your app. This writes its code into your repo and runs it there: read the code first."
          >
            Run in my app
          </button>
        )}
        {recorded && stage.available && (
          <div role="group" aria-label="Show the picture of this screen or the screen itself" className="flex flex-shrink-0 overflow-hidden rounded-md border-[1.5px] border-app-border text-xs font-semibold">
            {[false, true].map((value) => (
              <button
                key={String(value)}
                type="button"
                aria-pressed={live === value}
                onClick={() => handleLive(value)}
                title={value ? 'Open the page and do again what was recorded, up to this screen' : 'What was on screen when it was recorded'}
                className={`min-h-6 px-2 ${live === value ? 'bg-app-primary text-app-surface-elevated' : 'text-app-secondary hover:bg-app-surface-soft hover:text-app-primary'}`}
              >
                {value ? 'Live' : 'Picture'}
              </button>
            ))}
          </div>
        )}
        {stageUrl && !recorded && !recording && stage.states.length > 0 && (
          <select
            aria-label="State of the app"
            title="Your app with other made-up data (klose.stage/stage.json)"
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
      {!!node.variants?.length && !recording && <VariantTabs node={node} viewing={variantId} onView={(id) => onView(node.id, id)} onKeep={(id) => onKeep(node.id, id)} zoom={zoom} />}
      </div>
      {frameUrl ? (
        // A live card: the page runs in its own frame. Element targeting, pins
        // and screenshots need the page to load klose-bridge.js; without it,
        // comments attach to the whole card.
        <div className="relative flex-1 overflow-hidden rounded-b-[10px]" style={{ background: 'rgb(var(--app-surface))' }}>
          <LivePreview
            // The stand-in data was put back, or the page was asked for again.
            key={`${stageUrl ? stage.epoch : ''} ${reloads} ${variantId ?? ''} ${recording}`}
            ref={previewRef}
            url={frameUrl}
            app={app}
            snapshot={drawn.snapshot}
            fallbackHandle={fallbackRef}
            fallback={
              harnessUrl && drawn.code && realOnly ? (
                realOnly
              ) : harnessUrl && drawn.code ? (
                // The sandboxed restatement, wired like the ordinary sketch preview below.
                <Preview
                  ref={fallbackRef}
                  code={drawn.code}
                  exportName={drawn.exportName}
                  interactive={interactive}
                  isInspecting={isPicking}
                  onElementSelect={handleElementSelect}
                  trial={trial}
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
            recording={recording}
            onRecorded={onRecorded}
            replay={recorded?.steps}
          />
          {showCode && drawn.code && (
            <CodeView
              code={drawn.code}
              exportName={drawn.exportName}
              filePath={drawn.builtFilePath}
              onClose={() => setShowCode(false)}
            />
          )}
          {captureError && (
            <div role="alert" className="box pointer-events-none absolute inset-x-2 bottom-2 flex items-center gap-2 px-2.5 py-1.5 text-[13px] font-medium text-app-primary">
              <AlertTriangle size={14} className="flex-shrink-0" aria-hidden="true" /> {captureError}
            </div>
          )}
        </div>
      ) : recorded ? (
        <div className="relative flex-1 overflow-hidden rounded-b-[10px]" style={{ background: 'rgb(var(--app-surface))' }}>
          {drawn.snapshot ? (
            <img src={drawn.snapshot} alt={`${node.name}, as it was recorded`} draggable={false} className="block h-auto w-full" />
          ) : (
            <p className="p-4 text-[15px] text-app-secondary">This screen could not be photographed. {stage.available ? 'Press Live to open it.' : ''}</p>
          )}
          {waking && (
            <p role="status" className="absolute inset-x-[1em] bottom-[1em] mx-auto w-fit max-w-full rounded-lg bg-app-primary px-[0.8em] py-[0.4em] text-[length:calc(15px*var(--on-screen,1))] font-medium text-app-surface-elevated">
              {stage.phase === 'failed' ? "Your app didn't start. Open Pages in the bar below to see why." : 'Starting your app'}
            </p>
          )}
        </div>
      ) : drawn.code ? (
        <div
          className="relative flex-1 overflow-hidden rounded-b-[10px]"
          // Same surface the sandbox paints inside itself: while a resize is in
          // flight the iframe lags the frame by a paint, and matching colors
          // keeps that from flashing as a dark band.
          style={{ background: 'rgb(var(--app-surface))' }}
        >
          {realOnly || (
            <Preview
              ref={previewRef as React.Ref<PreviewHandle>}
              code={drawn.code}
              exportName={drawn.exportName}
              // An interactive iframe eats the pointer events a gesture depends on,
              // so the preview only takes them when the canvas is idle.
              interactive={interactive}
              isInspecting={isPicking}
              onElementSelect={handleElementSelect}
              trial={trial}
              onContentSize={handleContentSize}
              pinTargets={pinTargets}
              onPins={setPinPositions}
            />
          )}
          {showCode && (
            <CodeView
              code={drawn.code}
              exportName={drawn.exportName}
              filePath={drawn.builtFilePath}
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
            <DescribeSketch key={node.id} node={node} onUpdate={onUpdate} onCopy={node.step ? undefined : (description) => onAskToDraw(node.id, description)} />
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
              className="absolute z-[2] rounded-[3px] outline-solid outline-app-point-line"
              style={{ left: pointed.x, top: pointed.y, width: pointed.width, height: pointed.height, outlineWidth: 2.5 / zoom }}
            />
          )}
          {consideredAt && (
            <div
              aria-hidden="true"
              data-testid="considered"
              className="absolute rounded-[3px] bg-app-point/10 outline-solid outline-app-point-line"
              style={{ left: consideredAt.x, top: consideredAt.y, width: consideredAt.width, height: consideredAt.height, outlineWidth: 1.5 / zoom }}
            />
          )}
          {refRects.map(({ ref, at }) => {
            // Above the element, or just inside it where the preview ends.
            const above = at.y * zoom >= NAME_HEIGHT;
            return (
              <div
                key={ref.name}
                role="img"
                aria-label={`@${ref.name} in the comment`}
                className="absolute rounded-[3px] outline-dashed outline-app-point-line"
                style={{ left: at.x, top: at.y, width: at.width, height: at.height, outlineWidth: 2 / zoom }}
              >
                <span className="point-tag absolute left-0 whitespace-nowrap border-[1.5px] border-dashed border-app-point-line !bg-app-surface-elevated !py-0 !text-app-primary" style={{ [above ? 'bottom' : 'top']: above ? '100%' : 0, transform: `scale(${1 / zoom})`, transformOrigin: above ? '0 100%' : '0 0' }}>
                  @{ref.name}
                </span>
              </div>
            );
          })}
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
      {!recording && <EdgePins
        comments={comments}
        onEdge={onEdge}
        frameWidth={node.width}
        zoom={zoom}
        activeCommentId={activeComment?.id ?? null}
        onPinClick={(commentId) => onPinClick(node.id, commentId)}
      />}

      {/* Live size readout, so a resize can hit an exact number instead of being eyeballed. */}
      {isResizing && (
        <div
          className="pointer-events-none absolute left-1/2 whitespace-nowrap rounded-md bg-app-primary px-2 py-0.5 text-[13px] font-semibold tabular-nums text-app-surface-elevated"
          style={{ top: `calc(100% + ${10 / zoom}px)`, transform: `scale(${1 / zoom}) translateX(-50%)`, transformOrigin: '0 0' }}
        >
          {Math.round(node.width)} × {Math.round(node.height)}
        </div>
      )}

      {isSelected && !slip && !recording &&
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
