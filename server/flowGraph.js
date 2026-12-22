// How an app's pages lead to each other, read off its source (never run): a
// rough map of its flows. `klose flow links` prints it, the canvas draws it as
// arrows between page cards, and `klose flow check` holds a designed flow
// against it.
//
// It is a reading, not a proof. A page's links are the ones written in the
// files it is made of (followed through imports), so one shown only sometimes
// counts, and an address put together in a way this can't follow doesn't.
import { existsSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { ANY, matchRoute } from './links.js';
import { aliasesOf, resolveImport } from './nextApp.js';
import { SKIP_DIRS, blankStringsAndComments, detectRouters, discoverRoutes, harnessPathOf, reactRouterElements, tagEnd, valueEnd, walk } from './routes.js';

const CODE = /\.(tsx|ts|jsx|js|mjs)$/;
const NOT_APP = /\.(test|spec|stories|d)\.[jt]sx?$/;
const MAX_BYTES = 512 * 1024;
const MAX_FILES_PER_PAGE = 400;
const MAX_LABEL = 60;

// ── Addresses ───────────────────────────────────────────────────────────────

/**
 * The address a string or template literal spells, with ANY where it has a
 * value: `/events/${id}/run?x=1` → `/events/␀/run`. `call(name)` gives the
 * address a helper returns (`${eventPath(id)}/run`), or null.
 */
function addressOf(literal, call) {
  const quote = literal[0];
  let body = literal.slice(1, -1);
  if (quote === '`') {
    let out = '';
    for (let i = 0; i < body.length; ) {
      if (body[i] === '$' && body[i + 1] === '{') {
        const end = valueEnd(blankStringsAndComments(body), i + 2);
        const inner = body.slice(i + 2, end).trim();
        const helper = /^([A-Za-z_$][\w$]*)\s*\(/.exec(inner);
        out += (helper && call(helper[1])) || ANY;
        i = end + 1;
      } else {
        out += body[i++];
      }
    }
    body = out;
  }
  return body.replace(/[?#].*$/s, '');
}

// ── Source files ────────────────────────────────────────────────────────────

/** Reads the app's source files, once each, with what the graph needs from them. */
class Sources {
  constructor(root, aliases) {
    this.root = root;
    this.ctx = { root, aliases, loose: true };
    this.files = new Map();
    this.helpers = new Map(); // function name -> the addresses it can return, or null when files disagree
  }

  async get(file) {
    if (this.files.has(file)) return this.files.get(file);
    let info = null;
    try {
      if (CODE.test(file) && statSync(file).size <= MAX_BYTES) info = readSource(await readFile(file, 'utf-8'));
    } catch {
      // gone or unreadable: it links to nothing
    }
    this.files.set(file, info);
    return info;
  }

  resolve(from, spec) {
    const { file } = resolveImport(this.ctx, from, spec);
    return file && CODE.test(file) && !NOT_APP.test(file) && !file.includes(`${path.sep}node_modules${path.sep}`) ? file : null;
  }

  /** Small functions that put an address together: `const cardPath = (id) => \`/cards/${id}\``. */
  async readHelpers(files) {
    const raw = new Map();
    for (const file of files) {
      const info = await this.get(path.join(this.root, file));
      if (!info) continue;
      for (const { name, literals } of info.helpers) raw.set(name, raw.has(name) && raw.get(name).join() !== literals.join() ? [] : literals);
    }
    const resolve = (name, seen = new Set()) => {
      if (this.helpers.has(name)) return this.helpers.get(name);
      // One that can lead to different places says too little to draw an arrow.
      if (!raw.has(name) || seen.has(name) || raw.get(name).length !== 1) return null;
      const address = addressOf(raw.get(name)[0], (inner) => resolve(inner, new Set([...seen, name])));
      const value = address.startsWith('/') || address.startsWith(ANY + '/') ? address : null;
      this.helpers.set(name, value);
      return value;
    };
    for (const name of raw.keys()) resolve(name);
  }
}

const LITERAL = /(["'])(?:\\.|(?!\1)[^\\\n])*\1|`(?:\\.|\$\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}|[^\\`$]|\$(?!\{))*`/g;

function readSource(text) {
  const blanked = blankStringsAndComments(text);
  const imports = [];
  const add = (what, spec, reexport = false) => imports.push({ spec, names: what, reexport });
  // The keywords are looked for with strings blanked, so only real imports count; the address is read from the source.
  for (const m of blanked.matchAll(/\b(import|export)\b([^;'"`()]*?)\bfrom\s*(["'])/g)) {
    const spec = readLiteral(text, m.index + m[0].length - 1);
    if (!spec || /^\s*type\b(?!\s*,|\s+from)/.test(m[2])) continue;
    add(namesIn(m[2]), spec, m[1] === 'export');
  }
  for (const m of blanked.matchAll(/\bimport\s*\(\s*(?:\/\*[\s\S]*?\*\/\s*)?(["'`])/g)) {
    const spec = readLiteral(text, m.index + m[0].length - 1);
    if (spec) add([{ name: 'default', as: lazyName(blanked, m.index) }], spec);
  }
  const helpers = [];
  for (const m of blanked.matchAll(/\b(?:function\s+([A-Za-z_$][\w$]*)\s*\(|(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\(?[^=;{}]*?\)?\s*(?::\s*[\w<>| ]+)?=>)/g)) {
    const name = m[1] || m[2];
    const body = bodyFrom(text, blanked, m.index + m[0].length - (m[1] ? 1 : 0), !!m[1]);
    if (!body || body.length > 1500) continue;
    const returned = m[1] || body.trimStart().startsWith('{')
      ? [...body.matchAll(/\breturn\s+([\s\S]*?)(?:;|\n)/g)].map((r) => r[1])
      : [body];
    const literals = returned.flatMap((r) => [...r.matchAll(LITERAL)].slice(0, 1).map((l) => (r.trim().startsWith(l[0]) ? l[0] : ''))).filter((l) => /^[`'"](\/|\$\{)/.test(l));
    if (literals.length && literals.length === returned.length) helpers.push({ name, literals: [...new Set(literals)] });
  }
  return { text, blanked, imports, helpers };
}

const readLiteral = (text, at) => /^(["'`])([^"'`\n$]*)\1/.exec(text.slice(at, at + 300))?.[2] || null;

/** What an import clause names: `X, { Y as Z }` → [{ name: 'default', as: 'X' }, { name: 'Y', as: 'Z' }]; '*' for everything. */
function namesIn(clause) {
  const out = [];
  const braces = /\{([^}]*)\}/.exec(clause);
  for (const part of (braces?.[1] || '').split(',')) {
    const m = /^\s*(type\s+)?([\w$]+)(?:\s+as\s+([\w$]+))?\s*$/.exec(part);
    if (m && !m[1]) out.push({ name: m[2], as: m[3] || m[2] });
  }
  const rest = clause.replace(/\{[^}]*\}/, '');
  const star = /\*(?:\s*as\s+([\w$]+))?/.exec(rest);
  if (star) out.push({ name: '*', as: star[1] || '*' });
  const own = /^\s*([\w$]+)/.exec(rest.replace(/\*[\s\S]*/, ''));
  if (own) out.push({ name: 'default', as: own[1] });
  return out;
}

/** `const Page = lazy(() => import(…))` → 'Page'. */
const lazyName = (blanked, at) => /\b(?:const|let|var)\s+([\w$]+)\s*=[^;=]*(?:=>[^;=]*)?$/.exec(blanked.slice(Math.max(0, at - 200), at))?.[1] || null;

/** The body of a function whose parameters start at `from` (or whose arrow ends there). */
function bodyFrom(text, blanked, from, hasParams) {
  let i = from;
  if (hasParams) {
    i = valueEnd(blanked, from + 1) + 1;
    i = blanked.indexOf('{', i);
    if (i < 0) return null;
  }
  while (/\s/.test(blanked[i] || '')) i++;
  if (blanked[i] === '{' || blanked[i] === '(') return text.slice(i, valueEnd(blanked, i + 1) + 1);
  const end = blanked.slice(i).search(/;|\n(?!\s*[.?:+|&])/);
  return text.slice(i, end < 0 ? text.length : i + end);
}

/** The source of one component of a file, when it can be told apart: a routes file often holds a few small ones. */
function partOf(info, name) {
  const m = new RegExp(`\\b(?:function\\s+${name}\\s*\\(|(?:const|let)\\s+${name}\\b[^=]*=)`).exec(info.blanked);
  if (!m) return null;
  let from = m.index + m[0].length;
  let to;
  if (m[0].endsWith('(')) {
    const open = info.blanked.indexOf('{', valueEnd(info.blanked, from) + 1);
    if (open < 0) return null;
    to = valueEnd(info.blanked, open + 1);
  } else {
    to = valueEnd(info.blanked, from);
    const next = info.blanked.slice(from).search(/\n(?:export|const|let|function|class)\b/);
    if (next >= 0) to = Math.min(to, from + next);
  }
  return { from: m.index, to };
}

// ── What a page is made of ──────────────────────────────────────────────────

const usedIn = (code) => new Set(code.match(/[A-Za-z_$][\w$]*/g) || []);

/**
 * The files a page's elements are made of: `[{ file, from, to }]`, `from`/`to`
 * bounding a part of a file when only that part belongs to it. Stops at files
 * that define routes, which would lead to every page.
 */
async function filesOf(sources, starts, routeFiles) {
  const found = new Map();
  const visited = new Set();
  const queue = [...starts];
  while (queue.length && found.size < MAX_FILES_PER_PAGE) {
    const { file, names, part } = queue.shift();
    const key = `${file} ${part ? `${part.from}` : [...(names || ['*'])].sort().join()}`;
    if (visited.has(key)) continue;
    visited.add(key);
    const info = await sources.get(file);
    if (!info || (routeFiles.has(file) && !part)) continue;
    // A file that only passes things on is followed for the names asked for, not for everything it lists.
    const passesOn = !part && names && info.imports.some((i) => i.reexport);
    if (!found.has(file) || !part) found.set(part ? `${file}:${part.from}` : file, { file, from: part?.from ?? 0, to: part?.to ?? info.text.length });
    const used = part ? usedIn(info.blanked.slice(part.from, part.to)) : null;
    for (const imported of info.imports) {
      const wanted = imported.names.filter((n) => {
        if (used) return n.as && used.has(n.as);
        if (passesOn && imported.reexport) return n.name === '*' || names.has(n.as);
        return true;
      });
      if (!wanted.length) continue;
      const to = sources.resolve(file, imported.spec);
      if (!to) continue;
      const everything = wanted.some((n) => n.name === '*');
      const next = everything ? (imported.reexport ? names : null) : new Set(wanted.map((n) => n.name));
      if (everything && imported.reexport && names && !(await offers(sources, to, names))) continue;
      queue.push({ file: to, names: next });
    }
    if (used) for (const name of used) {
      if (!/^[A-Z]/.test(name)) continue;
      const own = partOf(info, name);
      if (own && own.from !== part.from) queue.push({ file, part: own });
    }
  }
  return [...found.values()];
}

/** Whether a file exports one of `names`, itself or through another. */
async function offers(sources, file, names, depth = 0) {
  const info = await sources.get(file);
  if (!info || depth > 4) return false;
  for (const name of names) if (new RegExp(`\\bexport\\b[^;\\n]*\\b${name.replace(/\$/g, '\\$')}\\b`).test(info.blanked)) return true;
  for (const i of info.imports) {
    if (!i.reexport || !i.names.some((n) => n.name === '*')) continue;
    const to = sources.resolve(file, i.spec);
    if (to && (await offers(sources, to, names, depth + 1))) return true;
  }
  return false;
}

/** The layouts a file route sits in (Next's `layout`, expo-router's `_layout`), nearest last. */
function layoutsAbove(root, routeFile) {
  const out = [];
  for (let dir = path.dirname(routeFile); dir !== '.' && dir !== '/'; dir = path.dirname(dir)) {
    for (const name of ['layout', '_layout', 'template', '_app']) for (const ext of ['.tsx', '.jsx', '.js', '.ts']) if (existsSync(path.join(root, dir, name + ext))) out.unshift(path.join(root, dir, name + ext));
  }
  return out.filter((f) => f !== path.join(root, routeFile));
}

// ── Links ───────────────────────────────────────────────────────────────────

const LINK_ATTR = /\b(?:href|to|action|formAction)\s*=\s*(?=["'{])/g;
const GO = /\b(?:(navigate|redirect|permanentRedirect|push)|[\w$]*[rR]outer(?:\.current)?\s*\.\s*(push|replace|navigate|dismissTo|prefetch)|(?:window\s*\.\s*)?location\s*\.\s*(assign|replace)|history\s*\.\s*(push|replace))\s*(?:<[^>()]*>)?\(/g;
const LOCATION_IS = /\blocation(?:\.href)?\s*=(?!=)\s*/g;
const LISTED = /\b(?:href|to|pathname)\s*:\s*/g;

/** `{…}` taken out, whatever is nested in it; a plain `{'text'}` stays. */
function withoutExpressions(text) {
  const plain = text.replace(/\{\s*(["'`])([^"'`{}$]*)\1\s*\}/g, '$2');
  let out = '';
  let depth = 0;
  for (const ch of plain) {
    if (ch === '{') depth++;
    else if (ch === '}') depth = Math.max(0, depth - 1);
    else if (!depth) out += ch;
  }
  return out;
}

const tidy = (text) => withoutExpressions(text).replace(/<[^>]*>/g, ' ').replace(/[<>]/g, ' ').replace(/&\w+;/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_LABEL);

/** What is written on the element whose tag opens at `open`: its aria-label, or its text. */
function labelOf({ text, blanked }, open) {
  const name = /^<([\w.$-]+)/.exec(text.slice(open))?.[1];
  if (!name) return '';
  const end = tagEnd(blanked, open + 1 + name.length);
  const attrs = text.slice(open, end);
  const said = ['aria-label', 'label', 'link', 'children', 'text', 'title'].map((key) => new RegExp(`(?<![\\w-])${key}\\s*=\\s*\\{?\\s*(["'])([^"'\\n]+)\\1`).exec(attrs)).find(Boolean);
  if (blanked[end - 1] === '/') return said ? tidy(said[2]) : '';
  const close = new RegExp(`</${name.replace(/[.$]/g, '\\$&')}\\s*>`).exec(text.slice(end));
  const inside = close && close.index < 1500 ? tidy(text.slice(end + 1, end + close.index)) : '';
  return inside && /[\p{L}\d]/u.test(inside) ? inside : said ? tidy(said[2]) : '';
}

/** Where the tag around `at` opens, when `at` is inside one's attributes; -1 otherwise. */
function tagAround({ blanked }, at) {
  for (let i = at, tries = 0; i >= 0 && tries < 40; tries++) {
    i = blanked.lastIndexOf('<', i - 1);
    if (i < 0) return -1;
    if (/^<[A-Za-z]/.test(blanked.slice(i, i + 2)) && !/[\w$)\]]/.test(blanked[i - 1] || ' ')) {
      const end = tagEnd(blanked, i + 1);
      if (end > at) return i;
      // Between tags: only plain attributes and handlers count, so stop at an element that closed before `at`.
      if (at - end > 1500) return -1;
    }
  }
  return -1;
}

/** `<Landing onSignIn={() => navigate(…)}>` says what it is for in the handler's name: "Sign in". */
function labelOfProp({ blanked }, open, at) {
  const name = [...blanked.slice(open, at).matchAll(/\bon([A-Z]\w*)\s*=\s*\{/g)].pop()?.[1];
  if (!name || /^(Click|Press|Submit|Select|Change|Tap|KeyDown|KeyUp|Action|PointerDown|MouseDown|Success|Done)$/.test(name)) return '';
  const words = name.replace(/([a-z\d])([A-Z])/g, '$1 $2').toLowerCase();
  return words[0].toUpperCase() + words.slice(1);
}

/** The button that runs a handler: for `const save = () => navigate(…)`, the text of `<Button onClick={save}>`. */
function labelOfHandler(info, at, from) {
  const before = info.blanked.slice(from, at);
  let name = null;
  for (const m of before.matchAll(/\b(?:function\s+([\w$]+)\s*\(|(?:const|let)\s+([\w$]+)\s*(?::[^=]+)?=\s*(?:useCallback\s*\(\s*)?(?:async\s*)?(?:\([^()]*\)|[\w$]+)\s*(?::[^=]+)?=>)/g)) {
    const candidate = m[1] || m[2];
    // Still open where the call is, so the call is in it.
    const start = from + m.index + m[0].length;
    if (valueEnd(info.blanked, m[1] ? info.blanked.indexOf('{', start) + 1 : start) >= at && !/^[A-Z]/.test(candidate)) name = candidate;
  }
  if (!name) return '';
  const use = new RegExp(`\\bon[A-Z]\\w*\\s*=\\s*\\{[^{}]*\\b${name.replace(/\$/g, '\\$')}\\b`).exec(info.blanked);
  if (!use) return '';
  const open = tagAround(info, use.index + 1);
  if (open < 0) return '';
  // A form is sent with its button.
  if (/^<(form|Form)\b/.test(info.text.slice(open))) {
    const submit = /<(?:button|Button)\b[^<]*type\s*=\s*(?:\{\s*)?["']submit["']/.exec(info.text.slice(open));
    return submit ? labelOf(info, open + submit.index) : '';
  }
  return labelOf(info, open);
}

/** Every address `code` could stand for: its literals, and calls to helpers that return one. */
function addressesIn(code, helpers) {
  const call = (name) => helpers.get(name) ?? null;
  const out = [];
  const spans = [];
  for (const m of code.matchAll(LITERAL)) {
    spans.push([m.index, m.index + m[0].length]);
    // `x === '/a' ? …` compares with an address, it doesn't lead there.
    if (/(?:[=!]==?|\bcase|\bincludes\(|\bstartsWith\()\s*$/.test(code.slice(0, m.index))) continue;
    const address = addressOf(m[0], call);
    if (/^\/(?!\/)/.test(address) || address.startsWith('./') || address.startsWith('../') || address === '..') out.push(address);
  }
  for (const m of code.matchAll(/\b([A-Za-z_$][\w$]*)\s*\(/g)) {
    if (spans.some(([a, b]) => m.index >= a && m.index < b)) continue;
    const address = call(m[1]);
    if (address) out.push(address);
  }
  return out;
}

/** The links written in part of a file: `[{ address, how, label, line }]`. */
function linksIn(info, from, to, helpers) {
  const { text, blanked } = info;
  const code = blanked.slice(from, to);
  const out = [];
  const lineOf = (at) => text.slice(0, at).split('\n').length;
  const add = (at, value, how, label) => {
    for (const address of addressesIn(value, helpers)) out.push({ address, how, label: label || '', line: lineOf(at) });
  };
  for (const m of code.matchAll(LINK_ATTR)) {
    const at = from + m.index;
    const start = at + m[0].length;
    const open = tagAround(info, at);
    if (open < 0) continue;
    const quote = text[start];
    let value;
    if (quote === '{') value = text.slice(start + 1, valueEnd(blanked, start + 1));
    else value = text.slice(start, text.indexOf(quote, start + 1) + 1);
    const tag = /^<([\w.$-]+)/.exec(text.slice(open))[1];
    // The page moves on by itself: nothing is pressed.
    const moves = /^(Navigate|Redirect)$/.test(tag);
    add(at, value, moves ? 'redirect' : /^(form|Form)$/.test(tag) ? 'form' : 'link', moves ? '' : labelOf(info, open));
  }
  const calls = [...code.matchAll(GO)].filter((m) => m[2] !== 'prefetch');
  for (const m of calls) {
    const at = from + m.index;
    // `const push = …` and `function redirect(` define one; a `.push(` on anything but a router fills a list.
    if (/(?:function\s+|\.\s*)$/.test(blanked.slice(Math.max(0, at - 12), at)) && m[1]) continue;
    const start = at + m[0].length;
    const value = text.slice(start, valueEnd(blanked, start));
    if (m[1] === 'push' && !/^\s*[`'"{]?\s*[/`'"p]/.test(value)) continue;
    const open = tagAround(info, at);
    const label = open >= 0 ? labelOf(info, open) || labelOfProp(info, open, at) : labelOfHandler(info, at, from);
    add(at, value, /edirect/.test(m[1] || '') ? 'redirect' : 'link', label);
  }
  for (const m of code.matchAll(LOCATION_IS)) {
    const at = from + m.index;
    const start = at + m[0].length;
    add(at, text.slice(start, valueEnd(blanked, start)).split(/;|\n/)[0], 'link', labelOfHandler(info, at, from));
  }
  for (const m of code.matchAll(LISTED)) {
    // `{ label: 'Events', href: '/events' }`: a menu written as a list. Inside a call or a tag it was read above.
    const at = from + m.index;
    if (tagAround(info, at) >= 0 || calls.some((c) => at > from + c.index && at < valueEnd(blanked, from + c.index + c[0].length))) continue;
    const start = at + m[0].length;
    const open = blanked.lastIndexOf('{', at);
    const object = open < 0 ? '' : text.slice(open, valueEnd(blanked, open + 1));
    if (object.length > 1500) continue;
    const name = /\b(?:label|title|name|text)\s*:\s*(["'`])([^"'`\n$]+)\1/.exec(object)?.[2];
    if (name) add(at, text.slice(start, valueEnd(blanked, start)), 'link', name.slice(0, MAX_LABEL));
  }
  return out;
}

/** A relative address against the page it is on (`settings`, `../cards`). */
function absolute(address, route) {
  if (address.startsWith('/') || address.startsWith(ANY)) return address.replace(new RegExp(`^${ANY}(?=/)`), '');
  const at = route.split('/').filter(Boolean).map((s) => (s.startsWith('[') ? ANY : s));
  for (const part of address.split('/')) {
    if (part === '..') at.pop();
    else if (part && part !== '.') at.push(part);
  }
  return `/${at.join('/')}`;
}

// ── The graph ───────────────────────────────────────────────────────────────

/** In as many pages as this, a link is the app's menu rather than a step from one page to the next. */
const MENU_SHARE = 0.6;
const MENU_PAGES = 4;

/**
 * `{ routes: [path], links: [{ from, to, label, how, file, line, menu? }], unread: [path] }`.
 *
 * `how` is 'link' (pressed), 'form' or 'redirect' (by itself). `menu` marks one
 * that nearly every page has. `unread` are pages whose component couldn't be
 * found, so nothing is known of where they lead.
 */
export async function readFlowGraph(root, { harnessPath } = {}) {
  const routers = await detectRouters(root);
  // React Router's `x/*` catches what no other route does: nobody goes there on purpose.
  const pages = (await discoverRoutes(root, { harnessPath: harnessPath || (await harnessPathOf(root)), routers })).filter((r) => r.kind === 'page' && !r.path.endsWith('/[...splat]'));
  const routes = [...new Set(pages.map((r) => r.path))];
  const sources = new Sources(root, await aliasesOf(root));
  const all = (await walk(root, '', SKIP_DIRS)).filter((f) => CODE.test(f) && !NOT_APP.test(f) && !f.startsWith('klose.'));
  await sources.readHelpers(all);

  // What each page is made of: itself, and what it is wrapped in.
  const starts = new Map();
  const routeFiles = new Set();
  if (routers.includes('react-router')) {
    for (const route of await reactRouterElements(root)) {
      const file = path.join(root, route.file);
      routeFiles.add(file);
      const info = await sources.get(file);
      if (!info) continue;
      const known = starts.get(route.path) || { own: [], around: [] };
      if (!routes.includes(route.path)) continue;
      const begin = async (element) => {
        const out = [];
        const lazy = /import\s*\(\s*(["'`])([^"'`]+)\1/.exec(element);
        if (lazy) out.push({ file: sources.resolve(file, lazy[2]), names: null });
        for (const name of new Set(element.match(/(?<![\w$.'"/-])[A-Z][\w$]*/g) || [])) {
          // `element={<Navigate to="/events" />}` is the page itself.
          if (/^(Navigate|Redirect)$/.test(name)) {
            known.moves = element;
            continue;
          }
          const imported = info.imports.find((i) => !i.reexport && i.names.some((n) => n.as === name));
          if (imported) out.push({ file: sources.resolve(file, imported.spec), names: new Set(imported.names.filter((n) => n.as === name).map((n) => n.name)) });
          else {
            const part = partOf(info, name);
            if (part) out.push({ file, part });
          }
        }
        return out.filter((s) => s.file);
      };
      known.own.push(...(await begin(route.element)));
      for (const parent of route.parents) known.around.push(...(await begin(parent)));
      known.file ||= route.file;
      starts.set(route.path, known);
    }
  }
  for (const page of pages) {
    if (page.framework === 'react-router') continue;
    const file = path.join(root, page.file);
    const known = starts.get(page.path) || { own: [], around: [], file: page.file };
    known.own.push({ file, names: null });
    known.around.push(...layoutsAbove(root, page.file).map((f) => ({ file: f, names: null })));
    starts.set(page.path, known);
  }

  const found = new Map(); // `file:line address` -> { link, pages: Set, around: bool }
  const unread = [];
  const partsRead = new Map();
  const read = (part) => {
    const key = `${part.file}:${part.from}`;
    if (!partsRead.has(key)) partsRead.set(key, linksIn(sources.files.get(part.file), part.from, part.to, sources.helpers));
    return partsRead.get(key);
  };
  for (const route of routes) {
    const known = starts.get(route);
    if (!known || (!known.own.length && !known.moves)) unread.push(route);
    if (!known) continue;
    const note = (link, file, around) => {
      const to = matchRoute(absolute(link.address, route), routes);
      if (!to || to === route) return;
      const key = `${file}:${link.line} ${to}`;
      if (!found.has(key)) found.set(key, { link: { ...link, to, file }, pages: new Map() });
      const at = found.get(key).pages;
      at.set(route, around && at.get(route) !== false);
    };
    if (known.moves) for (const address of addressesIn(known.moves, sources.helpers)) note({ address, how: 'redirect', label: '', line: 0 }, known.file, false);
    for (const part of await filesOf(sources, known.own, routeFiles)) for (const link of read(part)) note(link, path.relative(root, part.file).split(path.sep).join('/'), false);
    for (const part of await filesOf(sources, known.around, routeFiles)) for (const link of read(part)) note(link, path.relative(root, part.file).split(path.sep).join('/'), true);
  }

  const links = [];
  const seen = new Map();
  for (const { link, pages: on } of found.values()) {
    const everywhere = on.size >= MENU_PAGES && on.size >= routes.length * MENU_SHARE;
    for (const [from, around] of on) {
      const { address: _address, to, label, how, file, line } = link;
      const entry = { from, to, label, how, file, ...(line ? { line } : {}), ...(everywhere || (around && on.size > 1) ? { menu: true } : {}) };
      const key = `${from} ${to}`;
      const before = seen.get(key);
      // One arrow for each pair: the one that says most, and a step over a menu.
      if (before === undefined) {
        seen.set(key, links.length);
        links.push(entry);
      } else if (rank(entry) > rank(links[before])) links[before] = entry;
    }
  }
  links.sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to));
  return { routes, links, unread };
}

const rank = (l) => (l.menu ? 0 : 4) + (l.how === 'redirect' ? 0 : 2) + (l.label ? 1 : 0);
