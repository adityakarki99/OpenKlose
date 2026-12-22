/**
 * Running the stage (server/stageCore.js says what it is): the repo's own dev
 * server in a child process, with server/stagePreload.cjs inside it, and a
 * proxy in front of it that the canvas frames. The proxy answers what has a
 * stand-in, hands the page the script that points its other requests here
 * (server/stagePage.js) and the bridge the canvas talks through, and passes the
 * rest to the app.
 *
 * Nothing starts by itself: `klose stage up`, or the button on the canvas, runs
 * the same code `npm run dev` would. One stage per repo, in a process of its
 * own that says where it is in `.klose/stage-running.json`.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, existsSync, openSync, readFileSync, unlinkSync } from 'node:fs';
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { createRequire } from 'node:module';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { HARNESS_CONFIG_FILE } from './harnessCore.js';
import { DEFAULT_ALLOW, STAGE_DIR, STAGE_FILE, createWorld, hostAllowed, readAnswers, scenarioOf, validateStage, worldOfHost } from './stageCore.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const MAX_BODY = 25 * 1024 * 1024;
const MAX_LOG_LINES = 200;

export class StageError extends Error {
  constructor(message) {
    super(message);
    this.name = 'StageError';
  }
}

// ── The config ──────────────────────────────────────────────────────────────

/**
 * The repo's stage.json, checked, or null when there is none. Throws a
 * StageError when it can't be used. The answers file is code, so only the
 * stage's own process (`withAnswers`) loads it: looking at a canvas runs nothing.
 */
export async function loadStage(root, { withAnswers = false } = {}) {
  let text;
  try {
    text = await readFile(path.join(root, STAGE_FILE), 'utf-8');
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    throw new StageError(`${STAGE_FILE} isn't valid JSON: ${err.message}`);
  }
  const { config, error } = validateStage(raw);
  if (error) throw new StageError(`${STAGE_FILE}: ${error}`);
  for (const [from, to] of Object.entries(config.modules)) {
    if (!existsSync(path.join(root, to))) throw new StageError(`${STAGE_FILE}: the stand-in for ${JSON.stringify(from)} is missing: ${to}`);
  }
  if (config.answers && withAnswers) {
    const file = path.join(root, config.answers);
    let exported;
    try {
      // A new address each time it changes, or Node would keep giving the first one.
      exported = (await import(`${pathToFileURL(file).href}?v=${(await stat(file)).mtimeMs}`)).default;
    } catch (err) {
      throw new StageError(err.code === 'ENOENT' ? `${STAGE_FILE}: ${config.answers} doesn't exist` : `${config.answers}: ${err.message}`);
    }
    const { handlers, error: problem } = readAnswers(exported);
    if (problem) throw new StageError(`${config.answers} ${problem}`);
    // Not part of the settings: what is written, copied or compared leaves it out.
    Object.defineProperty(config, 'handlers', { value: handlers, enumerable: false });
  }
  return config;
}

async function readPackage(root) {
  try {
    return JSON.parse(await readFile(path.join(root, 'package.json'), 'utf-8'));
  } catch {
    return null;
  }
}

const VITE_CONFIG = /^vite\.config\.(ts|js|mts|mjs|cts|cjs)$/;

/**
 * How this repo's dev server is started: `{ framework: 'vite' | 'next' | 'command' }`,
 * or null when Klose doesn't know and stage.json gives no `command`.
 */
export async function stageFramework(root, config) {
  if (config?.command) return { framework: 'command' };
  const pkg = await readPackage(root);
  const deps = { ...pkg?.dependencies, ...pkg?.devDependencies };
  if (deps.next) return { framework: 'next' };
  const names = await readdir(root).catch(() => []);
  if (deps.vite && names.some((n) => VITE_CONFIG.test(n))) return { framework: 'vite' };
  if (deps.vite && existsSync(path.join(root, 'index.html'))) return { framework: 'vite' };
  return null;
}

/** A port of the repo's own, so a card's address still holds tomorrow, and two repos don't meet. */
export const stagePort = (root) => 4300 + (Number.parseInt(createHash('sha1').update(path.resolve(root)).digest('hex').slice(0, 6), 16) % 600);

/** Write a first stage.json. Returns `{ config, created }`; an existing one is left as it is. */
export async function initStage(root) {
  const existing = await loadStage(root);
  if (existing) return { config: existing, created: false };
  await mkdir(path.join(root, STAGE_DIR), { recursive: true });
  const first = { port: stagePort(root), env: {}, modules: {}, allow: [], requests: {}, data: {}, localStorage: {}, states: {} };
  await writeFile(path.join(root, STAGE_FILE), `${JSON.stringify(first, null, 2)}\n`);
  return { config: await loadStage(root), created: true };
}

/** The address the app is usually at, from klose.config.json: cards made against it are drawn from the stage while it runs. */
async function usualDevServer(root) {
  try {
    const { devServer } = JSON.parse(await readFile(path.join(root, HARNESS_CONFIG_FILE), 'utf-8'));
    return typeof devServer === 'string' ? new URL(devServer).origin : null;
  } catch {
    return null;
  }
}

// ── Finding, starting and stopping one ──────────────────────────────────────

const infoFile = (root) => path.join(root, '.klose', 'stage-running.json');
export const stageLogFile = (root) => path.join(root, '.klose', 'stage.log');

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
};

async function ask(port, route, init) {
  const res = await fetch(`http://127.0.0.1:${port}/__klose/${route}`, { ...init, signal: AbortSignal.timeout(3000) });
  if (!res.ok) throw new StageError(`the stage answered ${res.status}`);
  return res.json();
}

/**
 * The repo's running stage (`{ phase: 'starting' | 'ready' | 'failed', url, port, … }`),
 * or `{ phase: 'stopped' }`. Asked of the process itself: the file it left can outlive it.
 */
export async function stageStatus(root) {
  let info;
  try {
    info = JSON.parse(await readFile(infoFile(root), 'utf-8'));
  } catch {
    return { phase: 'stopped' };
  }
  try {
    const status = await ask(info.port, 'status');
    if (status.root === path.resolve(root)) return status;
  } catch {
    // Not answering: gone, or it never came up.
  }
  return { phase: 'stopped' };
}

const portTaken = (port, host = '127.0.0.1') =>
  new Promise((resolve) => {
    const socket = net.connect({ port, host });
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => resolve(false));
  });

/** The address a server on this port answers at. Some listen for `localhost` only, which can mean ::1. */
const listeningAt = async (port) => ((await portTaken(port)) ? '127.0.0.1' : (await portTaken(port, '::1')) ? '::1' : null);

const freePort = () =>
  new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Start the stage in the background. Resolves once it is ready or has failed
 * (`wait: false`: once it answers at all). Safe to call when it is running.
 */
export async function startStage(root, { cli, wait: untilReady = true, timeoutMs = 90_000 } = {}) {
  const running = await stageStatus(root);
  if (running.phase === 'starting' || running.phase === 'ready') return untilReady ? settle(root, timeoutMs) : running;
  if (running.phase === 'failed') await stopStage(root);
  const { config } = await initStage(root);
  if (!(await stageFramework(root, config))) {
    throw new StageError(`Klose can start Vite and Next.js apps by itself. For anything else, put the line that starts the dev server in ${STAGE_FILE}: "command": "npm run dev -- --port {port}"`);
  }
  if (await portTaken(config.port)) throw new StageError(`Something else is using port ${config.port}. Change "port" in ${STAGE_FILE}.`);
  await mkdir(path.join(root, '.klose'), { recursive: true });
  const log = openSync(stageLogFile(root), 'w');
  const child = spawn(process.execPath, [cli || path.join(here, '..', 'bin', 'klose.js'), 'stage', 'run'], { cwd: root, detached: true, stdio: ['ignore', log, log], windowsHide: true });
  closeSync(log);
  let exited = false;
  child.once('exit', () => (exited = true));
  child.once('error', () => (exited = true));
  child.unref();
  for (let i = 0; i < 100; i++) {
    const status = await stageStatus(root);
    if (status.phase !== 'stopped') return untilReady ? settle(root, timeoutMs) : status;
    if (exited) break;
    await wait(100);
  }
  const said = await readFile(stageLogFile(root), 'utf-8').catch(() => '');
  throw new StageError(`The stage didn't start.${said.trim() ? `\n${said.trim().split('\n').slice(-12).join('\n')}` : ''}`);
}

async function settle(root, timeoutMs) {
  const until = Date.now() + timeoutMs;
  let status = await stageStatus(root);
  while (status.phase === 'starting' && Date.now() < until) {
    await wait(200);
    status = await stageStatus(root);
  }
  return status;
}

/** Stop it and the dev server it started. Returns whether one was running. */
export async function stopStage(root) {
  const status = await stageStatus(root);
  if (status.phase === 'stopped') return false;
  await ask(status.port, 'stop', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).catch(() => {});
  for (let i = 0; i < 100 && alive(status.pid); i++) await wait(100);
  if (alive(status.pid)) process.kill(status.pid, 'SIGKILL');
  return true;
}

/** What the canvas shows of a repo's stage: how it is, and whether there is an app here it could run. */
export async function stageInfo(root) {
  const status = await stageStatus(root);
  if (status.phase !== 'stopped') return { ...status, available: true };
  try {
    const config = await loadStage(root);
    const found = await stageFramework(root, config);
    return { phase: 'stopped', available: Boolean(found), framework: found?.framework ?? null, states: Object.keys(config?.states || {}), ...(config ? { url: `http://localhost:${config.port}`, port: config.port } : {}), devServer: await usualDevServer(root) };
  } catch (err) {
    if (!(err instanceof StageError)) throw err;
    return { phase: 'stopped', available: true, states: [], problem: err.message };
  }
}

/** Put every world back to how stage.json has it, or only `world`. */
export async function resetStage(root, { world } = {}) {
  const status = await stageStatus(root);
  if (status.phase === 'stopped') throw new StageError('The stage isn\'t running.');
  return ask(status.port, 'reset', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(world ? { world } : {}) });
}

/** What the app asked for, and who answered. */
export async function stageRequests(root) {
  const status = await stageStatus(root);
  if (status.phase === 'stopped') throw new StageError('The stage isn\'t running.');
  return ask(status.port, 'requests');
}

// ── The process itself ──────────────────────────────────────────────────────

/** The dev server's command line, environment and shell-ness. */
async function devCommand(root, config, framework, appPort) {
  const settings = {
    root: path.resolve(root),
    port: config.port,
    appPort,
    allow: [...new Set(['fonts.googleapis.com', 'fonts.gstatic.com', ...config.allow])],
    modules: config.modules,
    ...(framework === 'next' ? { next: true, distDir: path.posix.join('.next', 'klose-stage') } : {}),
  };
  const preload = path.join(here, 'stagePreload.cjs').replace(/\\/g, '/');
  const env = {
    ...process.env,
    NEXT_TELEMETRY_DISABLED: '1',
    ASTRO_TELEMETRY_DISABLED: '1',
    BROWSER: 'none',
    ...config.env,
    PORT: String(appPort),
    KLOSE_STAGE: JSON.stringify(settings),
    NODE_OPTIONS: `${process.env.NODE_OPTIONS ? `${process.env.NODE_OPTIONS} ` : ''}--require "${preload.replace(/"/g, '\\"')}"`,
  };
  if (framework === 'command') return { command: config.command.replaceAll('{port}', String(appPort)), args: [], shell: true, env };
  if (framework === 'vite') return { command: process.execPath, args: [path.join(here, 'stageVite.mjs')], env };
  const require = createRequire(path.join(root, 'package.json'));
  let version;
  try {
    version = JSON.parse(readFileSync(require.resolve('next/package.json'), 'utf-8')).version;
  } catch {
    throw new StageError('next isn\'t installed here. Install the app\'s packages first.');
  }
  // Stand-in modules go in through webpack, whichever way the app is resolved; Next.js 16 needs to be told to use it.
  const webpack = Object.keys(config.modules).length && Number.parseInt(version, 10) >= 16 ? ['--webpack'] : [];
  return { command: process.execPath, args: [require.resolve('next/dist/bin/next'), 'dev', ...webpack, '-H', '127.0.0.1', '-p', String(appPort)], env };
}

const HOP = new Set(['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade']);
/** What a page may say about being framed or about where it may connect: the stage says that itself. */
const DROP = new Set([...HOP, 'content-security-policy', 'content-security-policy-report-only', 'x-frame-options', 'strict-transport-security', 'cross-origin-embedder-policy', 'cross-origin-opener-policy', 'cross-origin-resource-policy', 'content-length', 'set-cookie']);

const LOCAL_PAGES = ['http', 'https'].flatMap((s) => [`${s}://localhost:*`, `${s}://*.localhost:*`, `${s}://127.0.0.1:*`]).join(' ');

/** What the app's pages may load, talk to and be framed by: themselves, the hosts in `allow`, and a canvas on this machine. */
function policyFor(host, allow) {
  const from = ["'self'", 'blob:', 'data:', `ws://${host}`, `http://${host}`, ...[...DEFAULT_ALLOW, ...allow].flatMap((h) => [`https://${h}`, `wss://${h}`])].join(' ');
  return `default-src ${from} 'unsafe-inline' 'unsafe-eval'; connect-src ${from}; form-action 'self'; frame-ancestors 'self' ${LOCAL_PAGES} vscode-webview:`;
}

/**
 * Whether a request comes from another site's page. The stage is logged in and
 * its app may write to a real local database, so only its own pages may use it.
 * Opening a page of the app (`mayOpen`) is what the canvas does, and anyone may.
 */
function fromAnotherSite(req, mayOpen = false) {
  const site = req.headers['sec-fetch-site'];
  if (site) return site !== 'same-origin' && site !== 'none' && !(mayOpen && req.method === 'GET' && req.headers['sec-fetch-mode'] === 'navigate');
  const { origin } = req.headers;
  return Boolean(origin) && origin !== `http://${req.headers.host}`;
}

/** Really asks an allowed host, and follows it only to others that are. `{ answer }`, or `{ refused }`: where it would have gone. */
async function askOutside(to, { method, headers, body }, allow) {
  for (let hop = 0; hop <= 5; hop++) {
    if (!/^https?:$/.test(to.protocol) || !hostAllowed(to.host, allow)) return { refused: to };
    const answer = await fetch(to, { method, headers, body, redirect: 'manual' });
    const next = [301, 302, 303, 307, 308].includes(answer.status) && answer.headers.get('location');
    if (!next) return { answer };
    await answer.body?.cancel();
    const from = to;
    to = new URL(next, from);
    if (to.origin !== from.origin) headers = Object.fromEntries(Object.entries(headers).filter(([k]) => k !== 'authorization'));
    if ((answer.status === 303 && method !== 'HEAD') || (answer.status < 303 && method === 'POST')) {
      method = 'GET';
      body = undefined;
      headers = Object.fromEntries(Object.entries(headers).filter(([k]) => !k.startsWith('content-')));
    }
  }
  throw new Error('it kept sending the request on');
}

const cookiePairs = (header) => new Map(String(header || '').split(/;\s*/).filter(Boolean).map((c) => [c.split('=')[0], c]));

async function readAll(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw Object.assign(new Error('Request body is too large for the stage'), { status: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function parseBody(buffer, type) {
  if (!buffer.length) return undefined;
  const text = buffer.toString('utf-8');
  try {
    if (/json/i.test(type || '')) return JSON.parse(text);
    if (/x-www-form-urlencoded/i.test(type || '')) return Object.fromEntries(new URLSearchParams(text));
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** Puts `tag` right after `<head …>` as the page streams through, or in front of everything when there is none. */
export function injectInto(tag) {
  let held = '';
  let done = false;
  const insert = (text, last) => {
    const head = /<head(?:\s[^>]*)?>/i.exec(text);
    if (head) return text.slice(0, head.index + head[0].length) + tag + text.slice(head.index + head[0].length);
    if (!last && text.length < 64 * 1024) return null;
    const doctype = /^\s*<!doctype[^>]*>/i.exec(text);
    return doctype ? doctype[0] + tag + text.slice(doctype[0].length) : tag + text;
  };
  return {
    // latin1 keeps every byte as it is, wherever a chunk happens to cut a character.
    push(chunk) {
      if (done) return chunk;
      held += chunk.toString('latin1');
      const out = insert(held, false);
      if (out === null) return null;
      done = true;
      held = '';
      return Buffer.from(out, 'latin1');
    },
    end() {
      return done || !held ? null : Buffer.from(insert(held, true), 'latin1');
    },
  };
}

const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const waitingPage = (phase, lines) => `<!doctype html><meta charset="utf-8">${phase === 'starting' ? '<meta http-equiv="refresh" content="1">' : ''}<title>Klose stage</title><body style="margin:0;padding:20px;font:15px/1.5 system-ui,sans-serif;color:#14202b;background:#fff"><p style="margin:0;font-weight:600">${phase === 'starting' ? 'Your app is starting…' : 'Your app didn’t start.'}</p>${phase === 'failed' ? `<pre style="white-space:pre-wrap;font:12px/1.5 ui-monospace,monospace">${escapeHtml(lines.slice(-15).join('\n'))}</pre>` : ''}`;

/** Where the app's server sends people on to another site: a sign-in, a checkout. It has a heading, so a recording has a screen for it. */
const heldPage = (to) => {
  let where = to;
  try {
    where = new URL(to).host || to;
  } catch {
    // Shown as it is.
  }
  return `<!doctype html><html><head><meta charset="utf-8"><script src="/__klose/stage.js"></script><title>Klose stage</title></head><body style="margin:0;padding:32px;font:15px/1.5 system-ui,sans-serif;color:#14202b;background:#fff"><h1 style="margin:0 0 8px;font-size:20px;line-height:1.3">On to ${escapeHtml(where)}</h1><p style="margin:0;max-width:60ch">The app sends people to another site here. On the stage it stops: nothing outside the app is opened.</p></body></html>`;
};

/**
 * The proxy and what it knows. `appPort` is the dev server's; `state` is shared
 * with the runner (`{ phase, lines, refused }`). Exported for tests, which put
 * a plain server behind it.
 */
export function createStageServer({ root, config, appPort, appOrigins = [], devServer = null, framework = 'vite', bridgeFile, state, onStop = () => {}, reload = null }) {
  let stage = config;
  let handlers = config.handlers || [];
  let worlds = new Map();
  let epoch = `${Date.now()}`;
  let made = 0;
  let log = new Map();

  const worldFor = (at) => {
    const key = `${at.world}|${at.state}`;
    if (!worlds.has(key)) {
      const scenario = scenarioOf(stage, at.state);
      // The login is there from the first request on: a page drawn on the server is asked for before any script has run.
      const cookies = new Map(Object.entries(scenario.cookies).map(([k, v]) => [k, encodeURIComponent(typeof v === 'string' ? v : JSON.stringify(v))]));
      worlds.set(key, { ...createWorld(scenario, handlers), cookies, httpOnly: new Set(), epoch: `${epoch}-${++made}` });
    }
    if (worlds.size > 200) worlds.delete(worlds.keys().next().value);
    return worlds.get(key);
  };
  const record = ({ method, url, by, from, status, at }) => {
    // The framework looking for a newer version of itself: refused like the rest, and no stand-in to write.
    if (from === 'server' && /^https:\/\/(registry\.npmjs\.org|telemetry\.nextjs\.org)\//.test(url)) return;
    const key = `${by} ${from} ${method} ${url}`;
    const entry = log.get(key) || { method, url, by, from, count: 0, states: [] };
    entry.count++;
    entry.status = status;
    entry.at = Date.now();
    if (at?.state && !entry.states.includes(at.state)) entry.states.push(at.state);
    log.delete(key);
    log.set(key, entry);
    if (log.size > 500) log.delete(log.keys().next().value);
  };
  /** Everything back to how stage.json has it, or only the world of one card. */
  const reset = (world) => {
    if (world) {
      for (const key of [...worlds.keys()]) if (key.split('|')[0] === world) worlds.delete(key);
      return;
    }
    worlds = new Map();
    epoch = `${Date.now()}`;
  };

  const send = (res, status, body, headers = {}) => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers });
    res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
  };

  const sendReply = async (res, reply) => {
    if (reply.delay) await wait(reply.delay);
    const bodyless = reply.status === 204 || reply.status === 304;
    res.writeHead(reply.status, { 'cache-control': 'no-store', ...reply.headers, 'x-klose-stand-in': '1' });
    res.end(bodyless ? undefined : reply.body);
  };

  /** A request for another machine: a stand-in, the real one where stage.json allows it, or a refusal that says so. */
  async function outside(req, res, url, at, from) {
    const target = url.searchParams.get('u');
    let to;
    try {
      to = new URL(target);
      if (to.protocol !== 'http:' && to.protocol !== 'https:') throw new Error('scheme');
    } catch {
      return send(res, 400, { error: 'Klose stage: not an address' });
    }
    const buffer = await readAll(req);
    const world = worldFor(at);
    const shown = `${to.origin}${to.pathname}${to.search}`;
    const reply = await world.answer({ method: req.method, url: to.href, body: parseBody(buffer, req.headers['content-type']) });
    if (reply) {
      record({ method: req.method, url: shown, by: 'stand-in', from, status: reply.status, at });
      return sendReply(res, reply);
    }
    // It was asked for, whoever answers: an answer with `after` counts from here.
    world.note({ method: req.method, url: to.href });
    const refuse = (where) => {
      record({ method: req.method, url: where, by: 'refused', from, status: 501, at });
      return send(res, 501, { error: `Klose stage: no stand-in for ${req.method} ${where}` });
    };
    if (!hostAllowed(to.host, stage.allow)) return refuse(shown);
    const headers = Object.fromEntries(Object.entries(req.headers).filter(([k]) => !HOP.has(k) && !['host', 'cookie', 'origin', 'referer', 'content-length', 'accept-encoding'].includes(k) && !k.startsWith('sec-') && !k.startsWith('x-klose')));
    try {
      const { answer, refused } = await askOutside(to, { method: req.method, headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : buffer }, stage.allow);
      if (refused) return refuse(refused.href);
      record({ method: req.method, url: shown, by: 'allowed', from, status: answer.status, at });
      send(res, answer.status, Buffer.from(await answer.arrayBuffer()), { 'content-type': answer.headers.get('content-type') || 'application/octet-stream' });
    } catch (err) {
      record({ method: req.method, url: shown, by: 'allowed', from, status: 502, at });
      send(res, 502, { error: `Klose stage: ${to.host} didn't answer (${err.cause?.code || err.message})` });
    }
  }

  const status = () => ({
    ok: true,
    root: path.resolve(root),
    pid: process.pid,
    port: stage.port,
    url: `http://localhost:${stage.port}`,
    devServer,
    framework: state.framework || framework,
    phase: state.phase,
    states: Object.keys(stage.states),
    epoch,
    refused: [...log.values()].filter((e) => e.by === 'refused' || e.by === 'unanswered').length + state.refused.size,
    ...(state.problem ? { problem: state.problem } : {}),
    ...(state.phase === 'failed' ? { log: state.lines.slice(-20) } : {}),
  });

  async function own(req, res, url, at) {
    const name = url.pathname.slice('/__klose/'.length);
    if (name === 'net') {
      const [world = '', state_ = ''] = (url.searchParams.get('w') || '').split('|');
      const server = url.searchParams.get('from') === 'server';
      return outside(req, res, url, server ? { world, state: state_ } : at, server ? 'server' : 'page');
    }
    if (req.method === 'GET' && name === 'status') return send(res, 200, status());
    if (req.method === 'GET' && name === 'requests') {
      const refused = [...state.refused].map((where) => ({ method: 'CONNECT', url: where, by: 'refused', from: 'server', count: 1, states: [] }));
      return send(res, 200, { requests: [...refused, ...[...log.values()].reverse()] });
    }
    if (req.method === 'GET' && name === 'stage.js') {
      const s = scenarioOf(stage, at.state);
      const { epoch: age, cookies, httpOnly } = worldFor(at);
      // As they are by now: the app's server may have set some with the page that is asking.
      const world = { epoch: age, appOrigins: [...appOrigins, ...(devServer ? [devServer] : [])], cookies: Object.fromEntries([...cookies].filter(([k]) => !httpOnly.has(k))), localStorage: s.localStorage, sessionStorage: s.sessionStorage };
      const code = await readFile(path.join(here, 'stagePage.js'), 'utf-8');
      return send(res, 200, `window.__KLOSE_STAGE__ = ${JSON.stringify(world).replace(/</g, '\\u003c')};\n${code}`, { 'content-type': 'text/javascript; charset=utf-8', 'cross-origin-resource-policy': 'same-origin' });
    }
    if (req.method === 'GET' && name === 'bridge.js') {
      const code = bridgeFile && (await readFile(bridgeFile, 'utf-8').catch(() => null));
      return send(res, 200, code ?? '// The canvas is not built here.', { 'content-type': 'text/javascript; charset=utf-8' });
    }
    if (req.method === 'POST') {
      // The app's own pages are this origin; another site's are not, and can't send JSON without asking.
      if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) return send(res, 415, { error: 'JSON only' });
      const body = parseBody(await readAll(req), 'application/json');
      if (name === 'refused') {
        const method = String(body?.method || 'CONNECT').slice(0, 20);
        // A link out of the app was not followed; there is no answer to write for it.
        record({ method, url: String(body?.url || '').slice(0, 500), by: method === 'LINK' ? 'held' : 'refused', from: 'page', status: 0, at });
        return send(res, 200, { ok: true });
      }
      // Only from this machine's own programs and the canvas's server: a page in the app has no business here.
      if (req.headers['sec-fetch-site']) return send(res, 403, { error: 'Not from a page' });
      if (name === 'reset') {
        reset(typeof body?.world === 'string' ? body.world : '');
        return send(res, 200, status());
      }
      if (name === 'stop') {
        send(res, 200, { ok: true });
        return onStop();
      }
    }
    return send(res, 404, { error: 'Not found' });
  }

  /** Where the app sends the browser: a path of its own (`own`), or an address outside it (`out`). */
  function whereTo(location, req) {
    let u;
    try {
      u = new URL(location, `http://${req.headers.host}${req.url}`);
    } catch {
      return { own: location };
    }
    const names = ['127.0.0.1', 'localhost', '[::1]'];
    const own = [req.headers.host, ...[appPort, stage.port].flatMap((p) => names.map((n) => `${n}:${p}`))].map((h) => `http://${h}`);
    return [...own, ...appOrigins, devServer].includes(u.origin) ? { own: `${u.pathname}${u.search}${u.hash}` } : { out: u.href };
  }

  function forward(req, res, at, buffer) {
    const world = worldFor(at);
    const shown = new URL(req.url, 'http://app');
    const headers = { ...req.headers, 'accept-encoding': 'identity', 'x-klose-world': `${at.world}|${at.state}` };
    for (const h of HOP) delete headers[h];
    if (buffer.length || req.headers['content-length']) headers['content-length'] = String(buffer.length);
    // stagePage.js leaves a mark once a browser's own cookies are this world's: from then on they count
    // alone, so one the page takes away is gone. Before that, or after a reset, the world's do.
    const sent = cookiePairs(req.headers.cookie);
    const mark = sent.get('__klose');
    sent.delete('__klose');
    const cookies = mark === `__klose=${world.epoch}` ? sent : new Map([...[...world.cookies].map(([k, v]) => [k, `${k}=${v}`]), ...(mark ? [] : sent)]);
    if (cookies.size) headers.cookie = [...cookies.values()].join('; ');
    else delete headers.cookie;
    // What the app asks of itself from a page: worth showing. Its own files are not.
    const isCall = req.headers['sec-fetch-dest'] === 'empty' || !['GET', 'HEAD'].includes(req.method);
    const isAsset = /^\/(_next\/|@|node_modules\/|__nextjs|src\/)/.test(shown.pathname) || /\.(js|mjs|ts|tsx|jsx|css|map|json|svg|png|woff2?)$/.test(shown.pathname);

    const isOpening = req.headers['sec-fetch-mode'] ? req.headers['sec-fetch-mode'] === 'navigate' : /text\/html/.test(req.headers.accept || '');

    const up = http.request({ host: state.appHost || '127.0.0.1', port: appPort, method: req.method, path: req.url, headers }, (answer) => {
      const out = {};
      for (const [k, v] of Object.entries(answer.headers)) if (!DROP.has(k)) out[k] = v;
      const onward = out.location && whereTo(out.location, req);
      if (onward) out.location = onward.own ?? `/__klose/net?u=${encodeURIComponent(onward.out)}`;
      const set = [answer.headers['set-cookie'] || []].flat();
      for (const c of set) {
        const [pair] = c.split(';');
        const eq = pair.indexOf('=');
        const name = pair.slice(0, eq).trim();
        if (/;\s*max-age=(0|-\d+)\b/i.test(c) || /;\s*expires=[^;]*\b(19\d\d|200\d)\b/i.test(c)) world.cookies.delete(name);
        else {
          world.cookies.set(name, pair.slice(eq + 1));
          world.httpOnly[/;\s*httponly\b/i.test(c) ? 'add' : 'delete'](name);
        }
      }
      // What an earlier world left in the browser goes. Only an answer can take away a cookie the page can't see.
      const old = isOpening && mark !== `__klose=${world.epoch}` ? [...sent.keys()].map((k) => `${k}=; Path=/; Max-Age=0`) : [];
      const cookiesOut = [...old, ...set].map((c) => `${c.replace(/;\s*(samesite|domain)=[^;]*/gi, '').replace(/;\s*(secure|partitioned)\b/gi, '')}; SameSite=None; Secure; Partitioned`);
      if (cookiesOut.length) out['set-cookie'] = cookiesOut;
      // On everything, not only pages: a worker's script has a policy of its own.
      out['content-security-policy'] = policyFor(req.headers.host, stage.allow);
      if (onward?.out && isOpening && answer.statusCode >= 300 && answer.statusCode < 400) {
        answer.resume();
        record({ method: 'LINK', url: onward.out, by: 'held', from: 'page', status: 0, at });
        delete out.location;
        return send(res, 200, heldPage(onward.out), { ...out, 'content-type': 'text/html; charset=utf-8' });
      }
      const isPage = /^text\/html\b/i.test(answer.headers['content-type'] || '') && req.method !== 'HEAD';
      if (isCall && !isAsset && !(isPage && req.method === 'GET')) {
        record({ method: req.method, url: `${shown.pathname}${shown.search}`, by: answer.headers['x-klose-unanswered'] ? 'unanswered' : 'app', from: 'page', status: answer.statusCode, at });
        world.note({ method: req.method, url: req.url });
      }
      if (!isPage) {
        if (answer.headers['content-length']) out['content-length'] = answer.headers['content-length'];
        res.writeHead(answer.statusCode, out);
        answer.pipe(res);
        return;
      }
      out['cache-control'] = 'no-store';
      delete out.etag;
      res.writeHead(answer.statusCode, out);
      const page = injectInto('<script src="/__klose/stage.js"></script>');
      answer.on('data', (chunk) => {
        const ready = page.push(chunk);
        if (ready) res.write(ready);
      });
      answer.on('end', () => {
        const rest = page.end();
        res.end(rest || undefined);
      });
      answer.on('error', () => res.destroy());
    });
    up.on('error', (err) => {
      if (res.headersSent) return res.destroy();
      send(res, 502, waitingPage('starting', [String(err.message)]), { 'content-type': 'text/html; charset=utf-8' });
    });
    res.on('close', () => up.destroy());
    up.end(buffer);
  }

  const server = http.createServer(async (req, res) => {
    try {
      const at = worldOfHost(req.headers.host);
      if (!at) return send(res, 403, { error: 'The Klose stage only answers requests addressed to localhost' });
      const url = new URL(req.url, 'http://app');
      const inside = url.pathname.startsWith('/__klose/');
      if (fromAnotherSite(req, !inside)) return send(res, 403, { error: 'The Klose stage only answers its own pages' });
      if (inside) return await own(req, res, url, at);
      await server.refresh();
      const buffer = await readAll(req);
      const reply = await worldFor(at).answer({ method: req.method, url: req.url, body: parseBody(buffer, req.headers['content-type']) });
      if (reply) {
        record({ method: req.method, url: `${url.pathname}${url.search}`, by: 'stand-in', from: 'page', status: reply.status, at });
        return await sendReply(res, reply);
      }
      if (state.phase !== 'ready') return send(res, 503, waitingPage(state.phase, state.lines), { 'content-type': 'text/html; charset=utf-8' });
      forward(req, res, at, buffer);
    } catch (err) {
      if (!res.headersSent) send(res, err.status || 500, { error: err.message });
      else res.destroy();
    }
  });

  /** Takes in a changed stage.json: every world starts over with it. */
  server.refresh = async () => {
    const next = await reload?.();
    if (!next || next === stage) return;
    stage = { ...next, port: stage.port };
    handlers = next.handlers || [];
    reset();
  };

  // Hot reload's socket, and any of the app's own.
  server.on('upgrade', (req, socket, head) => {
    if (!worldOfHost(req.headers.host) || state.phase !== 'ready' || fromAnotherSite(req)) return socket.destroy();
    const up = net.connect({ host: state.appHost || '127.0.0.1', port: appPort }, () => {
      const lines = [`${req.method} ${req.url} HTTP/1.1`];
      for (let i = 0; i < req.rawHeaders.length; i += 2) lines.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
      up.write(`${lines.join('\r\n')}\r\n\r\n`);
      if (head.length) up.write(head);
      up.pipe(socket).pipe(up);
    });
    up.on('error', () => socket.destroy());
    socket.on('error', () => up.destroy());
  });
  return server;
}

const NO_FRAMEWORK = `Klose can't tell how this app is started. Put it in ${STAGE_FILE}: "command": "npm run dev -- --port {port}"`;

/** Ends a process and everything it started. */
function endTree(child, signal) {
  if (!child?.pid) return;
  try {
    if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' });
    else process.kill(-child.pid, signal);
  } catch {
    // Already gone.
  }
}

/**
 * Run the stage in this process until it is stopped (`klose stage run`, which
 * `startStage` spawns). stage.json is read again when it changes: stand-in
 * answers at once, and what the dev server was started with (`env`, `modules`,
 * `command`, `allow`) by restarting it.
 */
export async function runStage(root, { bridgeFile, out = process.stdout } = {}) {
  const config = await loadStage(root, { withAnswers: true });
  if (!config) throw new StageError(`No ${STAGE_FILE} here. Run "klose stage up".`);
  const found = await stageFramework(root, config);
  if (!found) throw new StageError(NO_FRAMEWORK);
  const appPort = await freePort();
  const state = { phase: 'starting', lines: [], refused: new Set(), problem: null, framework: found.framework, appHost: null };
  let child = null;
  const running = new Set();
  let stopping = false;
  let current = config;
  const startedWith = (c) => JSON.stringify([c.env, c.modules, c.allow, c.command]);

  const say = (text) => {
    for (const line of String(text).split(/\r?\n/)) {
      if (!line.trim()) continue;
      const refused = /^\[klose-stage\] refused (\S+)/.exec(line);
      if (refused) state.refused.add(refused[1]);
      state.lines.push(line);
      if (state.lines.length > MAX_LOG_LINES) state.lines.shift();
      out.write(`${line}\n`);
    }
  };

  async function launch(stillWanted) {
    let plan;
    try {
      const now = await stageFramework(root, current);
      if (!now) throw new StageError(NO_FRAMEWORK);
      state.framework = now.framework;
      // The stage stays at the port it was started on, whatever the file says by now.
      plan = await devCommand(root, { ...current, port: config.port }, now.framework, appPort);
    } catch (err) {
      say(err.message);
      state.phase = 'failed';
      return;
    }
    const mine = spawn(plan.command, plan.args, { cwd: root, env: plan.env, shell: !!plan.shell, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32', windowsHide: true });
    child = mine;
    running.add(mine);
    mine.stdout.on('data', say);
    mine.stderr.on('data', say);
    mine.once('error', (err) => say(err.message));
    mine.once('exit', (code) => {
      running.delete(mine);
      if (child !== mine || stopping) return;
      say(`The dev server stopped (${code ?? 'killed'}).`);
      state.phase = 'failed';
    });
    while (state.phase === 'starting' && stillWanted()) {
      const host = await listeningAt(appPort);
      if (host) {
        state.appHost = host;
        if (state.phase === 'starting' && stillWanted()) state.phase = 'ready';
        break;
      }
      await wait(100);
    }
  }

  async function endDevServer() {
    const old = child;
    child = null;
    if (!old || old.exitCode !== null || old.signalCode !== null) return;
    const gone = new Promise((resolve) => old.once('exit', resolve));
    endTree(old, 'SIGTERM');
    await Promise.race([gone, wait(4000)]);
    endTree(old, 'SIGKILL');
    for (let i = 0; i < 30 && (await listeningAt(appPort)); i++) await wait(100);
  }

  // One start at a time, and only the last one asked for: two at once would leave a dev server nobody stops.
  let wanted = 0;
  let turn = Promise.resolve();
  function start() {
    const mine = ++wanted;
    const stillWanted = () => mine === wanted && !stopping;
    state.phase = 'starting';
    turn = turn.then(async () => {
      if (!stillWanted()) return;
      await endDevServer();
      if (stillWanted()) await launch(stillWanted);
    }).catch((err) => {
      say(err.message);
      state.phase = 'failed';
    });
    return turn;
  }

  // Read again when the file has changed since; a mistake in it keeps the last good one and says so.
  const stamp = async () => {
    const files = [STAGE_FILE, ...(current.answers ? [current.answers] : [])];
    return (await Promise.all(files.map((f) => stat(path.join(root, f)).then((s) => s.mtimeMs, () => 0)))).join(' ');
  };
  let seen = await stamp();
  let checking = null;
  const reload = () =>
    (checking ||= (async () => {
      try {
        const now = await stamp();
        if (now === seen) return null;
        seen = now;
        const next = await loadStage(root, { withAnswers: true });
        if (!next) return null;
        state.problem = next.port === config.port ? null : `The stage is still at port ${config.port}. To move it to ${next.port}, run "klose stage down", then "klose stage up".`;
        const restart = startedWith(next) !== startedWith(current);
        current = next;
        seen = await stamp();
        if (restart) void start();
        return next;
      } catch (err) {
        state.problem = err.message;
        return null;
      } finally {
        checking = null;
      }
    })());

  const stop = async () => {
    if (stopping) return;
    stopping = true;
    await turn;
    await endDevServer();
    cleanUp();
    process.exit(0);
  };
  const cleanUp = () => {
    try {
      if (JSON.parse(readFileSync(infoFile(root), 'utf-8')).pid === process.pid) unlinkSync(infoFile(root));
    } catch {
      // Never written, or another stage's by now.
    }
  };

  const server = createStageServer({ root, config, appPort, devServer: await usualDevServer(root), framework: found.framework, bridgeFile, state, onStop: () => void stop(), reload });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(config.port, '127.0.0.1', resolve);
  });
  // Some programs try ::1 first for a `localhost` name. A machine without IPv6 does without.
  const twin = http.createServer((req, res) => server.emit('request', req, res));
  twin.on('upgrade', (...args) => server.emit('upgrade', ...args));
  twin.on('error', () => {});
  twin.listen(config.port, '::1');
  await mkdir(path.dirname(infoFile(root)), { recursive: true });
  await writeFile(infoFile(root), `${JSON.stringify({ pid: process.pid, port: config.port })}\n`);
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(signal, () => void stop());
  process.on('exit', () => {
    cleanUp();
    for (const p of running) endTree(p, 'SIGKILL');
  });
  // A request notices a changed stage.json; so does this, for a page that isn't asking for anything.
  setInterval(() => void server.refresh(), 1000).unref();
  await start();
}
