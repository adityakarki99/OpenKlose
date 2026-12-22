/**
 * What can be asked of the map of an app's links (server/flowGraph.js reads it
 * off the source): which page an address is, how to get from one to another,
 * and whether a designed flow follows what the code does.
 *
 *   graph: { routes: [path], links: [{ from, to, label, how, file, line, menu? }], unread: [path] }
 *
 * Pure: the canvas uses it too.
 */

/** Stands for whatever a value in an address turns into. */
export const ANY = '\u0000';

/** The page route an address belongs to: the one with the most fixed parts that fits, or null. */
export function matchRoute(address, routes) {
  const parts = address.split('/').filter(Boolean);
  let best = null;
  for (const route of routes) {
    const segments = route.split('/').filter(Boolean);
    let score = 0;
    let fits = true;
    let i = 0;
    for (; i < segments.length && fits; i++) {
      const seg = segments[i];
      if (/^\[\[?\.\.\./.test(seg)) {
        fits = seg.startsWith('[[') || parts.length > i;
        i = Math.max(parts.length, i + 1);
        break;
      }
      const part = parts[i];
      if (part === undefined) fits = false;
      else if (seg.startsWith('[')) score += part.includes(ANY) ? 2 : 1;
      // A value in the address could be any word, so it never stands for a fixed one.
      else if (seg === part) score += 3;
      else fits = false;
    }
    if (!fits || i < parts.length) continue;
    if (!best || score > best.score) best = { route, score };
  }
  return best?.route ?? null;
}

/** The shortest way from one page to another: a list of links, [] when it is the same page, null when there is none. */
export function pathBetween(graph, from, to) {
  if (from === to) return [];
  const cameBy = new Map([[from, null]]);
  const queue = [from];
  while (queue.length) {
    const at = queue.shift();
    for (const link of graph.links) {
      if (link.from !== at || cameBy.has(link.to)) continue;
      cameBy.set(link.to, link);
      if (link.to === to) {
        const way = [];
        for (let l = link; l; l = cameBy.get(l.from)) way.unshift(l);
        return way;
      }
      queue.push(link.to);
    }
  }
  return null;
}

/** How far each page is from where the app starts: `Map(route → steps)`, without the ones nothing leads to. */
export function depths(graph) {
  const pointedAt = new Set(graph.links.filter((l) => !l.menu).map((l) => l.to));
  const start = graph.routes.includes('/') ? ['/'] : graph.routes.filter((r) => !pointedAt.has(r)).slice(0, 1);
  const out = new Map(start.map((r) => [r, 0]));
  const queue = [...start];
  while (queue.length) {
    const at = queue.shift();
    for (const link of graph.links) {
      if (link.from !== at || out.has(link.to)) continue;
      out.set(link.to, out.get(at) + 1);
      queue.push(link.to);
    }
  }
  return out;
}

/**
 * A designed flow held against the code: for each step the page it is on, and
 * for each step to the next whether a page leads there. `project` holds the
 * flow's frames (server/flow.js).
 *
 *   steps: [{ step, name, route, exists }]          exists: null when no route is given
 *   moves: [{ from, to, found, link?, way? }]
 *     found: 'link'     a page links straight to the next
 *            'same'     both steps are on one page
 *            'around'   only by way of other pages (`way`)
 *            'none'     nothing in the code leads there
 *            'new'      one of the two isn't in the app yet
 *            'unknown'  a step says no route, or its page couldn't be read
 */
export function checkFlow(project, graph) {
  const byStep = new Map();
  for (const n of project.nodes || []) {
    if (!Number.isInteger(n.step)) continue;
    const at = byStep.get(n.step) || { step: n.step, name: n.name, route: null };
    at.route ||= n.route || null;
    byStep.set(n.step, at);
  }
  const steps = [...byStep.values()].sort((a, b) => a.step - b.step).map((s) => {
    const route = s.route && (graph.routes.includes(s.route) ? s.route : matchRoute(s.route, graph.routes));
    return { ...s, route: route || s.route, exists: s.route ? !!route : null };
  });
  const moves = steps.slice(1).map((next, i) => {
    const last = steps[i];
    const move = { from: last.step, to: next.step };
    if (last.exists === null || next.exists === null) return { ...move, found: 'unknown' };
    if (!last.exists || !next.exists) return { ...move, found: 'new' };
    if (last.route === next.route) return { ...move, found: 'same' };
    const link = graph.links.find((l) => l.from === last.route && l.to === next.route);
    if (link) return { ...move, found: 'link', link };
    const way = pathBetween(graph, last.route, next.route);
    if (way) return { ...move, found: 'around', way };
    return { ...move, found: graph.unread?.includes(last.route) ? 'unknown' : 'none' };
  });
  return { steps, moves };
}
