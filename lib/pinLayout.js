/**
 * Where comment pins go, so that every one can be seen and clicked. All sizes
 * are screen pixels, because pins stay one size whatever the zoom.
 *
 * Kept dependency-free so it can be tested without a browser.
 *
 * @typedef {{ x: number, y: number }} Point
 */

/** A pin's width and height. */
export const PIN = 26;
const GAP = 4;
const STEP = PIN + GAP;

/**
 * The top left of a pin hung on the sketch's right edge, measured from the
 * frame's top left. `index` counts down the edge.
 *
 * @param {number} index
 * @param {number} frameWidth
 * @returns {Point}
 */
export const edgePin = (index, frameWidth) => ({ x: frameWidth - PIN / 2, y: 12 + index * STEP });

/**
 * Moves pins that would cover one another apart, as little as possible.
 * Earlier ones stay put, so a new comment never shifts an old pin.
 *
 * A pin moved off its element still has to be on its own sketch: on a
 * neighbour it would point at the wrong design. When the sketch is drawn too
 * small to hold them all, the last ones stay on their element, one on another,
 * until it is zoomed in.
 *
 * @param {Point[]} wanted Top left of each pin, in order.
 * @param {Point[]} taken Pins that are already placed and stay where they are.
 * @param {{ left: number, top: number, right: number, bottom: number }} within How far a pin's top left may be moved.
 * @returns {Point[]}
 */
export function spreadPins(wanted, taken, within) {
  const placed = [...taken];
  return wanted.map(({ x, y }) => {
    const free = (/** @type {Point} */ at) => placed.every((p) => Math.abs(p.x - at.x) >= PIN || Math.abs(p.y - at.y) >= PIN);
    const inside = (/** @type {Point} */ at) => at.x >= within.left && at.x <= within.right && at.y >= within.top && at.y <= within.bottom;
    const far = (/** @type {Point} */ at) => Math.hypot(at.x - x, at.y - y);
    // The spots just clear of the pins there are. In the same row first, when it is no further.
    const xs = [x, ...placed.flatMap((p) => [p.x + STEP, p.x - STEP])];
    const ys = [y, ...placed.flatMap((p) => [p.y + STEP, p.y - STEP])];
    const spots = ys.flatMap((b) => xs.map((a) => ({ x: a, y: b }))).filter((at) => inside(at) && free(at));
    const at = free({ x, y }) ? { x, y } : (spots.sort((a, b) => far(a) - far(b))[0] ?? { x, y });
    placed.push(at);
    return at;
  });
}
