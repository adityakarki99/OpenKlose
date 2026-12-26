/**
 * klose-bridge.js: lets the canvas see into a live page (a dev server framed by
 * a `url` card). Load it from the page:
 *
 *   <script src="http://localhost:<klose-port>/klose-bridge.js"></script>
 *
 * It does nothing until the canvas that framed the page says hello, and then
 * only talks to that window, from that origin, with that nonce (see
 * lib/bridgeProtocol.js). It shares its element picking and pin placement with
 * preview-runtime.tsx through lib/elementInfo.js.
 *
 * Built into web/dist/klose-bridge.js by the klosebridge plugin in
 * vite.config.ts, which is what the Klose server serves.
 */
import { acceptFromCanvas, BRIDGE_VERSION } from '../lib/bridgeProtocol.js';
import { elementInfo, labelElement, measurePins, styleTargets } from '../lib/elementInfo.js';
import { stepProblem } from '../server/recording.js';
import { act, record, settled, whereNow } from './recorder';
import { copyPage, draw } from './screenshot';
import { watchPasswords } from './secret';

(() => {
  if (window.parent === window) return; // not framed: nothing to talk to
  const w = window as unknown as { __kloseBridge?: boolean };
  if (w.__kloseBridge) return; // loaded twice
  w.__kloseBridge = true;

  const state: { origin: string | null; nonce: string | null } = { origin: null, nonce: null };
  let inspecting = false;
  let pinTargets: Array<{ id: string; element: any }> = [];
  let pinTimer: ReturnType<typeof setTimeout> | undefined;
  let sizeTimer: ReturnType<typeof setTimeout> | undefined;
  let lastSize = '';

  const root = () => document.body;
  watchPasswords(document);

  function post(message: Record<string, unknown>) {
    if (!state.origin || !state.nonce) return;
    window.parent.postMessage({ klose: 'bridge', nonce: state.nonce, ...message }, state.origin);
  }

  function reportPins() {
    clearTimeout(pinTimer);
    pinTimer = setTimeout(() => post({ type: 'pins', pins: measurePins(root(), pinTargets) }), 60);
  }

  function reportSize() {
    clearTimeout(sizeTimer);
    sizeTimer = setTimeout(() => {
      const el = document.documentElement;
      const width = Math.ceil(Math.max(el.scrollWidth, document.body.scrollWidth));
      const height = Math.ceil(Math.max(el.scrollHeight, document.body.scrollHeight));
      // Nothing can be sent before the canvas says hello, so don't remember a size yet.
      if (!state.origin || !state.nonce) return;
      const key = `${width}x${height}`;
      if (key === lastSize) return;
      lastSize = key;
      post({ type: 'contentSize', width, height });
    }, 50);
  }

  // The element picker's outline. Appended on first use; never part of a capture
  // or a locator, because it is a child of <html>, not of <body>.
  let highlight: HTMLElement | null = null;
  let highlightLabel: HTMLElement;
  function ensureHighlight() {
    if (highlight) return highlight;
    highlight = document.createElement('div');
    highlight.setAttribute('data-klose-bridge', '');
    highlight.style.cssText =
      'position:fixed;z-index:2147483647;pointer-events:none;border:2px solid #d6261c;background:rgba(214,38,28,.08);border-radius:2px;display:none;';
    highlightLabel = document.createElement('span');
    highlightLabel.style.cssText =
      'position:absolute;left:0;background:#d6261c;color:#fff;font:600 11px/1.2 ui-monospace,monospace;padding:2px 5px;border-radius:3px;white-space:nowrap;';
    highlight.appendChild(highlightLabel);
    document.documentElement.appendChild(highlight);
    return highlight;
  }

  const isOwn = (el: EventTarget | null) => !!(el as HTMLElement | null)?.closest?.('[data-klose-bridge]');

  // The element just clicked: the canvas marks it from then on, so the hover outline stays off it.
  let clicked: HTMLElement | null = null;

  document.addEventListener('mousemove', (event) => {
    if (!inspecting) return;
    const target = event.target as HTMLElement | null;
    if (!target || target === clicked || isOwn(target) || target === document.documentElement) return;
    clicked = null;
    const rect = target.getBoundingClientRect();
    Object.assign(ensureHighlight().style, {
      left: `${rect.left}px`,
      top: `${rect.top}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
      display: 'block',
    });
    labelElement(highlightLabel, target);
  }, true);

  document.documentElement.addEventListener('mouseleave', () => {
    if (highlight) highlight.style.display = 'none';
    clicked = null;
  });

  document.addEventListener('click', (event) => {
    if (!inspecting) return;
    event.preventDefault();
    event.stopPropagation();
    const target = event.target as HTMLElement | null;
    if (!target || isOwn(target) || target === document.documentElement) return;
    clicked = target;
    if (highlight) highlight.style.display = 'none';
    post({ type: 'elementSelected', info: elementInfo(target, root()), targets: styleTargets(target, root()) });
  }, true);

  function setInspecting(value: boolean) {
    inspecting = value;
    if (!value && highlight) highlight.style.display = 'none';
    document.documentElement.style.cursor = value ? 'crosshair' : '';
  }

  // Recording a flow (recorder.ts). Each screen's picture follows its step, under an id of the canvas's kind.
  let recorder: ReturnType<typeof record> | null = null;
  let pictures = 0;
  function setRecording(value: boolean) {
    recorder?.stop();
    recorder = null;
    if (!value) return;
    recorder = record(root(), (event, picture) => {
      const id = picture ? `rec-${Date.now()}-${++pictures}` : undefined;
      // The picture is started first: the copy of the page is made in this very moment.
      if (id) void handleCapture(id, 1, true);
      post({ type: 'recorded', ...event, ...(id ? { picture: id } : {}) });
    });
  }

  // The page is about to go: a slow server can keep it standing for seconds after the click that ends it.
  let leavingSince = 0;
  window.addEventListener('beforeunload', () => (leavingSince = performance.now()));
  /** While the page is going, nothing more is done or said here: the next page carries on. One that stays after all does too. */
  const unlessLeaving = async () => {
    while (leavingSince && performance.now() - leavingSince < 20_000) await new Promise((resolve) => setTimeout(resolve, 100));
    leavingSince = 0;
  };

  async function handleAct(id: string, step: unknown) {
    // Doing things in an app is only for one that can't reach anything real.
    if (!(window as any).__KLOSE_STAGE__) return post({ type: 'acted', id, ok: false, message: 'Flows are only played on the stage' });
    const problem = stepProblem(step);
    if (problem) return post({ type: 'acted', id, ok: false, message: problem });
    try {
      await act(root(), step, async () => {
        await unlessLeaving();
        post({ type: 'acting', id });
      });
      await unlessLeaving();
      post({ type: 'acted', id, ok: true });
    } catch (error) {
      post({ type: 'acted', id, ok: false, message: error instanceof Error ? error.message : 'That step could not be done' });
    }
  }

  // Pictures being drawn. A press can end the page before its picture is done: the canvas draws those.
  // Handed over at `beforeunload`, as what a page says at `pagehide` no longer counts as coming from it.
  const drawing = new Map<string, Record<string, unknown>>();
  window.addEventListener('beforeunload', () => drawing.forEach((unfinished) => post(unfinished)));

  async function handleCapture(id: string, scale: unknown, viewport = false) {
    const where = whereNow();
    try {
      const copy = copyPage(root(), {
        viewport,
        scale: typeof scale === 'number' ? scale : undefined,
        background: getComputedStyle(document.body).backgroundColor || '#ffffff',
      });
      drawing.set(id, { type: 'captured', id, drawing: copy, ...where });
      post({ type: 'captured', id, dataUrl: await draw(copy), ...where });
    } catch (error) {
      post({ type: 'captured', id, message: error instanceof Error ? error.message : 'Screenshot failed' });
    } finally {
      drawing.delete(id);
    }
  }

  window.addEventListener('message', (event) => {
    const message = acceptFromCanvas(event, state, window.parent) as any;
    if (!message) return;
    switch (message.type) {
      case 'klose:hello':
        state.origin = event.origin;
        state.nonce = message.nonce;
        lastSize = ''; // a new canvas (or a reload of it) needs the size again
        post({ type: 'klose:ready', version: BRIDGE_VERSION });
        reportSize();
        reportPins();
        break;
      case 'setInspecting':
        setInspecting(!!message.value);
        break;
      case 'locate':
        pinTargets = Array.isArray(message.targets)
          ? message.targets.filter((t: any) => typeof t?.id === 'string' && t.element && typeof t.element === 'object')
          : [];
        reportPins();
        break;
      case 'capture':
        // Of the window as it is now: for a recording, once the page has come to rest, and with what is still being typed.
        if (message.viewport) recorder?.flush();
        if (typeof message.id === 'string') void (message.viewport ? settled() : Promise.resolve()).then(() => handleCapture(message.id, message.scale, !!message.viewport));
        break;
      case 'record':
        setRecording(!!message.value);
        break;
      case 'act':
        if (typeof message.id === 'string') void handleAct(message.id, message.step);
        break;
    }
  });

  // Re-measure when the page changes shape, scrolls or resizes.
  const observer = new ResizeObserver(() => {
    reportSize();
    reportPins();
  });
  const watch = () => {
    observer.observe(document.documentElement);
    observer.observe(document.body);
  };
  if (document.body) watch();
  else document.addEventListener('DOMContentLoaded', watch, { once: true });
  window.addEventListener('resize', reportPins);
  document.addEventListener('scroll', reportPins, true);
  new MutationObserver(reportPins).observe(document.documentElement, { childList: true, subtree: true, attributes: true });
})();
