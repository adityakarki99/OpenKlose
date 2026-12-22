/**
 * Where the comment box goes: beside the thing it is about, on whichever side
 * has room, joined to it by a line. All sizes are screen pixels, measured from
 * the sketch frame's top left.
 *
 * Kept dependency-free so it can be tested without a browser.
 *
 * @typedef {{ x: number, y: number, width: number, height: number }} Rect
 * @typedef {{ width: number, height: number }} Size
 * @typedef {'right' | 'left' | 'below' | 'above' | 'over'} Side
 */

/** Room between a sketch, or an element in it, and the box. */
export const SLIP_GAP = 24;

const clamp = (value, min, max) => Math.max(min, Math.min(value, Math.max(min, max)));

/**
 * Outside the sketch first, so it hides neither the element nor what is around
 * it; next to the element inside the sketch when the sketch fills the view.
 *
 * @param {{ anchor: Rect, frame: Size, free: Rect, size: Size, gap?: number }} input
 *   `anchor` is the element (or the whole frame); `free` is the part of the
 *   view nothing else floats over.
 * @returns {{ x: number, y: number, side: Side }}
 */
export function placeSlip({ anchor, frame, free, size, gap = SLIP_GAP }) {
  const right = free.x + free.width;
  const bottom = free.y + free.height;
  // Level with a small element's middle, or with a big one's top.
  const besideY = clamp(anchor.y + Math.min(0, anchor.height / 2 - 40), free.y, bottom - size.height);
  const alongX = clamp(anchor.x, free.x, right - size.width);
  const fitsX = (x) => x >= free.x && x + size.width <= right;
  const fitsY = (y) => y >= free.y && y + size.height <= bottom;
  /** @type {{ x: number, y: number, side: Side }[]} */
  const sides = [
    // Clear of a pin on the sketch's edge too, which sticks out a little.
    { side: 'right', x: Math.max(frame.width, anchor.x + anchor.width) + gap, y: besideY },
    { side: 'left', x: -gap - size.width, y: besideY },
    { side: 'right', x: anchor.x + anchor.width + gap, y: besideY },
    { side: 'left', x: anchor.x - gap - size.width, y: besideY },
  ];
  const beside = sides.find((s) => fitsX(s.x));
  if (beside) return beside;
  const below = anchor.y + anchor.height + gap;
  if (fitsY(below)) return { side: 'below', x: alongX, y: below };
  const above = anchor.y - gap - size.height;
  if (fitsY(above)) return { side: 'above', x: alongX, y: above };
  return { side: 'over', x: alongX, y: Math.max(free.y, bottom - size.height) };
}

/**
 * The line from the element to its box, as points. It leaves the element's
 * near edge and bends only when the two aren't level. Null when they overlap.
 *
 * @param {{ anchor: Rect, at: { x: number, y: number, side: Side }, size: Size }} input
 * @returns {[number, number][] | null}
 */
export function slipLine({ anchor, at, size }) {
  const inset = 16;
  if (at.side === 'right' || at.side === 'left') {
    const from = at.side === 'right' ? anchor.x + anchor.width : anchor.x;
    const to = at.side === 'right' ? at.x : at.x + size.width;
    if (at.side === 'right' ? to <= from : to >= from) return null;
    const y = anchor.y + anchor.height / 2;
    const level = clamp(y, at.y + inset, at.y + size.height - inset);
    if (Math.abs(level - y) < 1) return [[from, y], [to, y]];
    const bend = to + (at.side === 'right' ? -1 : 1) * Math.min(SLIP_GAP / 2, Math.abs(to - from) / 2);
    return [[from, y], [bend, y], [bend, level], [to, level]];
  }
  if (at.side === 'over') return null;
  const x = clamp(anchor.x + anchor.width / 2, at.x + inset, at.x + size.width - inset);
  const from = at.side === 'below' ? anchor.y + anchor.height : anchor.y;
  const to = at.side === 'below' ? at.y : at.y + size.height;
  return [[x, from], [x, to]];
}
