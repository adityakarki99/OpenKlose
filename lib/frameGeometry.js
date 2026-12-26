/**
 * Geometry for moving and resizing sketch frames on the canvas.
 *
 * Kept as a dependency-free module (rather than inline in the canvas
 * component) because this is the part of the interaction that is easy to get
 * subtly wrong — a clamped edge dragging its opposite edge along with it, a
 * frame escaping the canvas, a snap applied to a delta instead of to a
 * position — and easy to test once it is pure.
 *
 * @typedef {{ x: number, y: number, width: number, height: number }} Frame
 * @typedef {'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'} Handle
 * @typedef {Object} FrameLimits
 * @property {number} canvasWidth
 * @property {number} canvasHeight
 * @property {number} minWidth
 * @property {number} minHeight
 * @property {number} grid
 * @property {number} [minX] How far left of the canvas's start a frame may go; 0 when left out.
 * @property {number} [minY]
 */

/** @returns {number} */
export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/**
 * Snaps a *position* (never a delta) to the grid, so a frame lands on grid
 * lines regardless of where the gesture started.
 *
 * @param {number} value
 * @param {number} grid
 * @param {boolean} enabled
 * @returns {number}
 */
export function snapTo(value, grid, enabled) {
  if (!enabled || grid <= 0) return value;
  return Math.round(value / grid) * grid;
}

/**
 * Where a frame ends up after being dragged by (dx, dy) in canvas units.
 *
 * @param {Frame} frame Frame as it was when the gesture started.
 * @param {{ dx: number, dy: number, snap: boolean, limits: FrameLimits }} gesture
 * @returns {{ x: number, y: number }}
 */
export function moveFrame(frame, { dx, dy, snap, limits }) {
  return {
    x: clamp(snapTo(frame.x + dx, limits.grid, snap), limits.minX ?? 0, Math.max(0, limits.canvasWidth - frame.width)),
    y: clamp(snapTo(frame.y + dy, limits.grid, snap), limits.minY ?? 0, Math.max(0, limits.canvasHeight - frame.height)),
  };
}

/**
 * Where a frame ends up after one of its handles is dragged by (dx, dy).
 *
 * Works on edges rather than on width/height deltas: an edge the handle does
 * not touch never moves, and the dragged edge is always derived from the frame
 * the gesture *started* with, so hitting the minimum size or the canvas border
 * cannot drift the opposite edge.
 *
 * @param {Frame} frame Frame as it was when the gesture started.
 * @param {{ handle: Handle, dx: number, dy: number, snap: boolean, keepRatio?: boolean, limits: FrameLimits }} gesture
 * @returns {Frame}
 */
export function resizeFrame(frame, { handle, dx, dy, snap, keepRatio = false, limits }) {
  const { minWidth, minHeight, canvasWidth, canvasHeight, grid, minX = 0, minY = 0 } = limits;

  let left = frame.x;
  let top = frame.y;
  let right = frame.x + frame.width;
  let bottom = frame.y + frame.height;

  if (handle.includes('e')) right = clamp(snapTo(right + dx, grid, snap), left + minWidth, canvasWidth);
  if (handle.includes('w')) left = clamp(snapTo(left + dx, grid, snap), minX, right - minWidth);
  if (handle.includes('s')) bottom = clamp(snapTo(bottom + dy, grid, snap), top + minHeight, canvasHeight);
  if (handle.includes('n')) top = clamp(snapTo(top + dy, grid, snap), minY, bottom - minHeight);

  // A corner drag with the ratio locked: shrink the axis that has run ahead, so
  // the result always stays inside what the pointer asked for.
  if (keepRatio && handle.length === 2 && frame.width > 0 && frame.height > 0) {
    const ratio = frame.width / frame.height;
    let width = right - left;
    let height = bottom - top;
    if (width / height > ratio) width = height * ratio;
    else height = width / ratio;
    width = clamp(width, minWidth, canvasWidth);
    height = clamp(height, minHeight, canvasHeight);

    if (handle.includes('w')) left = clamp(right - width, minX, right - minWidth);
    else right = clamp(left + width, left + minWidth, canvasWidth);
    if (handle.includes('n')) top = clamp(bottom - height, minY, bottom - minHeight);
    else bottom = clamp(top + height, top + minHeight, canvasHeight);
  }

  return { x: left, y: top, width: right - left, height: bottom - top };
}

/**
 * The free place nearest to where a new frame was wanted, `gap` clear of every
 * other one. The nearest such place always touches the wanted lines or the
 * edge of some frame, so only those are tried.
 *
 * @param {Frame} wanted
 * @param {Frame[]} frames
 * @param {{ gap: number, grid: number }} options
 * @returns {{ x: number, y: number }}
 */
export function freePlace(wanted, frames, { gap, grid }) {
  const { width, height } = wanted;
  const up = (value) => Math.ceil(value / grid) * grid;
  const down = (value) => Math.floor(value / grid) * grid;
  const start = { x: Math.max(0, snapTo(wanted.x, grid, true)), y: Math.max(0, snapTo(wanted.y, grid, true)) };
  const xs = new Set([start.x, ...frames.flatMap((f) => [down(f.x - gap - width), up(f.x + f.width + gap)])]);
  const ys = new Set([start.y, ...frames.flatMap((f) => [down(f.y - gap - height), up(f.y + f.height + gap)])]);
  const free = ({ x, y }) =>
    frames.every((f) => x >= f.x + f.width + gap || x + width + gap <= f.x || y >= f.y + f.height + gap || y + height + gap <= f.y);
  const distance = ({ x, y }) => Math.hypot(x - start.x, y - start.y);
  let best = null;
  let bestDistance = Infinity;
  for (const x of xs) {
    for (const y of ys) {
      if (x < 0 || y < 0) continue;
      const at = { x, y };
      const far = distance(at);
      if (far < bestDistance && free(at)) {
        best = at;
        bestDistance = far;
      }
    }
  }
  return best ?? start;
}
