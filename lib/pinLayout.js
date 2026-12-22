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
 * Moves pins that would cover one another apart, sideways and as little as
 * possible. Earlier ones stay put, so a new comment never shifts an old pin.
 *
 * @param {Point[]} wanted Top left of each pin, in order.
 * @param {Point[]} [taken] Pins that are already placed and stay where they are.
 * @returns {Point[]}
 */
export function spreadPins(wanted, taken = []) {
  const placed = [...taken];
  return wanted.map(({ x, y }) => {
    const free = (/** @type {number} */ at) => placed.every((p) => Math.abs(p.x - at) >= PIN || Math.abs(p.y - y) >= PIN);
    // Just clear of each pin in the same row, on either side: one of these always works.
    const beside = placed.filter((p) => Math.abs(p.y - y) < PIN).flatMap((p) => [p.x + STEP, p.x - STEP]);
    const at = [x, ...beside].filter(free).sort((a, b) => Math.abs(a - x) - Math.abs(b - x))[0] ?? x;
    placed.push({ x: at, y });
    return { x: at, y };
  });
}
