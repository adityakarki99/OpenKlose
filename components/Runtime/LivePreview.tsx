import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { AlertTriangle, Loader2, PlugZap } from 'lucide-react';
import { STATIC } from '../../lib/mode';
import { currentShare } from '../../lib/shareSession';
import { isAllowedLiveUrl } from '../../server/storeCore.js';
import { stepProblem } from '../../server/recording.js';
import { acceptFromBridge, createNonce } from '../../lib/bridgeProtocol.js';
import { readStyleTargets } from '../../lib/targeting.js';
import { draw } from '../../preview/screenshot';
import type { PinPosition, RecordedStep, SelectedElementInfo, StyleTarget } from '../../types';
import type { PreviewHandle } from './Preview';

/**
 * A card that shows a page running on this machine (a dev server) as a frame
 * in the canvas, instead of agent-written `code` in the sandbox.
 *
 * Trust: unlike <Preview>, this frame has `allow-same-origin`, so the page runs
 * with its own origin and can reach its own dev server. That is fine for the
 * user's own code on their own machine, which is why the address is held to
 * localhost (`isAllowedLiveUrl`), checked when the card is saved and again here.
 *
 * Cookie caution: browsers don't separate cookies by port, so a framed app on
 * `localhost:8081` can read every cookie set for `localhost`, including any set
 * by Klose or another local tool. Klose must never keep anything sensitive in a
 * `localhost` cookie.
 *
 * Bridge: if the page loads `klose-bridge.js` (served by Klose at
 * /klose-bridge.js), it answers a handshake and the card becomes "bridged": the
 * same element picking, comment pins, content size and screenshots as a sketch
 * card, over postMessage (lib/bridgeProtocol.js). Every message carries a nonce
 * from this frame load and must come from this frame's window and origin. A page
 * without the bridge keeps working as a plain frame.
 *
 * The strict sandbox for agent-written code (components/Runtime/Preview.tsx and
 * preview.html) is not touched by this.
 */

/** How long a page may take to fire `load` before it counts as unreachable. */
const LOAD_TIMEOUT_MS = 10_000;

/** Hello is repeated until the page answers: the bridge script may load after `load` fires. */
const HELLO_INTERVAL_MS = 400;
const HELLO_ATTEMPTS = 15;
/** A page on the stage is built when it is first asked for, which can take a while. */
const STAGE_TIMEOUT_MS = 90_000;
const CAPTURE_TIMEOUT_MS = 20000;

interface LivePreviewProps {
  url: string;
  /** PNG data URL shown when the page can't be reached (or can't be drawn). */
  snapshot?: string;
  /** Drawn when the page is down and there is no snapshot, before the "dev server not running" placeholder. */
  fallback?: React.ReactNode;
  /** Handle of the preview drawn as `fallback`: screenshots are taken from it while the page is down. */
  fallbackHandle?: React.RefObject<PreviewHandle | null>;
  /** Same rule as <Preview>: take mouse input only when the card is selected and the canvas is idle. */
  interactive?: boolean;
  title?: string;
  /** Bridged cards only, like the matching <Preview> props: */
  isInspecting?: boolean;
  onElementSelect?: (info: SelectedElementInfo, targets: StyleTarget[]) => void;
  onContentSize?: (size: { width: number; height: number }) => void;
  pinTargets?: Array<{ id: string; element: SelectedElementInfo }>;
  onPins?: (pins: PinPosition[]) => void;
  /** True once the page has answered the handshake (and false again when it is gone). */
  onBridgeChange?: (bridged: boolean) => void;
  /** Fired once per page load, when the bridge has answered: a good moment to refresh the snapshot. */
  onBridgeReady?: () => void;
  /** Watch what is done in the page (server/recording.js). */
  recording?: boolean;
  onRecorded?: (event: RecordedEvent) => void;
  /** Steps to do in the page once it is up, to bring it to where a recording was. Only on the stage. */
  replay?: RecordedStep[];
  /** Where the app this page belongs to is, when Klose can run it (services/stageService.ts). */
  app?: { phase: 'stopped' | 'starting' | 'ready' | 'failed'; onStage: boolean; log?: string[]; onStart: () => void };
}

/** Something done while recording, with the picture of the screen it was done on. */
export interface RecordedEvent {
  step: RecordedStep;
  path: string;
  heading: string;
  picture: Promise<string | null>;
}

/** The screen as it is, and where that is. */
export interface Shot {
  path: string;
  heading: string;
  picture: string | null;
}

export interface LiveHandle extends PreviewHandle {
  /** What the window shows now, once the page has come to rest. */
  shot: () => Promise<Shot | null>;
}

type Phase = 'probing' | 'loading' | 'live' | 'down';

interface PendingCapture {
  resolve: (dataUrl: string, message?: any) => void;
  reject: (error: Error) => void;
  timer: number;
}

const LivePreview = forwardRef<LiveHandle, LivePreviewProps>(function LivePreview(
  { url, snapshot, fallback, fallbackHandle, interactive = false, title, isInspecting = false, onElementSelect, onContentSize, pinTargets, onPins, onBridgeChange, onBridgeReady, recording = false, onRecorded, replay, app },
  ref
) {
  const allowed = isAllowedLiveUrl(url);
  // The hosted canvas and a shared canvas never reach the author's machine,
  // and a stranger's project must not make this browser fetch localhost.
  const mayDraw = allowed && !STATIC && !currentShare();
  const onStage = !!app?.onStage;
  const [phase, setPhase] = useState<Phase>('probing');
  const [bridged, setBridged] = useState(false);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const nonceRef = useRef<string | null>(null);
  const helloTimerRef = useRef<number | undefined>(undefined);
  const pendingRef = useRef(new Map<string, PendingCapture>());
  const bridgedRef = useRef(false);
  bridgedRef.current = bridged;
  const handlers = useRef({ onElementSelect, onContentSize, onPins, onBridgeChange, onBridgeReady, onRecorded });
  handlers.current = { onElementSelect, onContentSize, onPins, onBridgeChange, onBridgeReady, onRecorded };
  // Playing a recording back: how many steps are done, the one being done now, and what stopped it.
  const [play, setPlay] = useState<{ done: number; loads: number; problem?: string }>({ done: 0, loads: 0 });
  const actingRef = useRef<string | null>(null);
  const begunRef = useRef(false); // what it was to be done to was found, and it is being done

  // The origin messages must come from. A page that navigates the frame
  // elsewhere stops matching, so it is simply not bridged.
  const origin = (() => {
    try {
      return allowed ? new URL(url).origin : null;
    } catch {
      return null;
    }
  })();

  const postToFrame = useCallback(
    (message: Record<string, unknown>) => {
      const target = iframeRef.current?.contentWindow;
      if (!target || !origin || !nonceRef.current) return;
      target.postMessage({ klose: 'canvas', nonce: nonceRef.current, ...message }, origin);
    },
    [origin]
  );

  /** The answer to a picture the page is taking: under `id` it was asked for, or announced. */
  const awaitCapture = useCallback(
    (id: string) =>
      new Promise<{ dataUrl: string; message: any }>((resolve, reject) => {
        const timer = window.setTimeout(() => {
          pendingRef.current.delete(id);
          reject(new Error('The page took too long to produce a screenshot.'));
        }, CAPTURE_TIMEOUT_MS);
        pendingRef.current.set(id, { resolve: (dataUrl, message) => resolve({ dataUrl, message }), reject, timer });
      }),
    []
  );

  const setBridge = useCallback((value: boolean) => {
    setBridged((current) => {
      if (current !== value) handlers.current.onBridgeChange?.(value);
      return value;
    });
  }, []);

  const stopHello = useCallback(() => {
    window.clearInterval(helloTimerRef.current);
    helloTimerRef.current = undefined;
  }, []);

  /** Nobody is left to answer: whoever waits for a picture is told now, not when its time is up. */
  const dropCaptures = useCallback((why: string) => {
    pendingRef.current.forEach((entry) => {
      window.clearTimeout(entry.timer);
      entry.reject(new Error(why));
    });
    pendingRef.current.clear();
  }, []);

  // A new page load is a new handshake: fresh nonce, bridge not yet known.
  const startHandshake = useCallback(() => {
    stopHello();
    dropCaptures('The page was left before the screenshot finished.');
    setBridge(false);
    nonceRef.current = createNonce();
    let attempts = 0;
    const hello = () => {
      if (++attempts > HELLO_ATTEMPTS) return stopHello();
      postToFrame({ type: 'klose:hello' });
    };
    hello();
    helloTimerRef.current = window.setInterval(hello, HELLO_INTERVAL_MS);
  }, [postToFrame, setBridge, stopHello, dropCaptures]);

  useEffect(() => stopHello, [stopHello]);

  useImperativeHandle(
    ref,
    () => ({
      capture: (options) =>
        new Promise<string>((resolve, reject) => {
          if (!bridgedRef.current && fallbackHandle?.current) {
            fallbackHandle.current.capture(options).then(resolve, reject);
            return;
          }
          if (!bridgedRef.current) {
            reject(new Error('This page does not load klose-bridge.js, so it cannot be captured.'));
            return;
          }
          const id = `cap-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
          awaitCapture(id).then((answer) => resolve(answer.dataUrl), reject);
          postToFrame({ type: 'capture', id, scale: options?.scale ?? 2 });
        }),
      shot: async () => {
        if (!bridgedRef.current) return null;
        const id = `shot-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const answer = awaitCapture(id);
        postToFrame({ type: 'capture', id, scale: 1, viewport: true });
        const { dataUrl, message } = await answer;
        return { picture: dataUrl, path: String(message?.path || '/'), heading: String(message?.heading || '') };
      },
    }),
    [postToFrame, fallbackHandle, awaitCapture]
  );

  useEffect(() => () => dropCaptures('The card was closed before the screenshot finished.'), [dropCaptures]);

  useEffect(() => {
    const handler = (event: MessageEvent) => {
      const frame = iframeRef.current;
      if (!frame || !origin || !nonceRef.current) return;
      const message = acceptFromBridge(event, { frameWindow: frame.contentWindow, origin, nonce: nonceRef.current });
      if (!message) return;
      if (message.type === 'klose:ready') {
        stopHello();
        setBridge(true);
        // A page that loaded anew in the middle of a step did what the step asked for.
        // One that was still looking for what to press has it to do on this page.
        const acting = begunRef.current;
        actingRef.current = null;
        begunRef.current = false;
        setPlay((p) => ({ ...p, done: p.done + (acting ? 1 : 0), loads: p.loads + 1 }));
        handlers.current.onBridgeReady?.();
        return;
      }
      if (!bridgedRef.current) return; // nothing but ready counts before the handshake
      switch (message.type) {
        case 'elementSelected':
          if (message.info && typeof message.info === 'object') handlers.current.onElementSelect?.(message.info, readStyleTargets(message.targets));
          break;
        case 'pins':
          if (Array.isArray(message.pins)) handlers.current.onPins?.(message.pins);
          break;
        case 'contentSize':
          if (typeof message.width === 'number' && typeof message.height === 'number') {
            handlers.current.onContentSize?.({ width: message.width, height: message.height });
          }
          break;
        case 'captured': {
          const pending = typeof message.id === 'string' ? pendingRef.current.get(message.id) : undefined;
          if (!pending) break;
          pendingRef.current.delete(message.id);
          window.clearTimeout(pending.timer);
          if (typeof message.dataUrl === 'string') pending.resolve(message.dataUrl, message);
          else if (typeof message.drawing?.svg === 'string') draw(message.drawing).then((dataUrl) => pending.resolve(dataUrl, message), pending.reject);
          else pending.reject(new Error(typeof message.message === 'string' ? message.message : 'Screenshot failed'));
          break;
        }
        case 'recorded': {
          if (stepProblem(message.step)) break;
          const picture = typeof message.picture === 'string' ? awaitCapture(message.picture).then((a) => a.dataUrl, () => null) : Promise.resolve(null);
          handlers.current.onRecorded?.({ step: message.step, path: String(message.path || '/'), heading: String(message.heading || ''), picture });
          break;
        }
        case 'acting':
          if (message.id === actingRef.current) begunRef.current = true;
          break;
        case 'acted':
          if (message.id !== actingRef.current) break;
          actingRef.current = null;
          begunRef.current = false;
          setPlay((p) => (message.ok ? { ...p, done: p.done + 1 } : { ...p, problem: typeof message.message === 'string' ? message.message : 'That step could not be done' }));
          break;
      }
    };
    window.addEventListener('message', handler);
    return () => window.removeEventListener('message', handler);
  }, [origin, setBridge, stopHello, awaitCapture]);

  // Sent as a string key so a new array with the same targets doesn't re-post.
  const pinTargetsKey = JSON.stringify(pinTargets ?? []);
  useEffect(() => {
    if (bridged) postToFrame({ type: 'locate', targets: JSON.parse(pinTargetsKey) });
  }, [bridged, pinTargetsKey, postToFrame]);

  useEffect(() => {
    if (bridged) postToFrame({ type: 'setInspecting', value: isInspecting });
  }, [bridged, isInspecting, postToFrame]);

  // Every page load is a new bridge, so it is told each time.
  useEffect(() => {
    if (bridged && recording) {
      postToFrame({ type: 'record', value: true });
      return () => postToFrame({ type: 'record', value: false });
    }
  }, [bridged, recording, play.loads, postToFrame]);

  const steps = replay && app?.onStage ? replay : null;
  const playing = !!steps && play.done < steps.length && !play.problem;
  useEffect(() => {
    if (!bridged || !playing || actingRef.current) return;
    const id = `act-${play.done}-${Date.now()}`;
    actingRef.current = id;
    postToFrame({ type: 'act', id, step: steps![play.done] });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bridged, playing, play.done, play.loads, postToFrame]);

  useEffect(() => {
    if (!mayDraw) return;
    // The canvas knows the stage is running, and the stage only answers its own pages.
    if (onStage) return setPhase('loading');
    let cancelled = false;
    setPhase('probing');
    const controller = new AbortController();
    // A no-cors request resolves (opaquely) for any answer, and rejects only
    // when nothing is listening: that is all we need to know.
    fetch(url, { mode: 'no-cors', signal: controller.signal, credentials: 'omit', referrerPolicy: 'no-referrer' })
      .then(() => !cancelled && setPhase('loading'))
      .catch(() => !cancelled && setPhase('down'));
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [url, mayDraw, onStage]);

  useEffect(() => {
    if (phase !== 'loading') return;
    const timer = window.setTimeout(() => setPhase('down'), app?.onStage ? STAGE_TIMEOUT_MS : LOAD_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [phase, app?.onStage]);

  // No frame, no bridge.
  useEffect(() => {
    if (phase === 'live') return;
    stopHello();
    setBridge(false);
  }, [phase, setBridge, stopHello]);

  if (!allowed) {
    return (
      <div role="alert" className="flex h-full w-full flex-col items-center justify-center gap-1 p-4 text-center text-sm text-app-primary" data-live-state="refused">
        <AlertTriangle size={20} />
        <p className="font-semibold">This address can't be shown</p>
        <p className="max-w-full break-all text-app-secondary">Live cards only show pages on localhost.</p>
      </div>
    );
  }

  if (mayDraw && app?.phase === 'starting') {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-2 p-4 text-center text-[15px] text-app-secondary" data-live-state="starting" role="status">
        <Loader2 size={20} className="animate-spin" aria-hidden="true" />
        Starting your app…
      </div>
    );
  }

  if (!mayDraw || phase === 'down') {
    const start = mayDraw && app && app.phase !== 'ready' ? app.onStart : null;
    const startButton = start && (
      <button type="button" className="btn" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); start(); }}>
        {app?.phase === 'failed' ? 'Try again' : 'Start my app'}
      </button>
    );
    if (snapshot) {
      return (
        <div className="relative h-full w-full">
          <img src={snapshot} alt={title ? `${title} (last snapshot)` : 'Last snapshot'} className="h-full w-full object-contain object-top" data-live-state="snapshot" draggable={false} />
          {interactive && startButton && <div className="absolute inset-x-0 bottom-3 flex justify-center">{startButton}</div>}
        </div>
      );
    }
    if (fallback) return <div className="h-full w-full" data-live-state="fallback">{fallback}</div>;
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-1 p-4 text-center text-sm text-app-secondary" data-live-state="placeholder">
        <PlugZap size={20} aria-hidden="true" />
        <p className="text-[15px] font-bold text-app-primary">{app?.phase === 'failed' ? "Your app didn't start" : start ? "Your app isn't running" : 'Dev server not running'}</p>
        {app?.phase === 'failed' && app.log?.length ? (
          <pre className="my-1.5 max-h-40 max-w-full overflow-auto whitespace-pre-wrap rounded-lg bg-app-surface-soft px-3 py-2 text-left font-mono text-xs text-app-primary">{app.log.slice(-10).join('\n')}</pre>
        ) : start ? (
          <p className="mb-2 max-w-sm leading-snug">Klose can start it here with made-up data, so nothing real is changed.</p>
        ) : (
          <p className="max-w-full break-all font-mono text-xs">{url}</p>
        )}
        {startButton}
      </div>
    );
  }

  if (phase === 'probing') return <div className="h-full w-full" data-live-state="probing" />;

  const frame = (
    <iframe
      ref={iframeRef}
      title={title ? `${title} (live)` : 'Live component'}
      tabIndex={interactive ? 0 : -1}
      src={url}
      sandbox="allow-scripts allow-same-origin allow-forms"
      referrerPolicy="no-referrer"
      onLoad={() => {
        setPhase('live');
        startHandshake();
      }}
      className="block h-full w-full border-0 bg-white"
      style={{ pointerEvents: interactive && !playing ? 'auto' : 'none' }}
      data-live-state={phase}
    />
  );
  if (!steps?.length) return frame;
  return (
    <div className="relative h-full w-full">
      {frame}
      {(playing || play.problem) && (
        <p role="status" className="absolute inset-x-[1em] bottom-[1em] mx-auto w-fit max-w-full rounded-lg bg-app-primary px-[0.8em] py-[0.4em] text-[length:calc(15px*var(--on-screen,1))] font-medium leading-snug text-app-surface-elevated" data-replay={play.problem ? 'stopped' : 'playing'}>
          {play.problem ? `Stopped at step ${play.done + 1} of ${steps.length}: ${play.problem}.` : `Going back to this screen, step ${play.done + 1} of ${steps.length}`}
        </p>
      )}
    </div>
  );
});

export default LivePreview;
