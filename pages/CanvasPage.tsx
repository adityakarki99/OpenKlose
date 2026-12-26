import OnlineStatus from '../components/Canvas/OnlineStatus';
import React, { useState, useRef, useEffect, useLayoutEffect, useMemo, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { Comment, ComponentNode, DragState, ElementRef, Project, ResizeState, ProjectContext, SelectedElementInfo } from '../types';
import { classifySketches, getProject, lintNode, triageFeedback } from '../services/projectService';
import { getServerInfo } from '../services/hubService';
import { useFolderSession } from '../lib/folderSession';
import { subscribeProjectChanges } from '../lib/changeSource';
import {
  CANVAS_WIDTH,
  CANVAS_HEIGHT,
  DEFAULT_NODE_WIDTH,
  DEFAULT_NODE_HEIGHT,
  GRID_SIZE,
  MIN_NODE_WIDTH,
  MIN_NODE_HEIGHT,
  DEFAULT_PROJECT_CONTEXT,
} from '../constants';
import SketchNode, { RefPlace, canStyleSketch, drawnNode, recordingWorld, versionOf } from '../components/Canvas/SketchNode';
import { ActionBar, Tool } from '../components/Canvas/ActionBar';
import type { SlipView } from '../components/Canvas/Slip';
import { Draft, NO_DRAFT, Place } from '../components/Canvas/ElementRefs';
import ZoomControl from '../components/Canvas/ZoomControl';
import { Minimap } from '../components/Canvas/Minimap';
import { Toast, ToastMessage } from '../components/Canvas/Toast';
import { PagesPanel } from '../components/Canvas/PagesPanel';
import { FlowArrows } from '../components/Canvas/FlowArrows';
import { RecordBar } from '../components/Canvas/RecordBar';
import type { RecordedEvent, Shot } from '../components/Runtime/LivePreview';
import { resetStage, useFlowGraph, useStage } from '../services/stageService';
import { MAX_RECORDED_STEPS, flowPlace, recordedNodes, screensOf, stepText, tidySteps } from '../server/recording.js';
import { matchRoute } from '../server/links.js';
import { ShortcutsDialog } from '../components/Canvas/ShortcutsDialog';
import { FileBar, FILE_BAR_HEIGHT } from '../components/Canvas/FileBar';
import { CommentList, LIST_WIDTH } from '../components/Sidebar/CommentList';
import { ProjectContextPanel } from '../components/Sidebar/ProjectContextPanel';
import { Check, Copy, Loader2, X } from 'lucide-react';
import { clamp, freePlace, moveFrame, resizeFrame } from '../lib/frameGeometry.js';
import { boundsOf, CANVAS_MARGIN, READABLE_ZOOM, prefersReducedMotion, fitView, freeArea, isEditableTarget, stepZoom, zoomAround } from '../lib/viewport.js';
import { changeBadge, diffSketches, summarizeChanges } from '../lib/changes.js';
import { buildDrawText, buildFeedbackText, commentsToSend, countForAgent, countForUser, countNew, countOpen, markSent, triageSummaryLine } from '../lib/feedback.js';
import { mergeSketches, same } from '../lib/merge.js';
import { withReply } from '../server/thread.js';
import { insertRef, savedRefs, threadRefs, usedRefs } from '../server/refs.js';
import { isReal, keepVariant, unkeepVariant, variantLetter } from '../server/variants.js';
import { MAX_SNAPSHOT_CHARS, placeNode, settleApproval } from '../server/storeCore.js';
import { STATIC } from '../lib/mode';
import { currentShare } from '../lib/shareSession';
import { useHistory } from '../hooks/useHistory';
import { recoverUnsaved, usePersistence, PersistenceData } from '../hooks/usePersistence';

/** The subset of a pointer event the drag/resize math needs. */
interface PointerSample {
  clientX: number;
  clientY: number;
  shiftKey: boolean;
  altKey: boolean;
}

/** Room kept beyond the outermost card: a long flow or a big map runs past the usual canvas. */
const CANVAS_ROOM = 2000;
const canvasSize = (nodes: ComponentNode[]) => {
  const bounds = boundsOf(nodes);
  const grow = (usual: number, end: number) => Math.max(usual, Math.ceil((end + CANVAS_ROOM) / 1000) * 1000);
  return { canvasWidth: grow(CANVAS_WIDTH, bounds ? bounds.x + bounds.width : 0), canvasHeight: grow(CANVAS_HEIGHT, bounds ? bounds.y + bounds.height : 0) };
};

/** Snapping rules and smallest sizes for every drag/resize, next to the canvas's bounds. */
const FRAME_LIMITS = {
  minWidth: MIN_NODE_WIDTH,
  minHeight: MIN_NODE_HEIGHT,
  grid: GRID_SIZE,
  // Into the room around the canvas: it is on screen, so a card must be able to go there. At every zoom this is less than that room.
  minX: -600,
  minY: -400,
};

/** A page card's frame: a laptop's window, under the card's own header. */
const PAGE_CARD = { width: 1280, height: 840 };

const LIST_STORAGE_KEY = 'klose.commentList';

/** What floats over the canvas: a selected sketch's size controls on its left and toolbar above it, and the action bar at the bottom. */
const SIZE_PANEL_CLEARANCE = 104;
const TOOLBAR_CLEARANCE = 56;
const BAR_CLEARANCE = 84;

/** Whether the comment list was left open. Closed until someone asks for it: comments are read where they are. */
function readListOpen(): boolean {
  try {
    return window.innerWidth >= 1100 && window.localStorage.getItem(LIST_STORAGE_KEY) === 'open';
  } catch {
    return false;
  }
}

const COMMENTED_KEY = 'klose.commented';

/** Whether a comment was ever made in this browser: from then on nobody needs telling how. */
function readCommented(): boolean {
  try {
    return window.localStorage.getItem(COMMENTED_KEY) === 'yes';
  } catch {
    return false;
  }
}

/** The fields of a project this page edits and autosaves, in one shape. */
function toSaveData(project: Project): PersistenceData {
  return {
    name: project.name,
    nodes: project.nodes || [],
    designSystemPrompt: project.designSystemPrompt || '',
    projectContext: project.projectContext || DEFAULT_PROJECT_CONTEXT,
  };
}

const CanvasPage: React.FC = () => {
  const { projectId } = useParams<{ projectId: string }>();
  const navigate = useNavigate();
  const session = useFolderSession();

  // --- Loading State ---
  const [pageLoading, setPageLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // --- State ---
  const [projectName, setProjectName] = useState('Untitled Project');
  const [zoom, setZoom] = useState(1);
  // Read by handlers registered once (wheel, keys, the live-update stream).
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;

  // One transient message at a time: undo a delete, what the agent just changed.
  const [commented, setCommented] = useState(readCommented);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const showToast = useCallback((t: Omit<ToastMessage, 'id'>) => setToast({ ...t, id: Date.now() }), []);
  const dismissToast = useCallback(() => setToast(null), []);
  const [showShortcuts, setShowShortcuts] = useState(false);
  // Sketches the agent just changed, with the badge each wears for a few seconds.
  const [agentBadges, setAgentBadges] = useState<Record<string, string>>({});
  // Whether the server has a TYPESAFE_API_KEY: turns on the Jev actions (classify, triage, token suggestions).
  const [jevAvailable, setJevAvailable] = useState(false);
  useEffect(() => {
    getServerInfo()
      .then((info) => setJevAvailable(Boolean(info.jev?.available)))
      .catch(() => {});
  }, []);
  // The visible part of the canvas in canvas units, for the minimap.
  const [viewRect, setViewRect] = useState({ x: 0, y: 0, width: 0, height: 0 });
  const [commandCopied, setCommandCopied] = useState(false);

  const {
    state: nodes,
    setState: setNodes,
    setTransient: setNodesTransient,
    reset: resetNodes,
    commitToHistory,
    undo,
    redo,
    canUndo,
    canRedo,
  } = useHistory<ComponentNode[]>([]);
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [designSystemPrompt, setDesignSystemPrompt] = useState<string>('');
  const [projectContext, setProjectContext] = useState<ProjectContext>(DEFAULT_PROJECT_CONTEXT);
  const [isContextPopUpOpen, setIsContextPopUpOpen] = useState(false);

  // The tool that is on. It stays on until it is switched off, so one comment
  // after another needs no trip back to the bar.
  const [tool, setTool] = useState<Tool>(null);
  // The comment being written: on which sketch, and about which element of it.
  const [composingId, setComposingId] = useState<string | null>(null);
  const [picked, setPicked] = useState<{ nodeId: string; element: SelectedElementInfo } | null>(null);
  // One draft per sketch, so looking at another one doesn't cost what was typed.
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  // The comment being read, opened from its pin or from the list.
  const [activeComment, setActiveComment] = useState<{ nodeId: string; commentId: string } | null>(null);
  // Naming another element in a comment or a reply: where in it the next click goes.
  const [pointing, setPointing] = useState<{ at: number; typed: boolean } | null>(null);
  // An element of a path under the pointer, and where the elements the open comment names are.
  const [considered, setConsidered] = useState<Place | null>(null);
  const [refPlaces, setRefPlaces] = useState<Record<string, RefPlace[]>>({});
  const handleRefPlaces = useCallback((nodeId: string, places: RefPlace[]) => {
    setRefPlaces((prev) => (places.length || prev[nodeId]?.length ? { ...prev, [nodeId]: places } : prev));
  }, []);
  const [caret, setCaret] = useState<{ at: number } | null>(null);
  // Which version of its design each card shows. Only looking: nothing is saved until one is kept.
  const [views, setViews] = useState<Record<string, string | null>>({});
  const drawn = (node: ComponentNode) => drawnNode(node, views[node.id] ?? null);
  const [copied, setCopied] = useState(false);
  const canOpenPages = !STATIC && !currentShare();
  const [pagesOpen, setPagesOpen] = useState(false);

  // The comment list lies over the canvas's right side; fitting, new sketches
  // and the action bar steer clear of it.
  const [listOpen, setListOpenState] = useState<boolean>(readListOpen);
  const listClearance = listOpen ? LIST_WIDTH : 0;
  const setListOpen = (open: boolean) => {
    setListOpenState(open);
    try {
      window.localStorage.setItem(LIST_STORAGE_KEY, open ? 'open' : 'closed');
    } catch {
      // Storage can be unavailable (private mode); the list still works.
    }
  };

  const canvasRef = useRef<HTMLDivElement>(null);

  const saveData = useMemo(
    () => ({ name: projectName, nodes, designSystemPrompt, projectContext }),
    [projectName, nodes, designSystemPrompt, projectContext]
  );

  const saveDataRef = useRef(saveData);
  saveDataRef.current = saveData;
  const { saveStatus, saveNow, markSaved, readBetweenSaves, baseRef, isDirty } = usePersistence({
    projectId: projectId || null,
    data: saveData,
    enabled: !pageLoading,
    onSaved: (sent, stored) => takeInRef.current(sent, stored),
  });

  // A version of the project from disk, merged into what's on screen against
  // `base`, the version this tab last knew.
  const takeInRef = useRef<(base: PersistenceData, project: Project) => void>(() => {});
  takeInRef.current = (base, project) => {
    const incoming = toSaveData(project);
    // Our own save coming back, or nothing new.
    if (same(incoming, base) && !project.kept?.length) return;

    const local = saveDataRef.current;
    const { nodes: merged, kept } = mergeSketches({ base: base.nodes, local: local.nodes, incoming: incoming.nodes });
    // Project-level fields: the incoming value, unless edited here since.
    const pick = <K extends keyof PersistenceData>(key: K): PersistenceData[K] =>
      same(local[key], base[key]) ? incoming[key] : local[key];
    const changes = diffSketches(local.nodes, merged);

    // Disk now holds `incoming`; whatever was kept from here still differs
    // from it, so autosave writes just that back.
    markSaved(incoming);
    // The agent's version replaces history: undo must not quietly revert what
    // it wrote (and autosave the revert).
    if (!same(merged, local.nodes)) resetNodes(merged);
    setProjectName(pick('name'));
    setDesignSystemPrompt(pick('designSystemPrompt'));
    setProjectContext(pick('projectContext'));
    const overruled = new Set([...kept, ...(project.kept || [])]).size;
    if (changes.length || overruled) announceRef.current(changes, overruled);
  };

  const isSaving = saveStatus === 'saving';
  // A failed save must not be a small red icon in the corner.
  const saveNowRef = useRef(saveNow);
  saveNowRef.current = saveNow;
  useEffect(() => {
    if (saveStatus === 'error') {
      showToast({
        message: "Couldn't save. Your changes are still in this tab.",
        tone: 'error',
        action: { label: 'Try again', onClick: () => void saveNowRef.current() },
      });
    } else if (saveStatus === 'saved') setToast((t) => (t?.tone === 'error' ? null : t));
  }, [saveStatus, showToast]);

  // Tells the file bar that project data on disk may have changed, so it
  // re-reads each open file's name, comment count and repo state.
  const [filesRefreshKey, setFilesRefreshKey] = useState(0);
  useEffect(() => {
    if (saveStatus === 'saved') setFilesRefreshKey((k) => k + 1);
  }, [saveStatus]);

  const dragStartNodesRef = useRef<ComponentNode[]>([]);
  // Pointer moves fire far faster than the canvas can lay out a frame full of
  // iframes, so they are coalesced onto animation frames instead of each one
  // triggering its own render.
  const pendingSampleRef = useRef<PointerSample | null>(null);
  const moveFrameRef = useRef<number | null>(null);
  // Distinguishes a real drag/resize from a plain click, and remembers whether the
  // node was already selected before this mousedown — see the comment above the
  // window-listener effect below for why this matters.
  const interactionMovedRef = useRef(false);
  const suppressClickRef = useRef(false);
  const wasSelectedBeforeInteractionRef = useRef(false);
  const [dragState, setDragState] = useState<DragState>({ isDragging: false, nodeId: null, startX: 0, startY: 0, initialNodeX: 0, initialNodeY: 0 });
  const [resizeState, setResizeState] = useState<ResizeState>({ isResizing: false, nodeId: null, handle: null, startX: 0, startY: 0, initialX: 0, initialY: 0, initialWidth: 0, initialHeight: 0 });
  const [canvasDrag, setCanvasDrag] = useState<{ active: boolean; startX: number; startY: number; scrollLeft: number; scrollTop: number }>({ active: false, startX: 0, startY: 0, scrollLeft: 0, scrollTop: 0 });

  const selectedNode = nodes.find((n) => n.id === selectedNodeId) || null;
  const styleBlocked = (selectedNode ? canStyleSketch(drawn(selectedNode)) : nodes.some((n) => canStyleSketch(drawn(n))))
    ? null
    : selectedNode
      ? "Only a sketch's own code can be styled here, and this one isn't drawn from it"
      : 'No sketch on this canvas has code to style yet';
  // While any gesture runs, previews stop taking pointer events: an iframe that
  // still accepts them swallows every move once the cursor crosses it, which is
  // what used to make a resize stall mid-drag over a preview.
  const isGesturing = dragState.isDragging || resizeState.isResizing || canvasDrag.active;

  // --- Load Project on Mount ---
  useEffect(() => {
    if (!projectId) {
      setLoadError('No project ID provided');
      setPageLoading(false);
      return;
    }

    const loadProject = async () => {
      try {
        await recoverUnsaved(projectId);
        const project = await getProject(projectId);
        const loaded = toSaveData(project);
        setProjectName(loaded.name);
        // A fresh history: undo must not walk back past the load to an empty canvas.
        resetNodes(loaded.nodes);
        setDesignSystemPrompt(loaded.designSystemPrompt);
        setProjectContext(loaded.projectContext);
        // What was just read is what's on disk, so opening a file saves nothing.
        markSaved(loaded);
        setPageLoading(false);
      } catch (err) {
        console.error('Failed to load project:', err);
        // fetch throws a TypeError when nothing answers at all.
        setLoadError(
          err instanceof TypeError
            ? "Klose's server isn't answering. Check that it is still running in your terminal, then try again."
            : err instanceof Error && err.message ? err.message : "Klose couldn't read it."
        );
        setPageLoading(false);
      }
    };

    loadProject();
  }, [projectId]);

  // Live-refresh nodes written by an external process (e.g. the /klose agent) while this tab is open.
  useEffect(() => {
    if (!projectId) return;
    return subscribeProjectChanges(() => {
      setFilesRefreshKey((k) => k + 1);
      readBetweenSaves(
        () => getProject(projectId),
        (project) => {
          if (baseRef.current) takeInRef.current(baseRef.current, project);
        }
      )
        .catch(() => {
          // Ignore — the next successful poll/save will reconcile.
        });
    });
  }, [projectId]);

  // --- Helpers ---
  const smartPlaceNode = (width: number, height: number): { x: number; y: number } => {
    if (canvasRef.current) {
      const { scrollLeft, scrollTop } = currentView();
      const free = freeArea(viewportSize(), insets);

      const centerX = Math.max(0, (scrollLeft + free.x + free.width / 2) / zoom - width / 2);
      const centerY = Math.max(0, (scrollTop + free.y + free.height / 2) / zoom - height / 2);

      return freePlace({ x: centerX, y: centerY, width, height }, nodes, { gap: GRID_SIZE * 2, grid: GRID_SIZE });
    }
    return { x: 100, y: 100 };
  };

  const handleAddSketch = () => {
    const pos = smartPlaceNode(DEFAULT_NODE_WIDTH, DEFAULT_NODE_HEIGHT);
    const node: ComponentNode = {
      id: Math.random().toString(36).substring(7),
      name: 'New sketch',
      description: '',
      x: pos.x,
      y: pos.y,
      width: DEFAULT_NODE_WIDTH,
      height: DEFAULT_NODE_HEIGHT,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      status: 'sketch',
    };
    setNodes((prev) => [...prev, node]);
    setSelectedNodeId(node.id);
    // It is described first: a comment box beside it would take what is typed.
    setTool(null);
    describeRef.current = node.id;
  };
  // A new sketch is there to be described: once it is on the canvas it is brought where it can be read, with its field ready.
  const describeRef = useRef<string | null>(null);
  useEffect(() => {
    const id = describeRef.current;
    const node = id && nodes.find((n) => n.id === id);
    if (!node) return;
    describeRef.current = null;
    if (!isInView(node)) goToNode(node);
    canvasRef.current?.querySelector<HTMLElement>(`[data-node-id="${node.id}"] textarea`)?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodes]);

  /** A real page of the app as a card, wide enough to be used. */
  const handleOpenPage = ({ route, file, url }: { route: string; file: string; url: string }) => {
    const node: ComponentNode = {
      id: Math.random().toString(36).substring(7),
      name: route,
      description: file ? `The ${route} page (${file}).` : `The ${route} page.`,
      ...placeNode(nodesRef.current, PAGE_CARD),
      createdAt: Date.now(),
      updatedAt: Date.now(),
      status: 'sketch',
      route,
      url,
    };
    setNodes((prev) => [...prev, node]);
    setPagesOpen(false);
    showNodeRef.current = node.id;
  };

  const canvas = canvasSize(nodes);

  // --- Recording a flow: every screen something is pressed on becomes a card ---
  const stage = useStage();
  const [recording, setRecording] = useState<{ nodeId: string; name: string; screens: number; last: string | null; saving: boolean } | null>(null);
  const recordedRef = useRef<RecordedEvent[]>([]);
  const shotRef = useRef<(() => Promise<Shot | null>) | null>(null);
  const flowGraph = useFlowGraph(canOpenPages && nodes.some((n) => n.url && n.route));

  const handleRecord = async (nodeId: string) => {
    setTool(null);
    setComposingId(null);
    setActiveComment(null);
    setPagesOpen(false);
    recordedRef.current = [];
    // It starts from the stand-in data as it is written, so it can be played back from there.
    if (stage.phase === 'ready') await resetStage(recordingWorld(nodeId)).catch(() => {});
    setSelectedNodeId(nodeId);
    setRecording({ nodeId, name: '', screens: 1, last: null, saving: false });
  };
  const handleRecorded = (event: RecordedEvent) => {
    recordedRef.current.push(event);
    const leaves = event.step.kind === 'click' || event.step.kind === 'key';
    const last = stepText(event.step);
    setRecording((r) => r && { ...r, screens: r.screens + (leaves ? 1 : 0), last: last[0].toUpperCase() + last.slice(1) });
  };
  const handleSaveRecording = async () => {
    const source = nodesRef.current.find((n) => n.id === recording?.nodeId);
    if (!recording || !source?.url) return setRecording(null);
    setRecording({ ...recording, saving: true });
    try {
      // The last screen first: the page may still be moving on.
      const shot = await shotRef.current?.().catch(() => null);
      const events = await Promise.all(recordedRef.current.map(async (e) => ({ ...e, picture: await e.picture })));
      const fits = (picture: string | null | undefined) => (picture && picture.startsWith('data:image/png;base64,') && picture.length <= MAX_SNAPSHOT_CHARS ? picture : null);
      const end = events[events.length - 1];
      const screens = screensOf(
        events.map((e) => ({ ...e, picture: fits(e.picture) })),
        shot ? { ...shot, picture: fits(shot.picture) } : { path: end.path, heading: end.heading, picture: null }
      );
      const name = recording.name.trim() || `Flow from ${source.route || source.name}`;
      const added = recordedNodes({
        screens,
        source,
        name,
        at: flowPlace(nodesRef.current, source),
        newId: () => Math.random().toString(36).substring(2, 9),
        routeOf: (path: string) => (flowGraph ? matchRoute(path, flowGraph.routes) : null),
      }) as ComponentNode[];
      setNodes((prev) => [...prev, ...added]);
      setSelectedNodeId(null);
      showNodeRef.current = added.map((n) => n.id);
      setRecording(null);
      const cut = tidySteps(events.map((e) => e.step)).length > MAX_RECORDED_STEPS;
      showToast({ message: `Saved “${name}”, ${added.length} screen${added.length === 1 ? '' : 's'}${cut ? `. It holds the first ${MAX_RECORDED_STEPS} things you did.` : ''}` });
    } catch (err) {
      setRecording((r) => r && { ...r, saving: false });
      showToast({ message: err instanceof Error ? err.message : 'The recording could not be saved', tone: 'error' });
    }
  };
  // The page it was made on is gone: so is the recording.
  useEffect(() => {
    if (recording && !nodes.some((n) => n.id === recording.nodeId)) setRecording(null);
  }, [nodes, recording]);

  // Shown once it is on the canvas: its place isn't known to the view before.
  const showNodeRef = useRef<string | string[] | null>(null);
  useEffect(() => {
    const show = showNodeRef.current;
    if (!show) return;
    const ids = typeof show === 'string' ? [show] : show;
    const found = nodes.filter((n) => ids.includes(n.id));
    if (found.length !== ids.length) return;
    showNodeRef.current = null;
    if (typeof show === 'string') return fitNode(show);
    const bounds = boundsOf(found);
    if (bounds) applyView(fitView(bounds, viewportSize(), { padding: 48, insets, margin: CANVAS_MARGIN }), true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodes]);

  const handleUpdateNode = (id: string, updates: Partial<ComponentNode>) => {
    // settleApproval: editing a flow frame's code takes back its approval (the server does the same).
    setNodes((prev) => prev.map((n) => (n.id === id ? settleApproval(n, { ...n, ...updates, updatedAt: Date.now() }) : n)));
  };

  // A style change is saved at once, not after the autosave pause: a sketch
  // drawn by the dev server only shows it once its file is rewritten.
  const saveStyleRef = useRef(false);
  const handleStyleCode = (id: string, code: string, variantId: string | null) => {
    saveStyleRef.current = true;
    const node = nodesRef.current.find((n) => n.id === id);
    handleUpdateNode(id, variantId ? { variants: node?.variants?.map((v) => (v.id === variantId ? { ...v, code } : v)) } : { code });
  };
  useEffect(() => {
    if (!saveStyleRef.current) return;
    saveStyleRef.current = false;
    void saveNow();
  }, [nodes, saveNow]);

  /**
   * Resizes a sketch frame, keeping it inside the canvas and above the minimum.
   * Used by the inspector's size fields and by "fit to preview" on the frame.
   */
  const handleResizeNode = (id: string, size: { width?: number; height?: number }) => {
    setNodes((prev) =>
      prev.map((n) => {
        if (n.id !== id) return n;
        const width = Math.round(
          clamp(size.width ?? n.width, MIN_NODE_WIDTH, canvasSize(prev).canvasWidth - n.x)
        );
        const height = Math.round(
          clamp(size.height ?? n.height, MIN_NODE_HEIGHT, canvasSize(prev).canvasHeight - n.y)
        );
        if (width === n.width && height === n.height) return n;
        return { ...n, width, height, updatedAt: Date.now() };
      })
    );
  };

  const handleFitToContent = (id: string, width: number, height: number) => {
    handleResizeNode(id, { width, height });
  };

  /** An element was clicked with a tool on: that is what the slip is about now. */
  const handlePick = (nodeId: string, element: SelectedElementInfo | null) => {
    setSelectedNodeId(nodeId);
    setActiveComment(null);
    if (!element) return;
    setPicked({ nodeId, element });
    setComposingId(nodeId);
  };

  /** The slip that is open, as the key of its draft and the sketch it is on. */
  const writing = activeComment ? { draft: activeComment.commentId, nodeId: activeComment.nodeId } : composingId ? { draft: composingId, nodeId: composingId } : null;
  const readComment = activeComment && nodes.find((n) => n.id === activeComment.nodeId)?.comments?.find((c) => c.id === activeComment.commentId);
  const knownRefs = readComment ? threadRefs(readComment) : [];
  const setDraft = (key: string, draft: Draft) => setDrafts((prev) => ({ ...prev, [key]: draft }));
  // It is over once anything else is: another tool, another comment, another sketch.
  useEffect(() => {
    setPointing(null);
    setCaret(null);
  }, [tool, composingId, activeComment, picked, selectedNodeId]);

  /** An element was clicked to be named in what is being written, in this sketch or any other. */
  const handlePointAt = (nodeId: string, around: SelectedElementInfo[], variantId: string | null) => {
    if (!pointing || !writing) return;
    const { caret: at, ...draft } = insertRef(
      { ...(drafts[writing.draft] || NO_DRAFT), known: knownRefs, at: pointing.at, typed: pointing.typed },
      { around, nodeId: nodeId === writing.nodeId ? undefined : nodeId, variant: variantId ?? undefined }
    );
    setDraft(writing.draft, draft);
    setPointing(null);
    setCaret({ at });
  };

  /** What the open comment names, by the sketch it is in. */
  const openDraft = writing && drafts[writing.draft];
  const refsByNode = useMemo(() => {
    const byNode: Record<string, ElementRef[]> = {};
    if (!writing) return byNode;
    const refs = [...knownRefs, ...(openDraft ? usedRefs(openDraft.text, openDraft.refs) : [])];
    for (const ref of refs.filter((r, i) => refs.findIndex((other) => other.name === r.name) === i)) (byNode[ref.nodeId ?? writing.nodeId] ??= []).push(ref);
    return byNode;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [writing?.draft, writing?.nodeId, readComment, openDraft]);

  /** Brings an element the open comment names into view, in the version it is in. */
  const handleShowRef = (ref: ElementRef) => {
    const node = nodes.find((n) => n.id === (ref.nodeId ?? writing?.nodeId));
    if (!node) return showToast({ message: 'The sketch it was in is gone.' });
    const variant = versionOf(node, ref);
    const there = (views[node.id] ?? null) === variant && refPlaces[node.id]?.find((p) => p.name === ref.name);
    setViews((prev) => ({ ...prev, [node.id]: variant }));
    const rect = there ? { ...there, x: node.x + there.x, y: node.y + there.y } : node;
    applyView(fitView(rect, viewportSize(), { padding: 24, maxZoom: zoomRef.current, insets, margin: CANVAS_MARGIN }), true);
  };

  const handleTool = (next: Tool) => {
    setTool(next);
    setPicked(null);
    setActiveComment(null);
    setComposingId(next === 'comment' ? selectedNodeId : null);
  };
  const handleCommentTool = () => handleTool(tool === 'comment' ? null : 'comment');
  const handleStyleTool = () => handleTool(tool === 'style' ? null : 'style');

  /** Closes the slip. The comment tool stays on; Style has nothing left to do without its panel. */
  const handleCloseSlip = () => {
    if (tool === 'style') setTool(null);
    setActiveComment(null);
    setComposingId(null);
    setPicked(null);
  };

  /** A draft's references as they are saved, if it makes any. */
  const refsIn = (key: string, text: string) => {
    const refs = savedRefs(text, drafts[key]?.refs);
    return refs.length ? { refs } : {};
  };

  const handleAddComment = (nodeId: string, text: string, element: SelectedElementInfo | null, variantId: string | null) => {
    const comment: Comment = {
      id: Math.random().toString(36).substring(7),
      text,
      createdAt: Date.now(),
      ...(element ? { element } : {}),
      ...refsIn(nodeId, text),
      ...(variantId ? { variant: variantId } : {}),
    };
    setNodes((prev) =>
      prev.map((n) => (n.id === nodeId ? { ...n, comments: [...(n.comments || []), comment], updatedAt: Date.now() } : n))
    );
    setCommented(true);
    try {
      window.localStorage.setItem(COMMENTED_KEY, 'yes');
    } catch {
      // The hint comes back next time; nothing else depends on it.
    }
    setDraft(nodeId, NO_DRAFT);
    setPicked(null);
    setComposingId(null);
  };

  const handleReply = (nodeId: string, commentId: string, text: string) => {
    const now = Date.now();
    const reply = { id: Math.random().toString(36).substring(7), text, by: 'user' as const, createdAt: now, ...refsIn(commentId, text) };
    setNodes((prev) => prev.map((n) => (n.id === nodeId ? { ...n, comments: n.comments?.map((c) => (c.id === commentId ? withReply(c, reply) : c)), updatedAt: now } : n)));
    setDraft(commentId, NO_DRAFT);
  };

  /** Another version of a card's design comes up; what was pointed at was in the last one. */
  const handleView = (nodeId: string, variantId: string | null) => {
    setSelectedNodeId(nodeId);
    setPicked(null);
    setActiveComment(null);
    setViews((prev) => ({ ...prev, [nodeId]: variantId }));
  };

  /** One version is the one. On a sketch it becomes the sketch; what is already in the repo is for the agent to build. */
  const handleKeep = (nodeId: string, variantId: string | null) => {
    const node = nodesRef.current.find((n) => n.id === nodeId);
    if (!node) return;
    const name = variantId ? `version ${variantLetter(node, variantId)}` : 'the original';
    const forAgent = isReal(node) && variantId;
    setNodes((prev) => prev.map((n) => (n.id === nodeId ? settleApproval(n, keepVariant(n, variantId)) : n)));
    if (!forAgent) setViews((prev) => ({ ...prev, [nodeId]: null }));
    setPicked(null);
    setActiveComment(null);
    showToast({
      message: forAgent ? `Picked ${name}. Copy it for your agent to build.` : `Kept ${name}.`,
      action: {
        label: 'Undo',
        onClick: () => {
          // Only what keeping changed: anything done since stays.
          setNodes((prev) => prev.map((n) => (n.id === nodeId ? { ...unkeepVariant(n, node), updatedAt: Date.now() } : n)));
          setViews((prev) => ({ ...prev, [nodeId]: variantId }));
        },
      },
    });
  };

  const handleDeleteComment = (nodeId: string, commentId: string) => {
    const before = nodesRef.current.find((n) => n.id === nodeId)?.comments || [];
    const index = before.findIndex((c) => c.id === commentId);
    if (index < 0) return;
    const comment = before[index];
    showToast({
      message: 'Deleted the comment.',
      action: {
        label: 'Undo',
        onClick: () =>
          setNodes((prev) =>
            prev.map((n) => {
              const now = n.comments || [];
              if (n.id !== nodeId || now.some((c) => c.id === commentId)) return n;
              return { ...n, comments: [...now.slice(0, index), comment, ...now.slice(index)], updatedAt: Date.now() };
            })
          ),
      },
    });
    setNodes((prev) =>
      prev.map((n) =>
        n.id === nodeId ? { ...n, comments: (n.comments || []).filter((c) => c.id !== commentId), updatedAt: Date.now() } : n
      )
    );
    setActiveComment((prev) => (prev?.commentId === commentId ? null : prev));
  };

  /** A pin was clicked: open its comment beside it, or close it again. */
  const handlePinClick = (nodeId: string, commentId: string) => {
    if (tool === 'style') setTool(null);
    setSelectedNodeId(nodeId);
    setPicked(null);
    setComposingId(null);
    setActiveComment((prev) => (prev?.commentId === commentId ? null : { nodeId, commentId }));
  };

  // What a slip shows belongs to one sketch. With the comment tool on, selecting
  // another opens a comment on that one.
  useEffect(() => {
    const reading = activeComment?.nodeId === selectedNodeId;
    if (!reading) setActiveComment(null);
    setPicked((prev) => (prev?.nodeId === selectedNodeId ? prev : null));
    setComposingId(tool === 'comment' && !reading ? selectedNodeId : null);
    // Styling needs a sketch drawn from its own code.
    const node = nodesRef.current.find((n) => n.id === selectedNodeId);
    if (tool === 'style' && node && !canStyleSketch(drawn(node))) setTool(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedNodeId, selectedNodeId && views[selectedNodeId]]);

  /** Deletes at once, with Undo in a toast rather than a confirm dialog in the way. */
  const handleDeleteNode = (id: string) => {
    const index = nodesRef.current.findIndex((n) => n.id === id);
    if (index < 0) return;
    const node = nodesRef.current[index];
    setNodes((prev) => prev.filter((n) => n.id !== id));
    if (selectedNodeId === id) setSelectedNodeId(null);
    const fileNote = node.status === 'built' && node.builtFilePath ? ` ${node.builtFilePath} is untouched.` : '';
    showToast({
      message: `Deleted "${node.name || 'Untitled sketch'}".${fileNote}`,
      action: {
        label: 'Undo',
        onClick: () =>
          setNodes((prev) => (prev.some((n) => n.id === id) ? prev : [...prev.slice(0, index), node, ...prev.slice(index)])),
      },
    });
  };

  // --- Jev: classification, triage, token check ---
  // The server writes its answers into the project file; they are also applied
  // here straight away (without a history entry), so a sketch with unsaved
  // edits keeps them instead of having the next autosave write them away.

  const handleClassify = async (nodeId?: string) => {
    if (!projectId) return;
    try {
      const result = await classifySketches(projectId, nodeId ? [nodeId] : undefined);
      const byId = new Map(result.sketches.filter((s) => s.classification).map((s) => [s.id, s.classification!]));
      setNodesTransient((prev) => prev.map((n) => (byId.has(n.id) ? { ...n, classification: byId.get(n.id) } : n)));
      const flagged = result.sketches.filter((s) => s.overlaps.length > 0);
      const { classified, cached, failed, classifiedPrimitives } = result.summary;
      const parts = [];
      if (nodeId && byId.size === 1) {
        const c = byId.get(nodeId)!;
        parts.push(`Jev: ${c.role} · ${c.kind}`);
      } else parts.push(`Jev classified ${classified} sketch${classified === 1 ? '' : 'es'}${cached ? ` (${cached} already known)` : ''}`);
      if (flagged.length) parts.push(`${flagged.length} look${flagged.length === 1 ? 's' : ''} like a primitive the repo already has`);
      else if (!classifiedPrimitives) parts.push('classify the repo\'s components first to compare against its primitives');
      if (failed) parts.push(`${failed} failed${result.summary.error ? `: ${result.summary.error}` : ''}`);
      showToast({ message: parts.join(' · ') });
    } catch (err) {
      showToast({ message: `Jev couldn't classify: ${err instanceof Error ? err.message : 'request failed'}` });
    }
  };

  const handleTriage = async (nodeIds?: string[]) => {
    if (!projectId) return;
    try {
      const result = await triageFeedback(projectId, nodeIds);
      const byComment = new Map(result.feedback.filter((f) => f.triage).map((f) => [f.commentId, f.triage!]));
      setNodesTransient((prev) =>
        prev.map((n) => {
          if (!(n.comments || []).some((c) => byComment.has(c.id))) return n;
          return { ...n, comments: (n.comments || []).map((c) => (byComment.has(c.id) ? { ...c, triage: byComment.get(c.id) } : c)) };
        })
      );
      const { triaged, cached, failed, error } = result.summary;
      const scoped = nodeIds ? nodesRef.current.filter((n) => nodeIds.includes(n.id)) : nodesRef.current;
      const line = triageSummaryLine(scoped.map((n) => ({ ...n, comments: (n.comments || []).map((c) => (byComment.has(c.id) ? { ...c, triage: byComment.get(c.id) } : c)) })));
      const parts = [`Jev triaged ${triaged} comment${triaged === 1 ? '' : 's'}${cached ? ` (${cached} already known)` : ''}`];
      if (line) parts.push(line);
      if (failed) parts.push(`${failed} failed${error ? `: ${error}` : ''}`);
      showToast({ message: parts.join(' · ') });
    } catch (err) {
      showToast({ message: `Jev couldn't triage: ${err instanceof Error ? err.message : 'request failed'}` });
    }
  };

  const handleLint = (nodeId: string) => lintNode(projectId!, nodeId, jevAvailable);

  /** Resolve a comment by hand, or reopen one (it then counts as new, so the next copy sends it again). */
  const handleSetResolved = (nodeId: string, commentId: string, resolved: boolean) => {
    setNodes((prev) =>
      prev.map((n) => {
        if (n.id !== nodeId) return n;
        const comments = (n.comments || []).map((c) => {
          if (c.id !== commentId) return c;
          if (resolved) return { ...c, resolvedAt: Date.now() };
          const { resolvedAt, resolution, sentAt, ...open } = c;
          return open;
        });
        return { ...n, comments, updatedAt: Date.now() };
      })
    );
    if (resolved) setActiveComment((prev) => (prev?.commentId === commentId ? null : prev));
  };

  /** Puts comments on the clipboard as text for the agent, and marks them sent. */
  const copyComments = async (from: ComponentNode[], ids: Set<string>): Promise<boolean> => {
    try {
      await navigator.clipboard.writeText(buildFeedbackText({ projectId: projectId!, projectName, nodes: from, only: ids, sketches: nodesRef.current }));
    } catch {
      showToast({ message: "Couldn't copy: the browser blocked the clipboard.", tone: 'error' });
      return false;
    }
    setNodes((prev) => {
      const next = markSent(prev, ids);
      return next.every((n, i) => n === prev[i]) ? prev : next;
    });
    showToast({ message: 'Copied. Now paste it into the chat with your agent.' });
    return true;
  };
  /** Asks for a sketch that is only described so far. */
  const handleAskToDraw = async (nodeId: string, description: string) => {
    const node = nodesRef.current.find((n) => n.id === nodeId);
    if (!node) return;
    try {
      await navigator.clipboard.writeText(buildDrawText({ projectId: projectId!, projectName, node: { ...node, description } }));
      showToast({ message: 'Copied. Paste it into the chat with your agent, and the sketch appears here.' });
    } catch {
      showToast({ message: "Couldn't copy: the browser blocked the clipboard.", tone: 'error' });
    }
  };
  /** What the agent hasn't been given yet, or everything open once it has it all. */
  const copyForAgent = async (from: ComponentNode[]) => {
    const { ids } = commentsToSend(from);
    if (!(await copyComments(from, ids))) return false;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
    return true;
  };

  const handleDuplicateNode = (id: string) => {
    const node = nodes.find((n) => n.id === id);
    if (!node) return;
    const newNode: ComponentNode = {
      ...node,
      id: Math.random().toString(36).substring(7),
      x: node.x + 40,
      y: node.y + 40,
      name: `${node.name} (Copy)`,
      status: 'sketch',
      builtFilePath: undefined,
      // A copy is a card of its own: not a second screen at the same place in the flow, nor a second choice.
      recorded: undefined,
      variants: node.variants?.map(({ chosen: _chosen, sentAt: _sent, ...v }) => v),
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    setNodes((prev) => [...prev, newNode]);
    setSelectedNodeId(newNode.id);
  };

  const handleSaveDesignSystem = (prompt: string) => {
    setDesignSystemPrompt(prompt);
  };

  const handleSaveProject = () => saveNow();

  const handleNavigate = async (path: string) => {
    if (projectId && isDirty) {
      await saveNow();
    }
    navigate(path);
  };

  const handleFlush = async () => {
    if (isDirty) await saveNow();
  };

  const handleSelectFromList = (id: string) => {
    const node = nodesRef.current.find((n) => n.id === id);
    if (node && canvasRef.current) {
      setSelectedNodeId(id);
      goToNode(node);
      resettle();
    }
  };

  /** Centres a sketch: at the zoom there is, or closer when that shows only a thumbnail. */
  const goToNode = (node: ComponentNode) => {
    if (zoomRef.current < READABLE_ZOOM) return applyView(fitView(node, viewportSize(), { padding: 24, insets, margin: CANVAS_MARGIN }), true);
    const free = freeArea(viewportSize(), insets);
    applyView(
      {
        zoom: zoomRef.current,
        scrollLeft: (node.x + node.width / 2) * zoomRef.current - free.x - free.width / 2,
        scrollTop: (node.y + node.height / 2) * zoomRef.current - free.y - free.height / 2,
      },
      true
    );
  };

  /** Whether all of a sketch can be seen, and read. */
  const isInView = (node: ComponentNode) => {
    const view = currentView();
    const free = freeArea(viewportSize(), insets);
    const left = node.x * view.zoom - view.scrollLeft;
    const top = node.y * view.zoom - view.scrollTop;
    return view.zoom >= READABLE_ZOOM && left >= free.x && top >= free.y && left + node.width * view.zoom <= free.x + free.width && top + node.height * view.zoom <= free.y + free.height;
  };

  // A slip is placed where the view has room, so it is placed again once a
  // glide to somewhere else has ended.
  const [settled, setSettled] = useState(0);
  const resettle = () => window.setTimeout(() => setSettled((n) => n + 1), prefersReducedMotion() ? 0 : 450);

  // --- Viewport: zoom, fit, minimap ---
  // A zoom change resizes the scroll content, so the scroll position that goes
  // with it can only be applied once React has laid the new size out.
  const pendingScrollRef = useRef<{ left: number; top: number } | null>(null);

  const updateViewRect = useCallback(() => {
    const el = canvasRef.current;
    if (!el) return;
    const z = zoomRef.current;
    setViewRect({ x: (el.scrollLeft - CANVAS_MARGIN.left) / z, y: (el.scrollTop - CANVAS_MARGIN.top) / z, width: el.clientWidth / z, height: el.clientHeight / z });
  }, []);

  // Views are in the canvas's space; the element's scroll starts a margin earlier.
  const currentView = () => ({
    zoom: zoomRef.current,
    scrollLeft: (canvasRef.current?.scrollLeft || 0) - CANVAS_MARGIN.left,
    scrollTop: (canvasRef.current?.scrollTop || 0) - CANVAS_MARGIN.top,
  });

  const applyView = (view: { zoom: number; scrollLeft: number; scrollTop: number }, smooth = false) => {
    const el = canvasRef.current;
    if (!el) return;
    const left = view.scrollLeft + CANVAS_MARGIN.left;
    const top = view.scrollTop + CANVAS_MARGIN.top;
    if (Math.abs(view.zoom - zoomRef.current) < 1e-6) {
      el.scrollTo({ left, top, behavior: smooth && !prefersReducedMotion() ? 'smooth' : 'auto' });
      return;
    }
    pendingScrollRef.current = { left, top };
    zoomRef.current = view.zoom;
    setZoom(view.zoom);
  };

  useLayoutEffect(() => {
    const el = canvasRef.current;
    const pending = pendingScrollRef.current;
    if (el && pending) {
      el.scrollLeft = pending.left;
      el.scrollTop = pending.top;
      pendingScrollRef.current = null;
    }
    updateViewRect();
  }, [zoom, pageLoading, updateViewRect]);

  const viewCenter = () => ({ x: (canvasRef.current?.clientWidth || 0) / 2, y: (canvasRef.current?.clientHeight || 0) / 2 });
  const zoomBy = (direction: 1 | -1) => applyView(zoomAround(currentView(), stepZoom(zoomRef.current, direction), viewCenter(), CANVAS_MARGIN));
  const resetZoom = () => applyView(zoomAround(currentView(), 1, viewCenter(), CANVAS_MARGIN));
  const slipViewFor = (node: ComponentNode): SlipView => ({
    key: `${listOpen} ${viewRect.width * zoom} ${viewRect.height * zoom} ${settled}`,
    avoid: writing?.nodeId !== node.id ? [] : nodes.flatMap((n) => (refPlaces[n.id] || []).map((p) => ({ ...p, x: n.x - node.x + p.x, y: n.y - node.y + p.y }))),
    free: () => {
      const view = currentView();
      const free = freeArea(viewportSize(), { left: 12, top: 12, right: listClearance + 12, bottom: BAR_CLEARANCE });
      return { ...free, x: free.x + view.scrollLeft - node.x * zoomRef.current, y: free.y + view.scrollTop - node.y * zoomRef.current };
    },
  });
  const viewportSize = () => ({ width: canvasRef.current?.clientWidth || 0, height: canvasRef.current?.clientHeight || 0 });
  // Fitting means in view, not behind the comment list or the bar.
  const insets = { left: window.innerWidth < 640 ? 0 : SIZE_PANEL_CLEARANCE, top: TOOLBAR_CLEARANCE, right: listClearance, bottom: BAR_CLEARANCE };
  const fitAll = (smooth = true) => {
    const bounds = boundsOf(nodesRef.current);
    if (bounds) applyView(fitView(bounds, viewportSize(), { padding: 24, insets, margin: CANVAS_MARGIN }), smooth);
  };
  // A file opens with everything on it in view.
  useLayoutEffect(() => {
    if (pageLoading || loadError) return;
    if (nodesRef.current.length) fitAll(false);
    else applyView({ zoom: zoomRef.current, scrollLeft: 0, scrollTop: 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageLoading, loadError]);
  const fitNode = (id: string) => {
    const node = nodesRef.current.find((n) => n.id === id);
    if (!node) return;
    setSelectedNodeId(id);
    applyView(fitView(node, viewportSize(), { padding: 72, insets, margin: CANVAS_MARGIN }), true);
  };
  const navigateTo = (x: number, y: number) => {
    const el = canvasRef.current;
    if (!el) return;
    applyView({ zoom: zoomRef.current, scrollLeft: x * zoomRef.current - el.clientWidth / 2, scrollTop: y * zoomRef.current - el.clientHeight / 2 });
  };

  // ⌘/Ctrl + wheel (and trackpad pinch, which browsers report the same way)
  // zooms around the pointer. Needs a non-passive listener to stop the page zooming.
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) {
        // A plain scroll handed back by a preview (see Preview.tsx) is synthetic,
        // so the browser won't scroll for it: pan by hand.
        if (!e.isTrusted) {
          const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientHeight : 1;
          el.scrollBy(e.deltaX * unit, e.deltaY * unit);
        }
        return;
      }
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const delta = Math.max(-30, Math.min(30, e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY));
      const next = zoomRef.current * Math.exp(-delta * 0.01);
      applyView(zoomAround(currentView(), next, { x: e.clientX - rect.left, y: e.clientY - rect.top }, CANVAS_MARGIN));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageLoading]);

  // The canvas's size changes with the window, and once more when the
  // web fonts land after first paint, so it is observed, not read once.
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => updateViewRect());
    observer.observe(el);
    return () => observer.disconnect();
  }, [pageLoading, updateViewRect]);

  // When the agent writes a sketch: badge the ones it touched for a few
  // seconds, and say what happened with a way to go and look.
  const announceRef = useRef<(changes: ReturnType<typeof diffSketches>, kept: number) => void>(() => {});
  announceRef.current = (changes, kept) => {
    const ids = changes.map((c) => c.id);
    setAgentBadges((prev) => ({ ...prev, ...Object.fromEntries(changes.map((c) => [c.id, changeBadge(c)])) }));
    window.setTimeout(() => {
      setAgentBadges((prev) => {
        const next = { ...prev };
        ids.forEach((id) => delete next[id]);
        return next;
      });
    }, 8000);
    const keptNote = kept ? `Kept your unsaved edits on ${kept} sketch${kept === 1 ? '' : 'es'}.` : '';
    showToast({
      message: [summarizeChanges(changes), keptNote].filter(Boolean).join(' · '),
      tone: 'agent',
      action: {
        label: 'Show',
        onClick: () => {
          if (ids.length === 1) return fitNode(ids[0]);
          const bounds = boundsOf(nodesRef.current.filter((n) => ids.includes(n.id)));
          if (bounds) applyView(fitView(bounds, viewportSize(), { padding: 24, insets, margin: CANVAS_MARGIN }), true);
        },
      },
    });
  };

  const nudgeSelected = (dx: number, dy: number) => {
    if (!selectedNodeId) return;
    setNodes((prev) =>
      prev.map((n) => (n.id === selectedNodeId ? { ...n, ...moveFrame(n, { dx, dy, snap: false, limits: { ...FRAME_LIMITS, ...canvasSize(nodesRef.current) } }), updatedAt: Date.now() } : n))
    );
  };

  const copyKloseCommand = async () => {
    try {
      await navigator.clipboard.writeText('/klose');
      setCommandCopied(true);
      window.setTimeout(() => setCommandCopied(false), 2000);
    } catch {
      // Clipboard can be blocked; the command is on screen to type.
    }
  };

  // --- Interaction Handlers ---
  const handleCanvasPointerDown = (e: React.PointerEvent) => {
    if (dragState.isDragging || resizeState.isResizing) return;
    // Primary button / single touch only: a right-click belongs to the browser,
    // and a middle-click should not hijack the canvas either.
    if (e.button !== 0) return;
    setSelectedNodeId(null);
    setCanvasDrag({
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      scrollLeft: canvasRef.current?.scrollLeft || 0,
      scrollTop: canvasRef.current?.scrollTop || 0,
    });
  };

  const handlePointerMove = (e: PointerSample) => {
    if (canvasDrag.active && canvasRef.current) {
      const dx = e.clientX - canvasDrag.startX;
      const dy = e.clientY - canvasDrag.startY;
      canvasRef.current.scrollLeft = canvasDrag.scrollLeft - dx;
      canvasRef.current.scrollTop = canvasDrag.scrollTop - dy;
    }

    // Everything snaps to the grid unless Alt is held, which gives pixel-exact
    // control for the last nudge.
    const snap = !e.altKey;

    if (dragState.isDragging && dragState.nodeId) {
      interactionMovedRef.current = true;
      const dx = (e.clientX - dragState.startX) / zoom;
      const dy = (e.clientY - dragState.startY) / zoom;

      setNodesTransient((prev) =>
        prev.map((n) => {
          if (n.id !== dragState.nodeId) return n;
          const start = { ...n, x: dragState.initialNodeX, y: dragState.initialNodeY };
          return { ...n, ...moveFrame(start, { dx, dy, snap, limits: { ...FRAME_LIMITS, ...canvasSize(dragStartNodesRef.current) } }) };
        })
      );
    }

    if (resizeState.isResizing && resizeState.nodeId && resizeState.handle) {
      interactionMovedRef.current = true;
      const dx = (e.clientX - resizeState.startX) / zoom;
      const dy = (e.clientY - resizeState.startY) / zoom;
      const start = {
        x: resizeState.initialX,
        y: resizeState.initialY,
        width: resizeState.initialWidth,
        height: resizeState.initialHeight,
      };
      const next = resizeFrame(start, {
        handle: resizeState.handle,
        dx,
        dy,
        snap,
        // Shift on a corner keeps the frame's starting aspect ratio.
        keepRatio: e.shiftKey,
        limits: { ...FRAME_LIMITS, ...canvasSize(dragStartNodesRef.current) },
      });

      setNodesTransient((prev) =>
        prev.map((n) => (n.id === resizeState.nodeId ? { ...n, ...next } : n))
      );
    }
  };

  const handlePointerUp = () => {
    if ((dragState.isDragging || resizeState.isResizing) && dragStartNodesRef.current.length > 0) {
      // A plain click moved nothing, so there is nothing to undo.
      if (interactionMovedRef.current) commitToHistory(dragStartNodesRef.current);
      dragStartNodesRef.current = [];
    }
    // A real drag/resize just happened — the native "click" event that follows
    // this mouseup (browsers fire one whenever mousedown and mouseup land on the
    // same element, which a drag's own mouseup usually does since the node moves
    // with the cursor) must not be allowed to toggle selection off.
    if (interactionMovedRef.current) {
      suppressClickRef.current = true;
    }
    interactionMovedRef.current = false;
    setCanvasDrag((prev) => ({ ...prev, active: false }));
    setDragState((prev) => ({ ...prev, isDragging: false, nodeId: null }));
    setResizeState((prev) => ({ ...prev, isResizing: false, nodeId: null }));
  };

  // Track drag/resize/pan at the window level, not just over the canvas div.
  //
  // Binding the move/up listeners only on the canvas div means releasing the
  // pointer over a sibling overlay (the toolbar, the inspector panel) or
  // anywhere outside the div's bounds never ends the gesture — isDragging stays
  // true forever, so the node keeps "sticking" to the cursor on the next
  // move anywhere in the canvas. Window-level listeners, active only while a
  // gesture is actually in progress, always see the release.
  useEffect(() => {
    if (!dragState.isDragging && !resizeState.isResizing && !canvasDrag.active) return;

    const onMove = (e: PointerEvent) => {
      pendingSampleRef.current = {
        clientX: e.clientX,
        clientY: e.clientY,
        shiftKey: e.shiftKey,
        altKey: e.altKey,
      };
      if (moveFrameRef.current !== null) return;
      moveFrameRef.current = requestAnimationFrame(() => {
        moveFrameRef.current = null;
        const sample = pendingSampleRef.current;
        if (sample) handlePointerMove(sample);
      });
    };
    const onUp = () => handlePointerUp();

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    // Safety net: alt-tabbing or otherwise losing focus mid-drag should also end it.
    window.addEventListener('blur', onUp);

    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      window.removeEventListener('blur', onUp);
      if (moveFrameRef.current !== null) cancelAnimationFrame(moveFrameRef.current);
      moveFrameRef.current = null;
      pendingSampleRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dragState.isDragging, resizeState.isResizing, canvasDrag.active]);

  const handleDragStart = (id: string, e: React.PointerEvent) => {
    e.stopPropagation();
    const node = nodes.find((n) => n.id === id);
    if (node) {
      dragStartNodesRef.current = nodes;
      interactionMovedRef.current = false;
      wasSelectedBeforeInteractionRef.current = selectedNodeId === id;
      setDragState({ isDragging: true, nodeId: id, startX: e.clientX, startY: e.clientY, initialNodeX: node.x, initialNodeY: node.y });
      setSelectedNodeId(id);
    }
  };

  const handleResizeStart = (id: string, handle: string, e: React.PointerEvent) => {
    e.stopPropagation();
    const node = nodes.find((n) => n.id === id);
    if (node) {
      dragStartNodesRef.current = nodes;
      interactionMovedRef.current = false;
      wasSelectedBeforeInteractionRef.current = selectedNodeId === id;
      setResizeState({
        isResizing: true,
        nodeId: id,
        handle: handle as ResizeState['handle'],
        startX: e.clientX,
        startY: e.clientY,
        initialX: node.x,
        initialY: node.y,
        initialWidth: node.width,
        initialHeight: node.height,
      });
    }
  };

  // Keyboard shortcuts. The handler is re-read from a ref on every key, so it
  // always sees current state without re-binding the listener each render.
  const keyHandlerRef = useRef<(e: KeyboardEvent) => void>(() => {});
  keyHandlerRef.current = (e: KeyboardEvent) => {
    // A field that already handled the key (e.g. Escape dropping a picked element) wins.
    if (showShortcuts || e.defaultPrevented) return;
    if (e.key === 'Escape') {
      // Escape closes the innermost thing first: a panel or popup, then a mode, then the selection.
      if (isContextPopUpOpen) setIsContextPopUpOpen(false);
      else if (pagesOpen) setPagesOpen(false);
      else if (pointing) setPointing(null);
      else if (activeComment) setActiveComment(null);
      else if (picked) setPicked(null);
      else if (composingId) setComposingId(null);
      else if (tool) setTool(null);
      else setSelectedNodeId(null);
      return;
    }
    // Typing in a field (or a focused preview) owns the keyboard.
    if (isEditableTarget(e.target) || isEditableTarget(document.activeElement)) return;

    const mod = e.metaKey || e.ctrlKey;
    const key = e.key.toLowerCase();
    if (mod) {
      if (key === 'z') {
        e.preventDefault();
        if (e.shiftKey) { if (canRedo) redo(); } else if (canUndo) undo();
      } else if (key === 'y') {
        e.preventDefault();
        if (canRedo) redo();
      } else if (key === '=' || key === '+') {
        e.preventDefault();
        zoomBy(1);
      } else if (key === '-' || key === '_') {
        e.preventDefault();
        zoomBy(-1);
      } else if (key === '0') {
        e.preventDefault();
        resetZoom();
      } else if (key === 'd' && selectedNodeId) {
        e.preventDefault();
        handleDuplicateNode(selectedNodeId);
      }
      return;
    }
    if (e.altKey) return;

    // Shift+1 / Shift+2 are "!" and "@" on most layouts, so match the physical key.
    if (e.shiftKey && e.code === 'Digit1') {
      e.preventDefault();
      fitAll();
      return;
    }
    if (e.shiftKey && e.code === 'Digit2') {
      e.preventDefault();
      if (selectedNodeId) fitNode(selectedNodeId);
      return;
    }
    if (e.key === '?') {
      e.preventDefault();
      setShowShortcuts(true);
      return;
    }
    if (key === 'n' && !e.shiftKey) {
      e.preventDefault();
      handleAddSketch();
      return;
    }
    if (key === 'p' && !e.shiftKey && canOpenPages) {
      e.preventDefault();
      setPagesOpen((open) => !open);
      return;
    }
    if (key === 'c' && !e.shiftKey) {
      e.preventDefault();
      if (nodes.length) handleCommentTool();
      return;
    }
    if (key === 's' && !e.shiftKey) {
      e.preventDefault();
      if (tool === 'style' || !styleBlocked) handleStyleTool();
      return;
    }
    if (!selectedNodeId) return;
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      handleDeleteNode(selectedNodeId);
    } else if (e.key.startsWith('Arrow')) {
      e.preventDefault();
      const step = e.shiftKey ? GRID_SIZE * 10 : GRID_SIZE;
      const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
      const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
      nudgeSelected(dx, dy);
    }
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => keyHandlerRef.current(e);
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // With a tool on and nothing picked yet, say what to do next.
  // Until the first comment ever, say how to start: it is what the canvas is for.
  const pickHint = !tool && !commented && nodes.some((n) => n.code || n.url) && !nodes.some((n) => n.comments?.length)
    ? 'Press Comment, then click what should change'
    : !tool || composingId || activeComment || isGesturing || (tool === 'style' && selectedNodeId)
      ? null
      : tool === 'comment'
        ? 'Click what should change, in any sketch'
        : 'Click an element to change its look';

  // --- Loading / Error States ---
  if (pageLoading) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-app-bg">
        <Loader2 size={32} className="animate-spin text-app-primary" aria-label="Opening the file" />
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="flex h-screen w-screen flex-col items-center justify-center gap-4 bg-app-bg">
        <div className="max-w-md space-y-1 px-6 text-center">
          <h1 className="text-2xl font-bold text-app-primary">This file didn't open</h1>
          <p role="alert" className="text-base leading-snug text-app-secondary">{loadError}</p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="btn-primary"
          >
            Try again
          </button>
          <button
            type="button"
            onClick={() => navigate('/projects')}
            className="btn"
          >
            All files
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-app-bg text-app-primary">
      <div className="absolute inset-0 overflow-hidden flex flex-col">
        {projectId && (
          <FileBar
            projectId={projectId}
            projectName={projectName}
            refreshKey={filesRefreshKey}
            onFlush={handleFlush}
            onNavigate={handleNavigate}
            nodes={nodes}
            onSelectNode={handleSelectFromList}
            saveStatus={saveStatus}
            isDirty={isDirty}
            onSave={handleSaveProject}
            onOpenContext={() => setIsContextPopUpOpen(true)}
            onShowShortcuts={() => setShowShortcuts(true)}
          >
            {session?.kind === 'share' && <OnlineStatus pending={isDirty || isSaving} />}
          </FileBar>
        )}

        {isContextPopUpOpen && (
          <div
            role="dialog"
            aria-label="Notes for your agent"
            className="box slip-in absolute right-2.5 z-50 flex h-fit max-h-[calc(100vh-80px)] w-[min(420px,calc(100vw-20px))] flex-col overflow-hidden"
            style={{ top: FILE_BAR_HEIGHT + 8 }}
          >
            <div className="flex items-center justify-between px-4 pt-3">
              <h2 className="text-lg font-bold text-app-primary">Notes for your agent</h2>
              <button
                onClick={() => setIsContextPopUpOpen(false)}
                className="btn-icon"
                aria-label="Close notes for your agent"
              >
                <X size={16} />
              </button>
            </div>
            <ProjectContextPanel
              projectContext={projectContext}
              onUpdateProjectContext={setProjectContext}
              designSystemPrompt={designSystemPrompt}
              onSaveDesignSystem={handleSaveDesignSystem}
            />
          </div>
        )}

        <div
          ref={canvasRef}
          className={`absolute bottom-0 left-0 isolate overflow-auto ${canvasDrag.active ? 'cursor-grabbing' : 'cursor-default'} ${isGesturing ? 'select-none' : ''}`}
          style={{ top: FILE_BAR_HEIGHT, right: 0 }}
          onPointerDown={handleCanvasPointerDown}
          onScroll={updateViewRect}
        >
          <div
            style={{
              width: canvas.canvasWidth * zoom + CANVAS_MARGIN.left * 2,
              height: canvas.canvasHeight * zoom + CANVAS_MARGIN.top * 2,
              paddingLeft: CANVAS_MARGIN.left,
              paddingTop: CANVAS_MARGIN.top,
            }}
            className="relative"
          >
            <div
              style={{ width: canvas.canvasWidth, height: canvas.canvasHeight, transform: `scale(${zoom})`, transformOrigin: '0 0' }}
              className="relative"
            >
              <div
                className="absolute bottom-0 right-0 pointer-events-none"
                style={{
                  // The dots run on through the margin, in step with the grid.
                  left: -Math.ceil(CANVAS_MARGIN.left / zoom / GRID_SIZE) * GRID_SIZE,
                  top: -Math.ceil(CANVAS_MARGIN.top / zoom / GRID_SIZE) * GRID_SIZE,
                  backgroundImage: `radial-gradient(rgb(var(--app-grid-dot)) ${0.9 / Math.max(zoom, 0.6)}px, transparent ${1.1 / Math.max(zoom, 0.6)}px)`,
                  backgroundSize: `${GRID_SIZE}px ${GRID_SIZE}px`,
                  opacity: zoom < 0.4 ? 0 : 0.55,
                }}
              />
              {nodes.length === 0 && (
                <div
                  className="pointer-events-none absolute z-20 flex items-center justify-center"
                  style={{ left: viewRect.x, top: viewRect.y, width: viewRect.width || '100%', height: viewRect.height || '100%' }}
                >
                  <div className="box pointer-events-auto mx-4 w-full max-w-md space-y-4 p-6" style={{ transform: `scale(${1 / zoom})` }}>
                    <div className="space-y-2">
                      <h2 className="text-2xl font-bold text-app-primary">Ask your agent for a sketch</h2>
                      <p className="text-base leading-snug text-app-secondary">
                        Run this in Claude Code and describe the component you want. The agent reads your design system,
                        and its sketches appear here live as it writes them.
                      </p>
                    </div>
                    <div className="flex items-center gap-2 rounded-lg bg-app-surface-soft py-1.5 pl-3.5 pr-1.5">
                      <code className="flex-1 font-mono text-base font-medium text-app-primary">/klose</code>
                      <button
                        type="button"
                        onClick={copyKloseCommand}
                        className="btn-primary"
                      >
                        {commandCopied ? <Check size={15} /> : <Copy size={15} />}
                        {commandCopied ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                    <p className="flex items-center gap-2 text-sm text-app-muted">
                      <span className="relative flex h-2 w-2" aria-hidden="true">
                        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-app-primary opacity-60" />
                        <span className="relative inline-flex h-2 w-2 rounded-full bg-app-primary" />
                      </span>
                      Listening for changes from the agent
                    </p>
                    <div className="border-t-[1.5px] border-app-border pt-3 text-sm text-app-muted">
                      Or{' '}
                      <button type="button" onClick={handleAddSketch} className="rounded font-semibold text-app-primary underline underline-offset-2">
                        place an empty sketch
                      </button>{' '}
                      (N) and describe it yourself first.
                    </div>
                  </div>
                </div>
              )}
              <FlowArrows nodes={nodes} graph={flowGraph} selectedId={selectedNodeId} zoom={zoom} />
              {nodes.map((node) => (
                <SketchNode
                  key={node.id}
                  node={node}
                  isSelected={selectedNodeId === node.id}
                  tool={tool}
                  composing={composingId === node.id}
                  draftElement={picked?.nodeId === node.id ? picked.element : null}
                  draft={drafts[node.id] || NO_DRAFT}
                  onDraftChange={setDraft}
                  refs={refsByNode[node.id] || NO_DRAFT.refs}
                  pointing={{
                    on: !!pointing,
                    onStart: (at, typed) => setPointing({ at, typed }),
                    onStop: () => setPointing(null),
                    possible: nodes.some((n) => n.code || n.url),
                    caret,
                    onPreview: setConsidered,
                    onShow: handleShowRef,
                  }}
                  onPointAt={handlePointAt}
                  onRefPlaces={handleRefPlaces}
                  considered={considered && (considered.nodeId ?? writing?.nodeId) === node.id ? considered : null}
                  nameOf={(id) => nodes.find((n) => n.id === id)?.name || 'a sketch that is gone'}
                  activeComment={(activeComment?.nodeId === node.id && node.comments?.find((c) => c.id === activeComment.commentId && !c.resolvedAt)) || null}
                  replyDraft={(activeComment && drafts[activeComment.commentId]) || NO_DRAFT}
                  onReplyDraftChange={setDraft}
                  onReply={handleReply}
                  viewing={views[node.id] ?? null}
                  onView={handleView}
                  onKeep={handleKeep}
                  slipView={slipViewFor(node)}
                  onPick={handlePick}
                  onAddComment={handleAddComment}
                  onDetach={() => setPicked(null)}
                  onCloseSlip={handleCloseSlip}
                  onTool={handleTool}
                  onUpdate={handleUpdateNode}
                  onAskToDraw={(id, description) => void handleAskToDraw(id, description)}
                  toolbarRoom={selectedNodeId === node.id ? (viewRect.x + viewRect.width - node.x) * zoom - listClearance - 8 : undefined}
                  onKeyboardSelect={setSelectedNodeId}
                  onZoomTo={fitNode}
                  onStyleCode={handleStyleCode}
                  onResize={handleResizeNode}
                  onPinClick={handlePinClick}
                  onDeleteComment={handleDeleteComment}
                  onResolveComment={(nodeId, commentId) => handleSetResolved(nodeId, commentId, true)}
                  onCopyComment={(from, commentId) => copyComments([from], new Set([commentId]))}
                  zoom={zoom}
                  isGesturing={isGesturing}
                  isResizing={resizeState.isResizing && resizeState.nodeId === node.id}
                  onFitToContent={handleFitToContent}
                  recording={recording?.nodeId === node.id}
                  onRecord={canOpenPages && !recording ? handleRecord : undefined}
                  onRecorded={handleRecorded}
                  shotRef={shotRef}
                  agentBadge={agentBadges[node.id] || null}
                  jevAvailable={jevAvailable}
                  onClassify={jevAvailable ? handleClassify : undefined}
                  onLint={handleLint}
                  onSelect={(id, e) => {
                    e.stopPropagation();
                    // The preceding mousedown already selected this node (see
                    // handleDragStart). This click only needs to act when it was
                    // NOT the result of a drag/resize (suppressClickRef) and the
                    // node was already selected before that mousedown — i.e. a
                    // plain click on an already-selected node toggles it off.
                    if (suppressClickRef.current) {
                      suppressClickRef.current = false;
                      return;
                    }
                    if (!wasSelectedBeforeInteractionRef.current) return;
                    // With the comment tool on, it asks for a comment on the whole sketch.
                    if (tool === 'comment' && composingId !== id) {
                      setActiveComment(null);
                      setComposingId(id);
                    } else setSelectedNodeId(null);
                  }}
                  onDelete={handleDeleteNode}
                  onDuplicate={handleDuplicateNode}
                  onDragStart={handleDragStart}
                  onResizeStart={handleResizeStart}
                />
              ))}
            </div>
          </div>
        </div>

        {/* Everything at the bottom shares one row, and folds by the room it has, not by the window's. */}
        <div className="@container pointer-events-none absolute bottom-4 left-4 z-20" style={{ right: `min(${listClearance + 16}px, 100vw - 32px)` }}>
          <div className="absolute bottom-0 left-0 flex flex-col items-start gap-2 @max-[860px]:bottom-16">
            <div className="pointer-events-auto @max-[860px]:hidden">
              {/* It steps back for a comment or style box, which may need its corner. */}
              {!composingId && !activeComment && !(tool === 'style' && selectedNodeId) && <Minimap nodes={nodes} selectedNodeId={selectedNodeId} view={viewRect} onNavigate={navigateTo} />}
            </div>
            <ZoomControl
              className="pointer-events-auto"
              zoom={zoom}
              onZoomIn={() => zoomBy(1)}
              onZoomOut={() => zoomBy(-1)}
              onReset={resetZoom}
              onFit={() => fitAll()}
              canFit={nodes.length > 0}
            />
          </div>
          <div className="relative flex flex-col items-center gap-2">
            {/* On a narrow canvas the zoom control sits right above the bar: messages go above that. */}
            {(toast || pickHint) && (
              <div className="flex max-w-full justify-center @max-[860px]:mb-[52px]">
                {toast ? (
                  <Toast toast={toast} onDismiss={dismissToast} />
                ) : (
                  <p role="status" className="slip-in rounded-lg bg-app-primary px-3 py-1.5 text-[15px] font-medium text-app-surface-elevated">{pickHint}</p>
                )}
              </div>
            )}
            {pagesOpen && !recording && <PagesPanel onClose={() => setPagesOpen(false)} onOpen={handleOpenPage} opened={new Set(nodes.filter((n) => n.url && n.route).map((n) => n.route!))} />}
            <div className="pointer-events-auto max-w-full">
              {recording ? (
                <RecordBar
                  page={nodes.find((n) => n.id === recording.nodeId)?.name || 'the page'}
                  screens={recording.screens}
                  last={recording.last}
                  name={recording.name}
                  onName={(name) => setRecording((r) => r && { ...r, name })}
                  saving={recording.saving}
                  onSave={() => void handleSaveRecording()}
                  onDiscard={() => setRecording(null)}
                />
              ) : (
              <ActionBar
                tool={tool}
                onComment={handleCommentTool}
                onStyle={handleStyleTool}
                styleBlocked={tool === 'style' ? null : styleBlocked}
                canComment={nodes.length > 0}
                onAdd={handleAddSketch}
                onPages={canOpenPages ? () => setPagesOpen((open) => !open) : undefined}
                pagesOpen={pagesOpen}
                onUndo={undo}
                onRedo={redo}
                canUndo={canUndo}
                canRedo={canRedo}
                open={countOpen(nodes)}
                sendable={countForAgent(nodes)}
                waiting={countForUser(nodes)}
                fresh={countNew(nodes)}
                listOpen={listOpen}
                onToggleList={() => setListOpen(!listOpen)}
                onCopy={() => void copyForAgent(nodes)}
                copied={copied}
              />
              )}
            </div>
          </div>
        </div>
      </div>

      {listOpen && (
        <CommentList
          top={FILE_BAR_HEIGHT}
          nodes={nodes}
          selectedNodeId={selectedNodeId}
          activeCommentId={activeComment?.commentId ?? null}
          onClose={() => setListOpen(false)}
          onSelectComment={(nodeId, commentId) => {
            handleSelectFromList(nodeId);
            setTool(null);
            setComposingId(null);
            setPicked(null);
            // On the version it is about.
            const node = nodes.find((n) => n.id === nodeId);
            const comment = node?.comments?.find((c) => c.id === commentId);
            if (node && comment) setViews((prev) => ({ ...prev, [nodeId]: versionOf(node, comment) }));
            setActiveComment({ nodeId, commentId });
          }}
          onSelectNode={handleSelectFromList}
          onDeleteComment={handleDeleteComment}
          onSetResolved={handleSetResolved}
          onCopy={(node, commentId) => (commentId ? copyComments([node], new Set([commentId])) : copyForAgent([node]))}
          onTriage={jevAvailable ? () => handleTriage() : undefined}
        />
      )}
      {showShortcuts && <ShortcutsDialog onClose={() => setShowShortcuts(false)} />}
    </div>
  );
};

// Keyed by project so switching files from the file bar starts from a clean
// slate (undo history, selection, autosave baseline) instead of carrying the
// previous file's state into the next one.
const CanvasRoute: React.FC = () => {
  const { projectId } = useParams<{ projectId: string }>();
  return <CanvasPage key={projectId} />;
};

export default CanvasRoute;
