/**
 * Viewport math for the canvas: zoom steps, zooming around a point, and
 * fitting frames into view. The canvas is a scrollable element whose content
 * is scaled by `zoom`, so a viewport is { zoom, scrollLeft, scrollTop } plus
 * the visible size in screen pixels.
 *
 * Kept dependency-free so it can be tested without a browser.
 *
 * Scroll positions here are in the canvas's own space: 0 is where the canvas
 * starts, and with a `margin` around it they go down to minus that margin.
 *
 * @typedef {{ left: number, top: number }} Margin
 * @typedef {{ left?: number, top?: number, right?: number, bottom?: number }} Insets
 * @typedef {{ x: number, y: number, width: number, height: number }} Rect
 * @typedef {{ zoom: number, scrollLeft: number, scrollTop: number }} View
 */

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 2;

/** Where the +/- buttons and ⌘+ / ⌘- stop. */
export const ZOOM_STEPS = [0.1, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 2];

/** Screen pixels of room around the canvas, so a board that starts at its top left can still be put in the middle of a wide window. */
export const CANVAS_MARGIN = { left: 1400, top: 900 };

/** Below this a sketch is a thumbnail: going to one brings it closer. */
export const READABLE_ZOOM = 0.5;

const NO_MARGIN = { left: 0, top: 0 };

/** Whether the person asked their system for less movement: views then jump instead of gliding. */
export function prefersReducedMotion() {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** @param {number} zoom */
export function clampZoom(zoom) {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

/**
 * The next preset zoom in the given direction, so stepping from an odd zoom
 * (after a pinch or a fit) lands on a round number.
 * @param {number} zoom
 * @param {1 | -1} direction
 */
export function stepZoom(zoom, direction) {
  const eps = 1e-6;
  if (direction > 0) return ZOOM_STEPS.find((s) => s > zoom + eps) ?? MAX_ZOOM;
  return [...ZOOM_STEPS].reverse().find((s) => s < zoom - eps) ?? MIN_ZOOM;
}

/**
 * Changes zoom while keeping the canvas point under `anchor` (screen pixels,
 * relative to the viewport's top-left) where it is.
 * @param {View} view
 * @param {number} nextZoom
 * @param {{ x: number, y: number }} anchor
 * @param {Margin} [margin]
 * @returns {View}
 */
export function zoomAround(view, nextZoom, anchor, margin = NO_MARGIN) {
  const zoom = clampZoom(nextZoom);
  const canvasX = (view.scrollLeft + anchor.x) / view.zoom;
  const canvasY = (view.scrollTop + anchor.y) / view.zoom;
  return {
    zoom,
    scrollLeft: Math.max(-margin.left, canvasX * zoom - anchor.x),
    scrollTop: Math.max(-margin.top, canvasY * zoom - anchor.y),
  };
}

/**
 * The smallest rectangle containing every frame, or null for none.
 * @param {Rect[]} rects
 * @returns {Rect | null}
 */
export function boundsOf(rects) {
  if (!rects.length) return null;
  const left = Math.min(...rects.map((r) => r.x));
  const top = Math.min(...rects.map((r) => r.y));
  const right = Math.max(...rects.map((r) => r.x + r.width));
  const bottom = Math.max(...rects.map((r) => r.y + r.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/**
 * The part of the viewport nothing floats over, relative to its top left. On a
 * window too small to leave a useful part, the side panels are ignored.
 * @param {{ width: number, height: number }} viewport
 * @param {Insets} [insets]
 * @returns {Rect}
 */
export function freeArea(viewport, { left = 0, top = 0, right = 0, bottom = 0 } = {}) {
  const sides = viewport.width - left - right >= 280 ? { left, right } : { left: 0, right: 0 };
  const ends = viewport.height - top - bottom >= 200 ? { top, bottom } : { top: 0, bottom: 0 };
  return {
    x: sides.left,
    y: ends.top,
    width: viewport.width - sides.left - sides.right,
    height: viewport.height - ends.top - ends.bottom,
  };
}

/**
 * The view that shows `rect` whole and centred in the free part of the
 * viewport (what `insets` leaves), with `padding` screen pixels around it. Never zooms past 100%: fitting one small frame shouldn't blow it up.
 * @param {Rect} rect
 * @param {{ width: number, height: number }} viewport
 * @param {{ padding?: number, maxZoom?: number, insets?: Insets, margin?: Margin }} [options]
 * @returns {View}
 */
export function fitView(rect, viewport, { padding = 64, maxZoom = 1, insets, margin = NO_MARGIN } = {}) {
  const free = freeArea(viewport, insets);
  const availW = Math.max(1, free.width - padding * 2);
  const availH = Math.max(1, free.height - padding * 2);
  const zoom = clampZoom(Math.min(maxZoom, availW / Math.max(1, rect.width), availH / Math.max(1, rect.height)));
  const centerX = (rect.x + rect.width / 2) * zoom;
  const centerY = (rect.y + rect.height / 2) * zoom;
  return {
    zoom,
    // What is too long even at the smallest zoom is shown from where it starts.
    scrollLeft: Math.max(-margin.left, rect.width * zoom > availW + 1 ? rect.x * zoom - free.x - padding : centerX - free.x - free.width / 2),
    scrollTop: Math.max(-margin.top, centerY - free.y - free.height / 2),
  };
}

/**
 * Whether a key event came from somewhere the user is typing, so canvas
 * shortcuts (Delete, arrows, letters) must leave it alone. Duck-typed so it
 * works on any EventTarget-like object.
 * @param {any} target
 */
export function isEditableTarget(target) {
  if (!target || typeof target !== 'object') return false;
  if (target.isContentEditable) return true;
  const tag = typeof target.tagName === 'string' ? target.tagName.toLowerCase() : '';
  if (tag === 'textarea' || tag === 'select' || tag === 'iframe') return true;
  if (tag === 'input') {
    const type = String(target.type || 'text').toLowerCase();
    return !['button', 'checkbox', 'radio', 'range', 'submit', 'reset', 'color', 'file'].includes(type);
  }
  return false;
}
