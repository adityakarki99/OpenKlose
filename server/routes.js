// Route discovery and the app map: which pages a repo's app has, read off its
// files (never run), and the cards `klose map` puts on the canvas for them.
//
// Three routers are understood: expo-router and Next.js from their route
// folders, React Router best-effort from `path` literals in source. Every
// route is reported in one pattern syntax whatever the router: `/users/[id]`
// for a param, `/docs/[...rest]` for a catch-all.
import { depths } from './links.js';
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { isAllowedLiveUrl } from './storeCore.js';

export const DEFAULT_MAP_PROJECT = 'App map';

/** Where each router's dev server usually listens. */
export const DEFAULT_DEV_SERVERS = {
  'expo-router': 'http://localhost:8081',
  next: 'http://localhost:3000',
  'react-router': 'http://localhost:5173',
};

const SOURCE_EXT = /\.(tsx|ts|jsx|js|mdx|md)$/;
// Folders a source scan stays out of. Inside a route folder only node_modules is
// skipped: `build` or `public` there is a route like any other.
export const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'out', 'coverage', 'public', 'android', 'ios', '__tests__', '__mocks__']);
const SKIP_IN_ROUTES = new Set(['node_modules', '__tests__', '__mocks__']);

async function readPackageJson(root) {
  try {
    return JSON.parse(await readFile(path.join(root, 'package.json'), 'utf-8'));
  } catch {
    return null;
  }
}

/** The routers this repo uses, from package.json: any of 'expo-router', 'next', 'react-router'. */
export async function detectRouters(root) {
  const pkg = await readPackageJson(root);
  const deps = { ...pkg?.dependencies, ...pkg?.devDependencies };
  const found = [];
  if (deps['expo-router']) found.push('expo-router');
  if (deps.next) found.push('next');
  if (deps['react-router'] || deps['react-router-dom']) found.push('react-router');
  return found;
}

/** Every source file under `dir` (repo-relative, posix), skipping dot folders and build output. */
export async function walk(root, dir, skip = SKIP_IN_ROUTES) {
  const out = [];
  let entries;
  try {
    entries = await readdir(path.join(root, dir), { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const rel = dir ? `${dir}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (entry.name.startsWith('.') || skip.has(entry.name)) continue;
      out.push(...(await walk(root, rel, skip)));
    } else if (SOURCE_EXT.test(entry.name)) {
      out.push(rel);
    }
  }
  return out;
}

const isGroup = (seg) => /^\([^.)][^)]*\)$/.test(seg);

/** `[id]` → `{ name: 'id' }`, `[...rest]` and `[[...rest]]` → catch-all; null for a plain segment. */
function paramOf(seg) {
  const m = /^\[(\[)?(\.\.\.)?([^\][]+)\]\]?$/.exec(seg);
  return m ? { name: m[3], catchAll: !!m[2], optional: !!m[1] } : null;
}

function toRoute(segments, file, framework, kind) {
  const kept = segments.filter((s) => !isGroup(s));
  return {
    path: `/${kept.join('/')}`,
    file,
    params: kept.map(paramOf).filter(Boolean).map((p) => p.name),
    framework,
    kind,
  };
}

/** `app` unless only `src/app` exists (what expo-router and Next both do). */
function pickDir(root, name) {
  if (existsSync(path.join(root, name))) return name;
  if (existsSync(path.join(root, 'src', name))) return `src/${name}`;
  return null;
}

async function expoRoutes(root) {
  const dir = pickDir(root, 'app');
  if (!dir) return [];
  const routes = [];
  for (const file of await walk(root, dir)) {
    if (!/\.(tsx|ts|jsx|js)$/.test(file)) continue;
    const segments = file.slice(dir.length + 1).replace(/\.(tsx|ts|jsx|js)$/, '').split('/');
    // home.web.tsx and home.tsx are one route.
    const base = segments.pop().replace(/\.(web|native|ios|android)$/, '');
    if (base.endsWith('+api')) {
      routes.push(toRoute([...segments, base.slice(0, -4)].filter((s) => s && s !== 'index'), file, 'expo-router', 'api'));
    } else if (base === '_layout') {
      routes.push(toRoute(segments, file, 'expo-router', 'layout'));
    } else if (!base.startsWith('+') && !base.startsWith('_')) {
      routes.push(toRoute(base === 'index' ? segments : [...segments, base], file, 'expo-router', 'page'));
    }
  }
  return routes;
}

async function nextRoutes(root) {
  const routes = [];
  const appDir = pickDir(root, 'app');
  if (appDir) {
    for (const file of await walk(root, appDir)) {
      const segments = file.slice(appDir.length + 1).split('/');
      const base = segments.pop().replace(SOURCE_EXT, '');
      // Private folders, parallel slots and intercepting routes aren't addresses of their own.
      if (segments.some((s) => s.startsWith('_') || s.startsWith('@') || /^\(\.+\)/.test(s))) continue;
      if (base === 'page') routes.push(toRoute(segments, file, 'next', 'page'));
      else if (base === 'layout') routes.push(toRoute(segments, file, 'next', 'layout'));
      else if (base === 'route') routes.push(toRoute(segments, file, 'next', 'api'));
    }
  }
  const pagesDir = pickDir(root, 'pages');
  if (pagesDir) {
    for (const file of await walk(root, pagesDir)) {
      const segments = file.slice(pagesDir.length + 1).replace(SOURCE_EXT, '').split('/');
      const base = segments.pop();
      if (segments[0] === 'api') {
        routes.push(toRoute(base === 'index' ? segments : [...segments, base], file, 'next', 'api'));
      } else if (!base.startsWith('_') && !(segments.length === 0 && /^(404|500)$/.test(base))) {
        routes.push(toRoute(base === 'index' ? segments : [...segments, base], file, 'next', 'page'));
      }
    }
  }
  return routes;
}

// ── React Router: best effort, from `path` literals ─────────────────────────

/**
 * `text` with comments and the contents of strings blanked out (same length,
 * so offsets still line up), for counting brackets without being fooled.
 */
export function blankStringsAndComments(text) {
  const out = text.split('');
  let i = 0;
  const blank = (from, to) => {
    for (let k = from; k < to; k++) if (out[k] !== '\n') out[k] = ' ';
  };
  while (i < text.length) {
    const ch = text[i];
    const next = text[i + 1];
    if (ch === '/' && next === '/') {
      const end = text.indexOf('\n', i);
      const stop = end < 0 ? text.length : end;
      blank(i, stop);
      i = stop;
    } else if (ch === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2);
      const stop = end < 0 ? text.length : end + 2;
      blank(i, stop);
      i = stop;
    } else if (ch === '"' || ch === "'" || ch === '`') {
      let j = i + 1;
      while (j < text.length && text[j] !== ch && (ch === '`' || text[j] !== '\n')) j += text[j] === '\\' ? 2 : 1;
      // An apostrophe in JSX text ("isn't"), not a string.
      if (text[j] !== ch) {
        i++;
        continue;
      }
      blank(i + 1, Math.min(j, text.length));
      i = j + 1;
    } else {
      i++;
    }
  }
  return out.join('');
}

const ROUTE_LITERAL = /^[\w\-./:*?@~()[\]]*$/;

function joinPath(parent, child) {
  if (child.startsWith('/')) return child;
  const base = parent === '/' ? '' : parent;
  return child ? `${base}/${child}` : parent;
}

/** `/users/:id/*` → `/users/[id]/[...splat]`. */
function normalisePattern(p) {
  const segments = p
    .split('/')
    .filter(Boolean)
    .map((seg) => {
      if (seg === '*') return '[...splat]';
      const m = /^:([\w-]+)\??$/.exec(seg);
      return m ? `[${m[1]}]` : seg;
    });
  return `/${segments.join('/')}`;
}

/**
 * Route objects (`{ path: 'x', children: [...] }`), nested ones joined to their
 * parent: `[{ path, element, parents }]`. `element` is the source of what it
 * shows ('' when it says nothing readable), `parents` that of the routes it is
 * nested in, outermost first.
 */
function objectRoutes(text, blanked) {
  const found = [];
  const open = []; // per brace depth: the route object open at that depth
  let depth = 0;
  const at = (d) => (open[d] ||= { path: undefined, element: '' });
  const key = /[{}]|\b(path|index|element|Component|lazy)\s*:\s*/g;
  let m;
  while ((m = key.exec(blanked))) {
    if (m[0] === '{') {
      open[++depth] = undefined;
    } else if (m[0] === '}') {
      depth = Math.max(0, depth - 1);
    } else {
      const outer = open.slice(0, depth).filter(Boolean);
      const parent = outer.reduce((p, o) => o.path ?? p, '/');
      const parents = () => outer.map((o) => o.element);
      const rest = text.slice(key.lastIndex);
      if (m[1] === 'index') {
        if (/^true\b/.test(rest)) found.push({ path: parent, route: at(depth), parents });
        continue;
      }
      if (m[1] !== 'path') {
        // Up to where the next key of the same object starts, or the object ends.
        const end = valueEnd(blanked, key.lastIndex);
        at(depth).element = text.slice(key.lastIndex, end);
        key.lastIndex = end;
        continue;
      }
      const lit = /^(["'`])([^"'`\n]*)\1/.exec(rest);
      if (!lit || !ROUTE_LITERAL.test(lit[2])) continue;
      const route = at(depth);
      route.path = joinPath(parent, lit[2]);
      found.push({ path: route.path, route, parents });
    }
  }
  // Read last: `element` may stand after `path` in the source.
  return found.map(({ path: p, route, parents }) => ({ path: p, element: route.element, parents: parents().filter(Boolean) }));
}

/** Where the value starting at `from` ends: the first comma or closing bracket outside its own brackets. */
export function valueEnd(blanked, from) {
  let depth = 0;
  for (let i = from; i < blanked.length; i++) {
    const ch = blanked[i];
    if ('({['.includes(ch)) depth++;
    else if (')}]'.includes(ch) && --depth < 0) return i;
    else if (ch === ',' && depth === 0) return i;
  }
  return blanked.length;
}

/** Where the JSX tag opened before `from` ends: the first `>` outside braces (`element={<Home />}` has its own). */
export function tagEnd(blanked, from) {
  let braces = 0;
  let i = from;
  for (; i < blanked.length; i++) {
    if (blanked[i] === '{') braces++;
    else if (blanked[i] === '}') braces--;
    else if (blanked[i] === '>' && braces <= 0) break;
  }
  return i;
}

/** `<Route path="x">` elements, in the same shape as objectRoutes. */
function jsxRoutes(text, blanked) {
  const found = [];
  const open = []; // the <Route> elements we're inside; `path` is null for a pathless one
  const tag = /<Route\b|<\/Route\s*>/g;
  let m;
  while ((m = tag.exec(blanked))) {
    if (m[0].startsWith('</')) {
      open.pop();
      continue;
    }
    const i = tagEnd(blanked, tag.lastIndex);
    const attrs = text.slice(tag.lastIndex, i);
    const element = /(?:^|\s)(?:element|Component|component|lazy)\s*=\s*\{/.exec(blanked.slice(tag.lastIndex, i));
    const shows = element ? text.slice(tag.lastIndex + element.index + element[0].length, valueEnd(blanked, tag.lastIndex + element.index + element[0].length)) : '';
    const selfClosing = blanked[i - 1] === '/';
    tag.lastIndex = i + 1;
    const parent = [...open].reverse().find((o) => o.path !== null)?.path ?? '/';
    const parents = open.map((o) => o.element).filter(Boolean);
    const lit = /(?:^|\s)path\s*=\s*\{?\s*(["'`])([^"'`\n]*)\1/.exec(attrs);
    let full = null;
    if (lit && ROUTE_LITERAL.test(lit[2])) {
      full = joinPath(parent, lit[2]);
      found.push({ path: full, element: shows, parents });
    } else if (/(?:^|\s)index(?=[\s=/]|$)/.test(attrs.replace(/\{[\s\S]*\}/g, ''))) {
      found.push({ path: parent, element: shows, parents });
    }
    if (!selfClosing) open.push({ path: full, element: shows });
  }
  return found;
}

/** Every React Router route in the source, with what it shows: `[{ path, element, parents, file, text }]`. */
export async function reactRouterElements(root) {
  const routes = [];
  for (const file of await walk(root, '', SKIP_DIRS)) {
    if (!/\.(tsx|ts|jsx|js)$/.test(file) || /\.(test|spec|stories|d)\.[jt]sx?$/.test(file)) continue;
    const text = await readFile(path.join(root, file), 'utf-8').catch(() => '');
    if (!/['"](react-router|react-router-dom)['"]/.test(text)) continue;
    const blanked = blankStringsAndComments(text);
    for (const route of [...objectRoutes(text, blanked), ...jsxRoutes(text, blanked)]) {
      const pattern = normalisePattern(route.path);
      // A bare `*` at the top is the not-found page, not an address.
      if (pattern === '/[...splat]') continue;
      routes.push({ ...route, path: pattern, file, text });
    }
  }
  return routes;
}

async function reactRouterRoutes(root) {
  return (await reactRouterElements(root)).map((r) => toRoute(r.path.split('/').filter(Boolean), r.file, 'react-router', 'page'));
}

/**
 * The app's routes: `[{ path, file, params, framework, kind }]`, sorted by
 * path. `kind` is 'page' (something to look at), 'layout' or 'api'. The Klose
 * harness route itself is left out.
 */
export async function discoverRoutes(root, { harnessPath = '/__klose', routers } = {}) {
  const using = routers || (await detectRouters(root));
  const all = [];
  if (using.includes('expo-router')) all.push(...(await expoRoutes(root)));
  if (using.includes('next')) all.push(...(await nextRoutes(root)));
  if (using.includes('react-router')) all.push(...(await reactRouterRoutes(root)));
  const seen = new Set();
  return all
    // Next.js has a harness page per component, below the harness path.
    .filter((r) => r.path !== harnessPath && !r.path.startsWith(`${harnessPath}/`))
    .filter((r) => {
      // One page per address (home.tsx and home.web.tsx, a parent route and its index child).
      const key = `${r.framework} ${r.kind} ${r.path}${r.kind === 'page' ? '' : ` ${r.file}`}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => a.path.localeCompare(b.path) || a.kind.localeCompare(b.kind));
}

// ── The map ─────────────────────────────────────────────────────────────────

/**
 * The address of `route` with `params` filled in: `{ pathname }`, or
 * `{ missing: [names] }` when a param has no value. An optional catch-all
 * (`[[...slug]]`) with no value is simply left off.
 */
export function fillRoute(routePath, params = {}) {
  const missing = [];
  const out = [];
  for (const seg of routePath.split('/').filter(Boolean)) {
    const p = paramOf(seg);
    if (!p) {
      out.push(seg);
      continue;
    }
    const value = params[p.name];
    if (value === undefined || value === '') {
      if (!p.optional) missing.push(p.name);
      continue;
    }
    const parts = p.catchAll ? String(value).split('/').filter(Boolean) : [String(value)];
    out.push(...parts.map(encodeURIComponent));
  }
  return missing.length ? { missing } : { pathname: `/${out.join('/')}` };
}

const CARD = { width: 480, height: 360 };
const GAP = 80;
const START = { x: 200, y: 160 };
const PER_ROW = 5;
/** In a map laid out by links: room for the words on an arrow, and how many cards stand under each other. */
const LINK_GAP = 220;
const PER_COLUMN = 5;

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/** The note a card carries while its route still needs params. */
export function needsParamsNote(routePath, missing) {
  const flags = missing.map((name) => `--param ${name}=<value>`).join(' ');
  return `No live frame yet: ${routePath} needs ${missing.length === 1 ? 'a value' : 'values'} for ${missing.map((n) => `[${n}]`).join(', ')}. Run "klose map ${flags}" to fill it in.`;
}

/**
 * What `klose map` should do to a project, without doing it.
 *
 * - `add`: cards for page routes the project has no card for yet, laid out
 *   below everything already there, one band per first path segment. On an empty
 *   canvas, with the app's links (`graph`), they stand in columns instead: where
 *   the app starts on the left, then what is one step away, and so on;
 * - `fill`: `{ id, updates }` for cards made earlier without an address whose
 *   params now have values (nothing else on an existing card is ever touched);
 * - `kept`: routes that already have a card;
 * - `missing`: routes on cards that the app no longer has, with the cards' ids;
 * - `needParams`: routes still waiting for `--param` values.
 *
 * `paramsFor(route)` gives a route's values where `params` has none.
 */
export function planMap({ routes, nodes = [], devServer, params = {}, paramsFor = () => ({}), graph = null }) {
  const base = String(devServer || '').replace(/\/+$/, '');
  if (!isAllowedLiveUrl(base)) {
    throw new Error(`dev server must be http(s) on localhost, 127.0.0.1, [::1] or *.localhost, with no credentials: ${JSON.stringify(devServer)}`);
  }
  // An unnamed catch-all is where unknown addresses end up, not a page to look at.
  const pages = routes.filter((r) => r.kind === 'page' && !r.path.endsWith('/[...splat]'));
  // The card for a route itself is the one with no `state`; state cards sit beside it.
  const routeCards = new Map();
  for (const n of nodes) if (typeof n.route === 'string' && !n.state && !routeCards.has(n.route)) routeCards.set(n.route, n);

  const add = [];
  const fill = [];
  const kept = [];
  const needParams = [];
  const fresh = [];
  for (const route of pages) {
    const filled = fillRoute(route.path, { ...paramsFor(route.path), ...params });
    const url = filled.pathname !== undefined ? `${base}${filled.pathname === '/' ? '/' : filled.pathname}` : null;
    if (!url) needParams.push({ route: route.path, params: filled.missing });
    const card = routeCards.get(route.path);
    if (!card) {
      fresh.push({ route, url, missing: filled.missing });
      continue;
    }
    kept.push(route.path);
    if (url && !card.url && !card.code) {
      const updates = { url };
      if (typeof card.notes === 'string' && card.notes.startsWith('No live frame yet: ')) updates.notes = '';
      fill.push({ id: card.id, route: route.path, updates });
    }
  }

  const placed = nodes.filter((n) => isNum(n.x) && isNum(n.y));
  let y = placed.length ? Math.max(...placed.map((n) => n.y + (isNum(n.height) ? n.height : CARD.height))) + GAP : START.y;
  const card = ({ route, url, missing }, x, top) => ({
    name: route.path,
    description: `The ${route.path} route (${route.file}).`,
    route: route.path,
    ...(url ? { url } : { notes: needsParamsNote(route.path, missing) }),
    x,
    y: top,
    ...CARD,
  });
  const far = graph && !placed.length ? depths(graph) : null;
  if (far && new Set(fresh.map((f) => far.get(f.route.path)).filter((d) => d !== undefined)).size > 1) {
    const reached = fresh.filter((f) => far.has(f.route.path)).sort((a, b) => far.get(a.route.path) - far.get(b.route.path));
    let x = START.x;
    let row = 0;
    let depth = 0;
    let lowest = y;
    for (const item of reached) {
      if (far.get(item.route.path) !== depth || row === PER_COLUMN) {
        depth = far.get(item.route.path);
        x += CARD.width + LINK_GAP;
        row = 0;
      }
      add.push(card(item, x, y + row * (CARD.height + GAP)));
      row += 1;
      lowest = Math.max(lowest, y + row * (CARD.height + GAP));
    }
    fresh.splice(0, fresh.length, ...fresh.filter((f) => !far.has(f.route.path)));
    y = lowest;
  }
  const groups = new Map();
  for (const item of fresh) {
    const group = item.route.path.split('/')[1] || '';
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(item);
  }
  for (const items of groups.values()) {
    items.forEach((item, i) => add.push(card(item, START.x + (i % PER_ROW) * (CARD.width + GAP), y + Math.floor(i / PER_ROW) * (CARD.height + GAP))));
    y += Math.ceil(items.length / PER_ROW) * (CARD.height + GAP);
  }

  const live = new Set(pages.map((r) => r.path));
  const gone = new Map();
  for (const n of nodes) {
    if (typeof n.route !== 'string' || live.has(n.route)) continue;
    if (!gone.has(n.route)) gone.set(n.route, []);
    gone.get(n.route).push(n.id);
  }
  const missing = [...gone].map(([route, nodeIds]) => ({ route, nodeIds }));
  return { add, fill, kept, missing, needParams };
}

/** The dev server `klose map` frames when none is given: the harness config's, else the router's usual one. */
export async function defaultDevServer(root, routers) {
  try {
    const config = JSON.parse(await readFile(path.join(root, 'klose.config.json'), 'utf-8'));
    if (isAllowedLiveUrl(config?.devServer)) return config.devServer;
  } catch {
    // No harness config, or not readable: fall through to the router's default.
  }
  return DEFAULT_DEV_SERVERS[routers[0]] || null;
}

/** The harness route to leave off the map: klose.config.json's `harnessPath`, else the default. */
export async function harnessPathOf(root) {
  try {
    const config = JSON.parse(await readFile(path.join(root, 'klose.config.json'), 'utf-8'));
    if (typeof config?.harnessPath === 'string') return config.harnessPath;
  } catch {
    // none
  }
  return '/__klose';
}
