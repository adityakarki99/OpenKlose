/**
 * The arrows between cards: from each screen of a flow to the next, and from a
 * page to the pages it leads to.
 *
 * Pure, so where they run can be tested without a browser.
 *
 * @typedef {{ x: number, y: number, width: number, height: number }} Rect
 * @typedef {{ key: string, from: string, to: string, label: string, kind: 'flow' | 'out' | 'in' }} Arrow
 */
import { recordingsOf } from '../server/recording.js';

/** A page of the app: live, or on the map without an address yet. */
const isPage = (n) => !!n.route && (!!n.url || !n.code) && !n.recorded && !n.state && !Number.isInteger(n.step);

/** The frame that stands for a step of a designed flow: its default state, else the topmost. */
function mainFrame(frames) {
  return frames.find((n) => (n.state || 'default').toLowerCase() === 'default') || [...frames].sort((a, b) => a.y - b.y)[0];
}

/**
 * @param {any[]} nodes
 * @param {{ graph?: { links: any[] } | null, selectedId?: string | null }} [options]
 *   Where a page leads is only drawn for the selected one: all of them at once
 *   would be a tangle.
 * @returns {Arrow[]}
 */
export function arrowsFor(nodes, { graph = null, selectedId = null } = {}) {
  /** @type {Arrow[]} */
  const arrows = [];
  for (const { frames } of recordingsOf(nodes)) {
    for (let i = 1; i < frames.length; i++) arrows.push({ key: `${frames[i - 1].id}>${frames[i].id}`, from: frames[i - 1].id, to: frames[i].id, label: frames[i - 1].recorded.leaves || '', kind: 'flow' });
  }
  const steps = new Map();
  for (const n of nodes) if (Number.isInteger(n.step)) steps.set(n.step, [...(steps.get(n.step) || []), n]);
  const order = [...steps.keys()].sort((a, b) => a - b).map((s) => mainFrame(steps.get(s)));
  for (let i = 1; i < order.length; i++) arrows.push({ key: `${order[i - 1].id}>${order[i].id}`, from: order[i - 1].id, to: order[i].id, label: '', kind: 'flow' });

  const selected = nodes.find((n) => n.id === selectedId);
  if (graph && selected && isPage(selected)) {
    const cardOf = (/** @type {string} */ route) => nodes.find((n) => isPage(n) && n.route === route);
    // The app's menu leads everywhere from everywhere, and a redirect isn't something one follows.
    for (const link of graph.links) {
      if (link.menu || link.how === 'redirect' || link.from === link.to) continue;
      if (link.from === selected.route) {
        const to = cardOf(link.to);
        if (to) arrows.push({ key: `${selected.id}>${to.id}`, from: selected.id, to: to.id, label: link.label, kind: 'out' });
      } else if (link.to === selected.route) {
        const from = cardOf(link.from);
        if (from) arrows.push({ key: `${from.id}>${selected.id}`, from: from.id, to: selected.id, label: link.label, kind: 'in' });
      }
    }
  }
  return arrows;
}

/**
 * Where an arrow runs, as an SVG path with its head's place and direction, and
 * where its words go. It leaves and arrives on the sides that face each other;
 * `shift` moves it along them, so one there and one back don't lie on top of
 * each other.
 *
 * @param {Rect} a
 * @param {Rect} b
 * @param {{ shift?: number }} [options]
 */
export function arrowLine(a, b, { shift = 0 } = {}) {
  const gapX = Math.max(b.x - (a.x + a.width), a.x - (b.x + b.width));
  const gapY = Math.max(b.y - (a.y + a.height), a.y - (b.y + b.height));
  const across = gapX >= gapY;
  let from;
  let to;
  if (across) {
    const right = b.x + b.width / 2 >= a.x + a.width / 2;
    // Side by side, it runs straight where both have a side.
    const top = Math.max(a.y, b.y);
    const bottom = Math.min(a.y + a.height, b.y + b.height);
    const level = bottom - top > 40 ? (top + bottom) / 2 + shift : null;
    from = { x: right ? a.x + a.width : a.x, y: level ?? a.y + a.height / 2 + shift };
    to = { x: right ? b.x : b.x + b.width, y: level ?? b.y + b.height / 2 + shift };
  } else {
    const down = b.y + b.height / 2 >= a.y + a.height / 2;
    const left = Math.max(a.x, b.x);
    const right = Math.min(a.x + a.width, b.x + b.width);
    const level = right - left > 40 ? (left + right) / 2 + shift : null;
    from = { x: level ?? a.x + a.width / 2 + shift, y: down ? a.y + a.height : a.y };
    to = { x: level ?? b.x + b.width / 2 + shift, y: down ? b.y : b.y + b.height };
  }
  const bend = Math.max(24, (across ? Math.abs(to.x - from.x) : Math.abs(to.y - from.y)) / 2);
  const dir = across ? { x: Math.sign(to.x - from.x) || 1, y: 0 } : { x: 0, y: Math.sign(to.y - from.y) || 1 };
  const c1 = { x: from.x + dir.x * bend, y: from.y + dir.y * bend };
  const c2 = { x: to.x - dir.x * bend, y: to.y - dir.y * bend };
  return {
    path: `M${from.x} ${from.y} C${c1.x} ${c1.y} ${c2.x} ${c2.y} ${to.x} ${to.y}`,
    from,
    to,
    dir,
    middle: { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 },
    across,
    length: Math.hypot(to.x - from.x, to.y - from.y),
  };
}
