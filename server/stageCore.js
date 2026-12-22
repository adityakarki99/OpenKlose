/**
 * The stage: the repo's real app, running on this machine, with everything it
 * reaches for outside itself answered by stand-ins. This file is the part with
 * no processes and no sockets: what `klose.stage/stage.json` may say, and what
 * a stand-in answers. server/stage.js runs it.
 *
 * A stage has *worlds*. A world is one set of stand-in data as it stands now:
 * what was created, changed and deleted, and which requests were made. Each
 * is addressed by host name (`w-<id>.s-<state>.localhost`): the pages on the
 * canvas share one, as they do in the app, and every state and every recorded
 * flow has its own, so none of them changes another.
 */

export const STAGE_DIR = 'klose.stage';
export const STAGE_FILE = `${STAGE_DIR}/stage.json`;

export const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'];

/** Hosts a dev server may still reach: what builds a page, never what it is about. */
export const DEFAULT_ALLOW = ['fonts.googleapis.com', 'fonts.gstatic.com'];

const NAME = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
const HOST = /^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)*(:\d{1,5})?$/i;
const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const isRepoFile = (f) => typeof f === 'string' && !!f && !/^(\/|[a-z]+:)/i.test(f) && !f.includes('\\') && !f.split('/').includes('..') && !/["\r\n]/.test(f);

// ── The config ──────────────────────────────────────────────────────────────

/** `GET /api/events/:id?tab=plan` → its parts, or `{ error }`. */
export function parseRequestKey(key) {
  const m = /^([A-Z]+|\*)\s+(\S+)$/.exec(String(key).trim());
  if (!m || (m[1] !== '*' && !METHODS.includes(m[1]))) {
    return { error: `${JSON.stringify(key)} must read like "GET /api/events" (a method, a space, a path or a full address)` };
  }
  const [, method, target] = m;
  let origin = null;
  let rest = target;
  if (/^https?:\/\//i.test(target)) {
    const at = target.indexOf('/', target.indexOf('//') + 2);
    origin = (at < 0 ? target : target.slice(0, at)).toLowerCase();
    rest = at < 0 ? '/' : target.slice(at);
  } else if (!target.startsWith('/')) return { error: `${JSON.stringify(key)}: the path must start with "/" or be a full http(s) address` };
  const q = rest.indexOf('?');
  const pathname = q < 0 ? rest : rest.slice(0, q);
  return { method, origin, pathname, query: q < 0 ? [] : [...new URLSearchParams(rest.slice(q + 1))] };
}

function repliesProblem(at, value) {
  const list = Array.isArray(value) ? value : [value];
  if (!list.length) return `${at} is an empty list`;
  for (const [i, reply] of list.entries()) {
    const here = Array.isArray(value) ? `${at}[${i}]` : at;
    if (!isObject(reply)) return `${here} must be an object like { "status": 200, "body": … }`;
    const unknown = Object.keys(reply).find((k) => !['status', 'body', 'headers', 'delay', 'after'].includes(k));
    if (unknown) return `${here} has ${JSON.stringify(unknown)}, which isn't one of status, body, headers, delay, after. The answer itself goes in "body"`;
    if (reply.status !== undefined && (!Number.isInteger(reply.status) || reply.status < 200 || reply.status > 599)) return `${here}.status must be a number from 200 to 599`;
    if (reply.delay !== undefined && (typeof reply.delay !== 'number' || reply.delay < 0 || reply.delay > 60_000)) return `${here}.delay must be milliseconds, up to 60000`;
    if (reply.headers !== undefined && (!isObject(reply.headers) || !Object.values(reply.headers).every((v) => typeof v === 'string'))) return `${here}.headers must map names to strings`;
    if (reply.after !== undefined) {
      const { error } = parseRequestKey(reply.after);
      if (error) return `${here}.after: ${error}`;
    }
  }
  return null;
}

function collectionProblem(at, path, value) {
  if (!/^(https?:\/\/[^/]+)?\//i.test(path) || path.includes('?')) return `${at} must be keyed by a path like "/api/events"`;
  const items = Array.isArray(value) ? value : value?.items;
  if (!Array.isArray(items) || !items.every(isObject)) return `${at}[${JSON.stringify(path)}] must be a list of records, or { "items": [ … ] }`;
  if (!Array.isArray(value)) {
    const unknown = Object.keys(value).find((k) => !['items', 'key', 'wrap', 'wrapOne'].includes(k));
    if (unknown) return `${at}[${JSON.stringify(path)}] has ${JSON.stringify(unknown)}, which isn't one of items, key, wrap, wrapOne`;
    for (const k of ['key', 'wrap', 'wrapOne']) if (value[k] !== undefined && typeof value[k] !== 'string') return `${at}[${JSON.stringify(path)}].${k} must be a string`;
  }
  return null;
}

const STORES = ['cookies', 'localStorage', 'sessionStorage'];

/** What a state may override, and the stage itself has: answers and what the browser starts with. */
function scenarioProblem(at, value) {
  if (value.requests !== undefined) {
    if (!isObject(value.requests)) return `${at}requests must be an object keyed like "GET /api/events"`;
    for (const [key, reply] of Object.entries(value.requests)) {
      const { error } = parseRequestKey(key);
      if (error) return `${at}requests: ${error}`;
      if (reply === null && at) continue; // a state takes a stand-in away
      const problem = repliesProblem(`${at}requests[${JSON.stringify(key)}]`, reply);
      if (problem) return problem;
    }
  }
  if (value.data !== undefined) {
    if (!isObject(value.data)) return `${at}data must be an object keyed by path, like "/api/events"`;
    for (const [path, list] of Object.entries(value.data)) {
      if (list === null && at) continue;
      const problem = collectionProblem(`${at}data`, path, list);
      if (problem) return problem;
    }
  }
  for (const store of STORES) {
    if (value[store] === undefined) continue;
    if (!isObject(value[store])) return `${at}${store} must be an object`;
  }
  return null;
}

/**
 * Check a parsed stage.json. Returns `{ config }` with defaults filled in, or
 * `{ error }` saying what to fix.
 */
export function validateStage(raw) {
  if (!isObject(raw)) return { error: `${STAGE_FILE} must be a JSON object` };
  const known = ['port', 'command', 'env', 'modules', 'allow', 'requests', 'data', 'answers', 'params', 'states', ...STORES];
  const unknown = Object.keys(raw).find((k) => !known.includes(k));
  if (unknown) return { error: `${STAGE_FILE} has ${JSON.stringify(unknown)}, which isn't one of ${known.join(', ')}` };
  const { port, command, env = {}, modules = {}, allow = [], states = {} } = raw;
  if (!Number.isInteger(port) || port < 1024 || port > 65535) return { error: 'port must be a whole number from 1024 to 65535' };
  if (command !== undefined && (typeof command !== 'string' || !command.trim())) return { error: 'command must be the line that starts the dev server, e.g. "npm run dev -- --port {port}"' };
  if (command !== undefined && !command.includes('{port}')) return { error: 'command must contain {port}: the stage picks the port the dev server listens on' };
  if (!isObject(env) || !Object.entries(env).every(([k, v]) => /^[A-Za-z_]\w*$/.test(k) && typeof v === 'string')) return { error: 'env must map variable names to strings' };
  if (!isObject(modules)) return { error: `modules must map what is imported to a stand-in file, e.g. { "@/lib/db": "${STAGE_DIR}/db.ts" }` };
  // Klose swaps modules in the Vite or Next.js it starts itself; anything else would quietly run the real ones.
  if (command && Object.keys(modules).length) return { error: 'modules only work in a Vite or Next.js app that Klose starts itself, not with "command"' };
  for (const [from, to] of Object.entries(modules)) {
    if (!from.trim() || /["\r\n\\]/.test(from)) return { error: `modules: ${JSON.stringify(from)} isn't something a file can import` };
    if (!isRepoFile(to)) return { error: `modules[${JSON.stringify(from)}] must be a file inside the repo (relative, no "..")` };
  }
  if (raw.answers !== undefined && (!isRepoFile(raw.answers) || !/\.m?js$/.test(raw.answers))) return { error: `answers must be a JavaScript file inside the repo, e.g. "${STAGE_DIR}/answers.mjs"` };
  if (!Array.isArray(allow) || !allow.every((h) => typeof h === 'string' && HOST.test(h))) return { error: 'allow must be a list of host names the app may really reach, e.g. ["images.example.com"]' };
  if (raw.params !== undefined && (!isObject(raw.params) || !Object.values(raw.params).every((v) => typeof v === 'string' || typeof v === 'number'))) return { error: 'params must map a route\'s parameter to a value, e.g. { "eventId": "1" }' };
  const problem = scenarioProblem('', raw);
  if (problem) return { error: problem };
  if (!isObject(states)) return { error: 'states must map a short name to what is different in it, e.g. { "empty": { "data": { "/api/events": [] } } }' };
  for (const [name, state] of Object.entries(states)) {
    if (!NAME.test(name)) return { error: `states: ${JSON.stringify(name)} must be lower-case letters, digits and "-" (it becomes part of an address)` };
    if (!isObject(state)) return { error: `states.${name} must be an object` };
    const odd = Object.keys(state).find((k) => !['requests', 'data', ...STORES].includes(k));
    if (odd) return { error: `states.${name} has ${JSON.stringify(odd)}, which isn't one of requests, data, ${STORES.join(', ')}` };
    const bad = scenarioProblem(`states.${name}.`, state);
    if (bad) return { error: bad };
  }
  return {
    config: {
      port,
      ...(command !== undefined ? { command: command.trim() } : {}),
      env,
      modules,
      allow,
      requests: raw.requests || {},
      data: raw.data || {},
      ...(raw.answers !== undefined ? { answers: raw.answers } : {}),
      params: raw.params || {},
      cookies: raw.cookies || {},
      localStorage: raw.localStorage || {},
      sessionStorage: raw.sessionStorage || {},
      states,
    },
  };
}

/** The stage as it is in `state`: the state's own entries over the stage's, `null` taking one away. */
export function scenarioOf(config, state) {
  const over = (state && config.states[state]) || {};
  const out = {};
  for (const key of ['requests', 'data', ...STORES]) {
    out[key] = Object.fromEntries(Object.entries({ ...config[key], ...(over[key] || {}) }).filter(([, v]) => v !== null));
  }
  return out;
}

/**
 * Values for the parameters of a route (`/events/[eventId]`), so it can be
 * opened without typing one: from the stage's `params`, else the first record
 * of the list the parameter is named after, or that the part before it is.
 */
export function routeParams(routePath, config) {
  const out = {};
  const lists = Object.entries(config?.data || {}).map(([path, value]) => ({ name: path.split('/').filter(Boolean).pop()?.toLowerCase() || '', items: Array.isArray(value) ? value : value.items, key: (!Array.isArray(value) && value.key) || 'id' }));
  const plural = (word) => [word, `${word}s`, `${word}es`, word.replace(/y$/, 'ies')];
  const parts = routePath.split('/').filter(Boolean);
  parts.forEach((part, i) => {
    const name = /^\[+(?:\.\.\.)?([^\]]+)\]+$/.exec(part)?.[1];
    if (!name) return;
    if (config?.params?.[name] !== undefined) {
      out[name] = String(config.params[name]);
      return;
    }
    const about = name.replace(/_?(id|slug|key)$/i, '').toLowerCase();
    const names = [...(about ? plural(about) : []), ...(i ? [parts[i - 1].toLowerCase()] : [])];
    const list = lists.find((l) => names.includes(l.name) && l.items.length);
    if (!list) return;
    const value = list.items[0][name] ?? list.items[0][list.key];
    if (value !== undefined && value !== null) out[name] = String(value);
  });
  return out;
}

// ── Worlds ──────────────────────────────────────────────────────────────────

/** `w-card1.s-empty.localhost:4310` → `{ world: 'card1', state: 'empty' }`; null for a host that isn't this machine. */
export function worldOfHost(host) {
  const name = String(host || '').toLowerCase().replace(/:\d+$/, '');
  if (name === 'localhost' || name === '127.0.0.1' || name === '[::1]') return { world: '', state: '' };
  if (!name.endsWith('.localhost')) return null;
  const out = { world: '', state: '' };
  for (const label of name.slice(0, -'.localhost'.length).split('.')) {
    if (label.startsWith('w-')) out.world = label.slice(2);
    else if (label.startsWith('s-')) out.state = label.slice(2);
    else return null;
  }
  return out;
}

/** The host name a world is reached at. */
export function hostOfWorld({ world, state } = {}) {
  return [world && `w-${world}`, state && `s-${state}`, 'localhost'].filter(Boolean).join('.');
}

/** A card's id as a host label: lower case, and only what a host name may hold. */
export const worldName = (id) => String(id).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);

/**
 * `url` (a page of the app) as it should be framed: on the stage, in `state`,
 * and in a world of its own when `world` is given. Null when `url` isn't a page
 * of the app this stage runs.
 */
export function stageAddress(url, stage, { state, world } = {}) {
  if (!stage?.port) return null;
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const here = worldOfHost(u.host);
  const onStage = here && Number(u.port) === stage.port;
  const isApp = onStage || (stage.devServer && u.origin === new URL(stage.devServer).origin);
  if (!isApp) return null;
  const at = { world: world ? worldName(world) : here?.world || '', state: state && (stage.states || []).includes(state) ? state : here?.state || '' };
  return `http://${hostOfWorld(at)}:${stage.port}${u.pathname}${u.search}${u.hash}`;
}

// ── Matching ────────────────────────────────────────────────────────────────

const segments = (pathname) => pathname.split('/').filter(Boolean);
const decode = (s) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

/**
 * Whether `pathname` fits `pattern`: `:name` is one segment, a trailing `*` any
 * rest. `{ params, score }` or null; the higher score is the closer fit.
 */
export function matchPath(pattern, pathname) {
  const want = segments(pattern);
  const have = segments(pathname);
  const params = {};
  let score = 0;
  for (let i = 0; i < want.length; i++) {
    if (want[i] === '*' && i === want.length - 1) return { params, score };
    if (have[i] === undefined) return null;
    if (want[i].startsWith(':') && want[i].length > 1) {
      params[want[i].slice(1)] = decode(have[i]);
      score += 2;
    } else if (want[i] === '*') score += 1;
    else if (decode(want[i]) === decode(have[i])) score += 3;
    else return null;
  }
  return want.length === have.length ? { params, score: score + 1 } : null;
}

/** Whether a request fits a parsed key. */
function fits(key, { method, origin, pathname, search }) {
  if (key.method !== '*' && key.method !== method && !(key.method === 'GET' && method === 'HEAD')) return null;
  if ((key.origin || null) !== (origin || null)) return null;
  const m = matchPath(key.pathname, pathname);
  if (!m) return null;
  for (const [name, value] of key.query) if (!search.getAll(name).includes(value)) return null;
  return { ...m, score: m.score + key.query.length + (key.method === '*' ? 0 : 0.5) };
}

const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
/** A new record's id, shaped like a UUID: an app may check that. Made without `crypto`, which Node 18 keeps to itself; nothing here is a secret. */
const newId = () => 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => Math.floor(Math.random() * 16).toString(16));
const jsonReply = (status, body) => ({ status, headers: { 'content-type': 'application/json; charset=utf-8' }, body: body === undefined ? '' : JSON.stringify(body) });

/** A request against a small list of records, the way most JSON APIs behave. */
function answerCollection(collection, params, id, { method, search, body }) {
  const { items, key, wrap, wrapOne } = collection;
  // `/events/:eventId/cards`: only that event's, where the records say whose they are.
  const belongs = (item) => Object.entries(params).every(([name, value]) => item[name] === undefined || String(item[name]) === value);
  const one = (item) => (wrapOne ? { [wrapOne]: item } : item);
  if (id === null) {
    if (method === 'GET' || method === 'HEAD') {
      const filters = [...search].filter(([name]) => items.some((item) => ['string', 'number', 'boolean'].includes(typeof item[name])));
      const list = items.filter((item) => belongs(item) && filters.every(([name, value]) => String(item[name]) === value));
      return jsonReply(200, wrap ? { [wrap]: list } : list);
    }
    if (method === 'POST') {
      const now = new Date().toISOString();
      const like = items[0] || {};
      const stamps = Object.fromEntries(['createdAt', 'updatedAt', 'created_at', 'updated_at'].filter((k) => typeof like[k] === 'string').map((k) => [k, now]));
      const item = { [key]: newId(), ...stamps, ...params, ...(isObject(body) ? body : {}) };
      items.push(item);
      return jsonReply(201, one(item));
    }
    return null;
  }
  const at = items.findIndex((item) => String(item[key]) === id && belongs(item));
  if (at < 0) return jsonReply(404, { error: 'Not found' });
  if (method === 'GET' || method === 'HEAD') return jsonReply(200, one(items[at]));
  if (method === 'PATCH' || method === 'PUT') {
    const next = isObject(body) ? body : {};
    items[at] = method === 'PUT' ? { [key]: items[at][key], ...next } : { ...items[at], ...next };
    return jsonReply(200, one(items[at]));
  }
  if (method === 'DELETE') {
    items.splice(at, 1);
    return { status: 204, headers: {}, body: '' };
  }
  return null;
}

/** Check what an answers file exports: functions keyed like `requests`. Returns `{ handlers }` or `{ error }`. */
export function readAnswers(exported) {
  if (!isObject(exported)) return { error: 'must export an object by default, keyed like "POST /api/events"' };
  const handlers = [];
  for (const [key, run] of Object.entries(exported)) {
    const parsed = parseRequestKey(key);
    if (parsed.error) return { error: parsed.error };
    if (typeof run !== 'function') return { error: `${JSON.stringify(key)} must be a function that returns { status, body }` };
    handlers.push({ ...parsed, run });
  }
  return { handlers };
}

const toReply = ({ status, body, headers, delay }) => {
  const text = typeof body === 'string';
  return {
    status: status ?? 200,
    headers: { 'content-type': text ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8', ...Object.fromEntries(Object.entries(headers || {}).map(([k, v]) => [k.toLowerCase(), v])) },
    body: body === undefined ? '' : text ? body : JSON.stringify(body),
    ...(delay ? { delay } : {}),
  };
};

/**
 * One world: a private copy of the stand-in data, and the requests it has seen.
 * `answer(request)` resolves to what the stand-ins say, or null when none of
 * them covers it. `request` is `{ method, url, body }`, with `url` absolute for
 * another host and a path for the app's own. A function from the answers file
 * comes first; it gets this world's own lists, so what it changes stays.
 */
export function createWorld(scenario, handlers = []) {
  const requests = Object.entries(scenario.requests).map(([key, value]) => ({ ...parseRequestKey(key), replies: Array.isArray(value) ? value : [value] }));
  const collections = Object.entries(scenario.data).map(([path, value]) => {
    const { origin, pathname } = parseRequestKey(`GET ${path}`);
    const { items, key = 'id', wrap, wrapOne } = Array.isArray(value) ? { items: value } : value;
    return { origin, pathname, items: clone(items), key, wrap, wrapOne };
  });
  const seen = [];
  const saw = ({ method, origin, pathname, search }) => {
    seen.push({ method, origin, pathname, search });
    if (seen.length > 1000) seen.splice(0, 500);
  };

  const data = Object.fromEntries(Object.keys(scenario.data).map((path, i) => [path, collections[i].items]));

  return {
    async answer({ method, url, body }) {
      const absolute = /^https?:/i.test(url);
      const u = new URL(url, 'http://app');
      const request = { method, origin: absolute ? u.origin.toLowerCase() : null, pathname: u.pathname, search: u.searchParams, body };
      const closest = (list) => {
        let best = null;
        for (const entry of list) {
          const m = fits(entry, request);
          if (m && (!best || m.score > best.score)) best = { score: m.score, params: m.params, entry };
        }
        return best;
      };
      let reply = null;
      const handler = closest(handlers);
      if (handler) {
        const said = await handler.entry.run({ method, path: u.pathname, params: handler.params, query: Object.fromEntries(u.searchParams), body, data });
        if (said !== undefined && said !== null) {
          const problem = repliesProblem('the answer', said);
          if (problem || Array.isArray(said)) throw new Error(`${handler.entry.method} ${handler.entry.pathname}: ${problem || 'return { body: [ … ] } for a list'}`);
          reply = toReply(said);
        }
      }
      const best = reply ? null : closest(requests);
      if (best) {
        // The last reply whose `after` has happened: an answer can change once something was done.
        const chosen = best.entry.replies.filter((r) => !r.after || seen.some((s) => fits(parseRequestKey(r.after), s))).pop();
        if (chosen) reply = toReply(chosen);
      }
      if (!reply) {
        let fit = null;
        for (const c of collections) {
          if ((c.origin || null) !== request.origin) continue;
          const list = matchPath(c.pathname, u.pathname);
          const item = list ? null : matchPath(`${c.pathname.replace(/\/+$/, '')}/:__id`, u.pathname);
          const m = list || item;
          if (m && (!fit || m.score > fit.score)) fit = { c, score: m.score, params: Object.fromEntries(Object.entries(m.params).filter(([k]) => k !== '__id')), id: item ? item.params.__id : null };
        }
        if (fit) reply = answerCollection(fit.c, fit.params, fit.id, request);
      }
      if (reply) saw(request);
      return reply;
    },
    /** A request the app answered itself still counts as having happened. */
    note({ method, url }) {
      const u = new URL(url, 'http://app');
      saw({ method, origin: /^https?:/i.test(url) ? u.origin.toLowerCase() : null, pathname: u.pathname, search: u.searchParams });
    },
  };
}

/** Whether the app may really reach `host` (`name` or `name:port`): the hosts in `allow`, `*.` for any subdomain. */
export function hostAllowed(host, allow) {
  const [name, port] = String(host).toLowerCase().split(':');
  return [...DEFAULT_ALLOW, ...allow].some((entry) => {
    const [want, wantPort] = entry.toLowerCase().split(':');
    if (wantPort && wantPort !== (port || '443')) return false;
    return want.startsWith('*.') ? name.endsWith(want.slice(1)) : name === want;
  });
}
