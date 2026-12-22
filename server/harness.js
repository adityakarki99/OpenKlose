// The component harness, filesystem half: reading klose.config.json, and
// writing the generated files (`klose harness init` / `sync`). The schema and
// the address the canvas frames live in server/harnessCore.js.
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rmdir, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  GENERATED_HEADER,
  HARNESS_CONFIG_FILE,
  DEFAULT_EXPO_DEV_SERVER,
  DEFAULT_HARNESS_PATH,
  DEFAULT_NEXT_HARNESS_PATH,
  DEFAULT_SKETCH_DIR,
  DEFAULT_VITE_DEV_SERVER,
  REGISTRY_FILE,
  harnessKey,
  pageSlug,
  registryKey,
  sketchFile,
  validateHarnessConfig,
} from './harnessCore.js';
import { nextDevServer, nextHarnessDir, nextOwnLayout, nextPageExtension, nextRouter, planModule } from './nextApp.js';
import { mapRelativeImports } from './sketchImports.js';
import { harnessSetting, sketchSetting } from './settings.js';
import { acceptSketches, isTrusted, readTrust } from './sketchTrust.js';
import { withVariants } from './variants.js';

export const HARNESS_COMPONENT_FILE = 'klose.harness.tsx';

export class HarnessError extends Error {}

/** The repo's harness config, or null when there is none. Throws HarnessError when it is invalid. */
export async function loadHarnessConfig(root) {
  let text;
  try {
    text = await readFile(path.join(root, HARNESS_CONFIG_FILE), 'utf-8');
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    throw new HarnessError(`${HARNESS_CONFIG_FILE} is not valid JSON: ${err.message}`);
  }
  const { config, error } = validateHarnessConfig(raw);
  if (error) throw new HarnessError(`${HARNESS_CONFIG_FILE}: ${error}`);
  return config;
}

// ── Generated files ─────────────────────────────────────────────────────────

const hashOf = (body) => createHash('sha1').update(body).digest('hex').slice(0, 12);

/** A generated file: header, a hash of the body (so a user edit is noticed), then the body. */
function generated(body) {
  return `${GENERATED_HEADER}\n// klose-hash: ${hashOf(body)}\n${body}`;
}

/** True when `text` is a generated file nobody has edited since. */
function isUntouched(text) {
  const m = /^(.*)\n\/\/ klose-hash: ([0-9a-f]+)\n([\s\S]*)$/.exec(text);
  return !!m && m[1] === GENERATED_HEADER && m[2] === hashOf(m[3]);
}

/**
 * Write a generated file unless the user has changed it. Returns
 * 'created' | 'updated' | 'unchanged' | 'skipped' (user-edited, no force).
 */
async function writeGenerated(root, rel, body, { force = false } = {}) {
  const file = path.join(root, rel);
  const next = generated(body);
  let current = null;
  try {
    current = await readFile(file, 'utf-8');
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  if (current === next) return 'unchanged';
  if (current !== null && !force && !isUntouched(current)) return 'skipped';
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, next);
  return current === null ? 'created' : 'updated';
}

/** `writeGenerated` for an HTML page: the hash rides in a comment on the last line. */
async function writeHtml(root, rel, body, { force = false } = {}) {
  const file = path.join(root, rel);
  const next = `${body}<!-- klose-hash: ${hashOf(body)} -->\n`;
  let current = null;
  try {
    current = await readFile(file, 'utf-8');
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  if (current === next) return 'unchanged';
  const m = current === null ? null : /^([\s\S]*)<!-- klose-hash: ([0-9a-f]+) -->\n$/.exec(current);
  if (current !== null && !force && !(m && m[2] === hashOf(m[1]))) return 'skipped';
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, next);
  return current === null ? 'created' : 'updated';
}

const posix = (p) => p.split(path.sep).join('/');

/** `./a/b` from `fromDir` (repo-relative) to `file` (repo-relative), without the extension. */
function relativeModule(fromDir, file, { keepExt = true } = {}) {
  let rel = posix(path.relative(fromDir || '.', file));
  if (!rel.startsWith('.')) rel = `./${rel}`;
  return keepExt ? rel : rel.replace(/\.(tsx?|jsx?)$/, '');
}

// ── Registry ────────────────────────────────────────────────────────────────

function safeRepoFile(file) {
  return typeof file === 'string' && !!file && !path.isAbsolute(file) && !file.includes('\\') && !file.split('/').includes('..') && !/[\r\n"]/.test(file);
}

function safeExport(name) {
  return /^[A-Za-z_$][\w$]*$/.test(name);
}

/** Registry keys (`<file>#<export>`) for built nodes in `projects`, plus the pinned `components`. */
export function collectRegistryKeys(projects, config) {
  const keys = new Set();
  for (const project of projects) {
    for (const node of project.nodes || []) {
      if (node.status !== 'built' || !node.builtFilePath) continue;
      const key = registryKey(node.builtFilePath, node.exportName);
      const [file, exp] = key.split('#');
      if (safeRepoFile(file) && safeExport(exp)) keys.add(key);
    }
  }
  for (const key of config?.components || []) {
    const [file, exp] = key.split('#');
    if (safeRepoFile(file) && safeExport(exp)) keys.add(registryKey(file, exp));
  }
  return [...keys].sort();
}

// Metro can't import a path chosen at runtime, so the Expo registry is static
// `require`s. Vite wants ES modules: a dynamic `import()` per component, which
// also keeps one broken file from taking the whole harness page down. In a
// Next.js repo nothing imports this file: each component has a page of its own
// (see "Next.js" below), and the registry is the list of them.
//
// `sketchKeys` are sketches written into the repo (see "Sketches" below). A
// sketch is found the way the sandbox finds it: the named export, else the
// default export, else the first component the file exports.
function registrySource(keys, framework = 'expo', sketchKeys = []) {
  const vite = framework !== 'expo';
  const sketches = new Set(sketchKeys);
  const lines = [...new Set([...keys, ...sketchKeys])].sort().map((key) => {
    const [file, exp] = key.split('#');
    const from = JSON.stringify(`./${file}`);
    if (sketches.has(key)) {
      if (vite) return `  ${JSON.stringify(key)}: () => import(${from}).then((m) => pickSketch(m, ${JSON.stringify(exp)})),`;
      return `  ${JSON.stringify(key)}: () => pickSketch(require(${from}), ${JSON.stringify(exp)}),`;
    }
    if (vite) return `  ${JSON.stringify(key)}: () => import(${from}).then((m) => m[${JSON.stringify(exp)}]),`;
    const pick = exp === 'default' ? '.default' : `[${JSON.stringify(exp)}]`;
    return `  ${JSON.stringify(key)}: () => require(${from})${pick},`;
  });
  // The generated Vite files import by full file name, which a strict tsconfig refuses.
  const head = vite ? '// @ts-nocheck\n' : '';
  const pickSketch = sketches.size
    ? `// A sketch from the canvas: the export it names, else its default export, else the first component it exports.
const isComponent = (value: unknown): boolean => typeof value === 'function' || (!!value && typeof value === 'object' && '$$typeof' in (value as object));
function pickSketch(mod: Record<string, unknown>, name: string): unknown {
  if (isComponent(mod[name])) return mod[name];
  if (isComponent(mod.default)) return mod.default;
  return Object.values(mod).find(isComponent);
}

`
    : '';
  return `${head}// Components the canvas can render through the harness, by "<file>#<export>".\n${pickSketch}export const registry: Record<string, () => unknown> = {\n${lines.join('\n')}${lines.length ? '\n' : ''}};\n`;
}

/** Registry keys currently in klose.registry.ts (what the canvas may frame). */
export async function readRegistryKeys(root) {
  try {
    const text = await readFile(path.join(root, REGISTRY_FILE), 'utf-8');
    return [...text.matchAll(/^ {2}("(?:[^"\\]|\\.)*"): \(\) => (?:pickSketch\()?(?:require|import)\(/gm)].map((m) => JSON.parse(m[1]));
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
}

// ── Sketches ────────────────────────────────────────────────────────────────
//
// A sketch's `code` is drawn in the sandbox, which can't import anything from
// the repo. With a harness in use, the sketch is also written into the repo as
// a file ("materialised") and registered, so the repo's own bundler draws it,
// real imports and all. Only code written on this machine is written out
// (server/sketchTrust.js); the rest stays in the sandbox until it is accepted.
//
// The files are generated, like the registry, and they are not git-ignored:
// Tailwind v4 skips ignored paths when it looks for class names, so an ignored
// sketch would lose every class that only it uses. Commit them or not, as you
// do the registry. A generated sketch file that is already in the repo and
// matches its card's code counts as accepted: it came with the repo's source.

const SKETCH_FILE = /^[A-Za-z0-9][\w-]{0,63}\.tsx$/;

/** The body of a sketch's file: its code, with repo-root imports pointed at the root from where the file lives. */
export function sketchSource(node, config) {
  const dir = config.sketchDir || DEFAULT_SKETCH_DIR;
  const up = '../'.repeat(dir.split('/').length);
  let code = mapRelativeImports(node.code, (spec) => `${up}${spec.slice(2)}`);
  // The sandbox hands every sketch `React` as a global; a file has to import it,
  // below a "use client" line, which only counts when it comes first.
  if (!/\bimport\s+(?:\*\s+as\s+)?React\b/.test(code)) {
    const [directive] = /^\s*(?:["']use [a-z]+["'];?[^\S\n]*\n?)?/.exec(code);
    code = `${directive.trim() ? `${directive.trim()}\n` : ''}import React from 'react';\n${code.slice(directive.length)}`;
  }
  const name = String(node.name || 'Untitled sketch').replace(/[\r\n]+/g, ' ').slice(0, 120);
  return `/* eslint-disable */
// @ts-nocheck
// The sketch "${name}" from the Klose canvas (${node.id}), written here so your
// bundler can draw it with real imports. Change it on the canvas or with
// "klose project update-node"; this file is rewritten from there.
${code.replace(/\s+$/, '')}
`;
}

async function readOrNull(file) {
  try {
    return await readFile(file, 'utf-8');
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
}

/**
 * Bring the sketch files in step with `projects`: write the file of every
 * trusted sketch, and remove generated files whose sketch is gone, was built,
 * lost its code, or changed to code that isn't trusted. A file a person edited
 * is never rewritten or removed. With the `sketches` setting on `sandbox` (or
 * the harness off) no sketch gets a file, so every generated one is removed.
 *
 * Returns `{ keys, files, pending, blocked }`: the registry keys of sketches
 * that have a usable file, what happened to each file, the ids of sketches
 * waiting to be accepted, and, in a Next.js repo, the ones that would not
 * compile there (`{ key: why }`). Those get no file: see server/nextApp.js.
 */
export async function syncSketches(root, projects, config) {
  const dir = config.sketchDir || DEFAULT_SKETCH_DIR;
  const on = (await sketchSetting(root)).value === 'real' && (await harnessSetting(root)).value !== 'off';
  const trust = on ? await readTrust(root) : null;
  const keys = [];
  const files = [];
  const pending = [];
  const blocked = {};
  const keep = new Set();
  for (const project of on ? projects : []) {
    for (const node of withVariants(project.nodes)) {
      const file = sketchFile(config, node);
      if (!file || keep.has(file) || !safeExport(node.exportName || 'default')) continue;
      const body = sketchSource(node, config);
      const trusted = isTrusted(trust, node);
      const problem = trusted && config.framework === 'next' ? (await planModule(root, file, body)).problem : undefined;
      if (problem) {
        blocked[registryKey(file, node.exportName)] = problem;
        continue;
      }
      if (trusted) {
        files.push({ file, result: await writeGenerated(root, file, body) });
      } else if ((await readOrNull(path.join(root, file))) !== generated(body)) {
        pending.push(node.id);
        continue;
      }
      keep.add(file);
      keys.push(registryKey(file, node.exportName));
    }
  }
  let names = [];
  try {
    names = await readdir(path.join(root, dir));
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  let left = names.length;
  for (const name of names) {
    const file = `${dir}/${name}`;
    if (!SKETCH_FILE.test(name) || keep.has(file)) continue;
    const text = await readOrNull(path.join(root, file));
    if (text === null || !isUntouched(text)) continue;
    await unlink(path.join(root, file));
    files.push({ file, result: 'removed' });
    left--;
  }
  if (names.length && left === 0) await rmdir(path.join(root, dir)).catch(() => {});
  return { keys: keys.sort(), files, pending, blocked };
}

/** The ids of sketches whose code hasn't been written on, or accepted on, this machine. */
export async function pendingSketches(root, projects, config) {
  if ((await sketchSetting(root)).value !== 'real') return [];
  const trust = await readTrust(root);
  const pending = [];
  for (const project of projects) {
    for (const node of withVariants(project.nodes)) {
      const file = sketchFile(config, node);
      if (!file || isTrusted(trust, node)) continue;
      if ((await readOrNull(path.join(root, file))) !== generated(sketchSource(node, config))) pending.push(node.id);
    }
  }
  return pending;
}

/**
 * A person accepts sketches that came from somewhere else: `nodes` may now be
 * written into the repo and run in the app. Syncs, and returns the ids accepted.
 */
export async function acceptPendingSketches(root, nodes, projects) {
  const config = await loadHarnessConfig(root);
  if (!config) throw new HarnessError(`No ${HARNESS_CONFIG_FILE} here. Run "klose harness init" first.`);
  const accepted = await acceptSketches(root, nodes.filter((n) => sketchFile(config, n)));
  await syncRegistry(root, projects);
  return accepted;
}

/**
 * Regenerate klose.registry.ts from the built nodes of `projects` and the
 * sketches written into the repo (which this also brings up to date). Writes
 * only when the content changes, and never over a file the user edited
 * (without force).
 */
export async function syncRegistry(root, projects, { force = false } = {}) {
  const config = await loadHarnessConfig(root);
  if (!config) throw new HarnessError(`No ${HARNESS_CONFIG_FILE} here. Run "klose harness init" first.`);
  let built = collectRegistryKeys(projects, config);
  const { blocked, ...sketches } = await syncSketches(root, projects, config);
  let pages = [];
  if (config.framework === 'next') {
    const next = await syncNextPages(root, config, built, sketches.keys, { force });
    pages = next.files;
    Object.assign(blocked, next.blocked);
    built = built.filter((key) => !blocked[key]);
    sketches.keys = sketches.keys.filter((key) => !blocked[key]);
  }
  const result = await writeGenerated(root, REGISTRY_FILE, registrySource(built, config.framework, sketches.keys), { force });
  return { result, keys: [...new Set([...built, ...sketches.keys])].sort(), sketches, pages, blocked };
}

/** How long `next dev` may take to notice a route that was just written. */
const ROUTE_SETTLE_MS = 1000;

/**
 * Resolves once every page in `pages` (from `syncRegistry`) has been on disk
 * long enough for the dev server to know it. A card framed sooner gets a 404,
 * and in older versions of Next.js it stays on it.
 */
export async function settlePages(root, pages) {
  const times = await Promise.all(pages.filter((p) => p.result !== 'removed').map((p) => stat(path.join(root, p.file)).then((s) => s.mtimeMs, () => 0)));
  const wait = Math.max(0, ...times) + ROUTE_SETTLE_MS - Date.now();
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, Math.min(wait, ROUTE_SETTLE_MS)));
}

/** The cards of `projects` that `blocked` (from `syncRegistry`) is about: `{ [node id]: why }`. */
export function blockedCards(projects, config, blocked) {
  const cards = {};
  for (const project of projects) {
    for (const node of withVariants(project.nodes)) {
      const why = blocked[harnessKey(config, node)];
      if (why) cards[node.id] = why;
    }
  }
  return cards;
}

// ── Debounced sync after a store write ──────────────────────────────────────

const DEBOUNCE_MS = 40;
const pending = new Map(); // root -> Promise
let problems = [];

/** The cards the last sync in this process left out because they would not compile, for a CLI to report. */
export function takeHarnessProblems() {
  const found = problems;
  problems = [];
  return found;
}

/**
 * Called by the store after it saves nodes: a built card or a sketch may have
 * appeared, changed or gone. Does nothing in a repo without a harness config. Writes coalesce:
 * calls within a short window share one sync, and the registry is only
 * rewritten when its content changes. Resolves when the sync is done, so a CLI
 * process can await it before exiting; never rejects (the node was saved).
 */
export function scheduleRegistrySync(root, listProjects) {
  if (!existsSync(path.join(root, HARNESS_CONFIG_FILE))) return Promise.resolve();
  if (pending.has(root)) return pending.get(root);
  const run = new Promise((resolve) => setTimeout(resolve, DEBOUNCE_MS))
    .then(async () => {
      pending.delete(root);
      const projects = await listProjects();
      const { blocked } = await syncRegistry(root, projects);
      const config = Object.keys(blocked).length ? await loadHarnessConfig(root) : null;
      problems = config ? projects.flatMap((p) => withVariants(p.nodes)).flatMap((n) => (blocked[harnessKey(config, n)] ? [{ id: n.id, name: n.name, problem: blocked[harnessKey(config, n)] }] : [])) : [];
    })
    .catch(() => {
      pending.delete(root);
    });
  pending.set(root, run);
  return run;
}

// ── init ────────────────────────────────────────────────────────────────────

async function readPackageJson(root) {
  try {
    return JSON.parse(await readFile(path.join(root, 'package.json'), 'utf-8'));
  } catch {
    return null;
  }
}

async function readText(root, rel) {
  try {
    return await readFile(path.join(root, rel), 'utf-8');
  } catch {
    return null;
  }
}

/** The module an index.html loads (`<script type="module" src>`), repo-relative, or null. */
function htmlEntry(html) {
  for (const [tag] of html.matchAll(/<script\b[^>]*>/gi)) {
    if (!/\btype=["']module["']/i.test(tag)) continue;
    const src = /\bsrc=["']([^"']+)["']/i.exec(tag)?.[1];
    if (src && !/^([a-z]+:)?\/\//i.test(src)) return src.replace(/^\.?\//, '');
  }
  return null;
}

/**
 * What kind of project this is, or null when the harness can't serve it:
 * `{ framework: 'expo', router }`, `{ framework: 'next', router }` or
 * `{ framework: 'vite', entry }`. Vite means
 * a React single-page app (an index.html at the repo root that loads a module):
 * frameworks that only build with Vite route requests themselves, so a page
 * Klose drops next to index.html would never be served.
 */
export async function detectFramework(root) {
  const pkg = await readPackageJson(root);
  if (!pkg) return null;
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  if (deps.expo) return { framework: 'expo', router: !!deps['expo-router'] };
  if (deps.next && deps.react) return nextRouter(root) ? { framework: 'next', router: true } : null;
  if (deps.vite && deps.react && deps['react-dom']) {
    const html = await readText(root, 'index.html');
    const entry = html && htmlEntry(html);
    if (entry) return { framework: 'vite', router: false, entry };
  }
  return null;
}

/** The directory expo-router reads routes from. */
function routesDir(root) {
  return existsSync(path.join(root, 'src', 'app')) && !existsSync(path.join(root, 'app')) ? 'src/app' : 'app';
}

function harnessComponentSource(config, bridgeNote) {
  const providers = config.providers
    ? `const Providers: React.ComponentType<{ children: React.ReactNode }> = (() => {\n  const mod = require(${JSON.stringify(relativeModule('.', config.providers, { keepExt: false }))});\n  return mod.default ?? mod.Providers ?? mod;\n})();\n`
    : `const Providers = ({ children }: { children: React.ReactNode }) => <>{children}</>;\n`;
  return `import React, { useEffect, useMemo } from 'react';
import { Platform, Text, View } from 'react-native';
import { registry } from './klose.registry';

${providers}
// Address: <devServer>${config.harnessPath}?c=<file>#<export>&props=<base64 json>
// Web builds only: the canvas frames this page, so the address is the window's.
function readAddress() {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return null;
  const file = new URLSearchParams(window.location.search).get('c');
  const fragment = window.location.hash.replace(/^#/, '');
  const amp = fragment.indexOf('&');
  const exportName = decodeURIComponent(amp < 0 ? fragment : fragment.slice(0, amp)) || 'default';
  let props: Record<string, unknown> = {};
  if (amp >= 0) {
    const encoded = new URLSearchParams(fragment.slice(amp + 1)).get('props');
    if (encoded) {
      try {
        const bytes = Uint8Array.from(atob(encoded), (ch) => ch.charCodeAt(0));
        props = JSON.parse(new TextDecoder().decode(bytes));
      } catch {
        props = {};
      }
    }
  }
  return file ? { key: \`\${file}#\${exportName}\`, props } : null;
}

// ${bridgeNote}
function loadBridge() {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return;
  const parent = (window.location as { ancestorOrigins?: ArrayLike<string> }).ancestorOrigins?.[0];
  if (!parent || !/^https?:\\/\\/(localhost|127\\.0\\.0\\.1|\\[::1\\]|[^/]*\\.localhost)(:\\d+)?$/.test(parent)) return;
  if (document.querySelector('script[data-klose-bridge]')) return;
  const script = document.createElement('script');
  script.src = \`\${parent}/klose-bridge.js\`;
  script.dataset.kloseBridge = '';
  document.body.appendChild(script);
}

function Message({ children }: { children: React.ReactNode }) {
  return (
    <View style={{ padding: 16 }}>
      <Text style={{ color: '#b91c1c' }}>{children}</Text>
    </View>
  );
}

export default function KloseHarness() {
  const address = useMemo(readAddress, []);
  useEffect(loadBridge, []);
  if (!address) return <Message>Klose harness: open this page from the Klose canvas, with ?c=&lt;file&gt;#&lt;export&gt;.</Message>;
  const load = (registry as Record<string, (() => unknown) | undefined>)[address.key];
  if (!load) return <Message>{\`Klose harness: "\${address.key}" is not in klose.registry.ts. Run "klose harness sync".\`}</Message>;
  const Component = load() as React.ComponentType<Record<string, unknown>> | undefined;
  if (!Component) return <Message>{\`Klose harness: "\${address.key}" has no such export.\`}</Message>;
  return (
    <Providers>
      <Component {...address.props} />
    </Providers>
  );
}
`;
}

function routeSource(dir) {
  const rel = relativeModule(dir, 'klose.harness', { keepExt: false });
  return `export { default } from ${JSON.stringify(rel)};\n`;
}

// ── Where sketches go ───────────────────────────────────────────────────────

const TAILWIND_CONFIGS = ['tailwind.config.js', 'tailwind.config.cjs', 'tailwind.config.mjs', 'tailwind.config.ts'];
// Folders a router turns into pages: a sketch file there would become a route.
const ROUTE_DIRS = ['app', 'src/app', 'pages', 'src/pages'];

function globToRegExp(glob) {
  let out = '';
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i];
    if (ch === '*' && glob[i + 1] === '*') {
      out += glob[i + 2] === '/' ? '(?:.*/)?' : '.*';
      i += glob[i + 2] === '/' ? 2 : 1;
    } else if (ch === '*') out += '[^/]*';
    else if (ch === '?') out += '[^/]';
    else if (ch === '{') out += '(?:';
    else if (ch === '}') out += ')';
    else if (ch === ',') out += '|';
    else out += /[\w/-]/.test(ch) ? ch : `\\${ch}`;
  }
  return new RegExp(`^${out}$`);
}

/**
 * The folder sketches are written to in this repo. The default sits at the
 * repo root, next to the registry. Tailwind v4 finds class names anywhere that
 * isn't git-ignored, so that works there. Tailwind v3 only reads the files its
 * `content` globs name: when those don't reach the default folder, the sketches
 * go inside the first folder they do reach (and that isn't a routes folder),
 * e.g. `src/klose.sketches`, so a class only a sketch uses is still generated.
 */
export async function chooseSketchDir(root) {
  let text = null;
  for (const name of TAILWIND_CONFIGS) if ((text = await readText(root, name)) !== null) break;
  const content = text && /\bcontent\s*:\s*(?:\{[\s\S]*?\bfiles\s*:\s*)?\[([\s\S]*?)\]/.exec(text)?.[1];
  if (!content) return DEFAULT_SKETCH_DIR;
  const globs = [...content.matchAll(/["'`]([^"'`\n]+)["'`]/g)].map((m) => m[1].replace(/^\.\//, '')).filter((g) => !g.startsWith('!') && !g.startsWith('..'));
  const reaches = (dir) => globs.some((g) => globToRegExp(g).test(`${dir}/sketch.tsx`));
  if (!globs.length || reaches(DEFAULT_SKETCH_DIR)) return DEFAULT_SKETCH_DIR;
  for (const glob of globs) {
    const prefix = glob.split('/**')[0];
    if (!glob.includes('/**') || !/^[\w@.-]+(\/[\w@.-]+)*$/.test(prefix) || ROUTE_DIRS.includes(prefix)) continue;
    if (!existsSync(path.join(root, prefix)) || !reaches(`${prefix}/${DEFAULT_SKETCH_DIR}`)) continue;
    return `${prefix}/${DEFAULT_SKETCH_DIR}`;
  }
  return DEFAULT_SKETCH_DIR;
}

// ── Vite ────────────────────────────────────────────────────────────────────

const VITE_CONFIGS = ['vite.config.ts', 'vite.config.js', 'vite.config.mts', 'vite.config.mjs', 'vite.config.cjs'];

/** The dev server a Vite repo starts: its configured `port`, else Vite's default. */
async function viteDevServer(root) {
  for (const name of VITE_CONFIGS) {
    const port = /\bport:\s*(\d{2,5})\b/.exec((await readText(root, name)) || '')?.[1];
    if (port) return `http://localhost:${port}`;
  }
  return DEFAULT_VITE_DEV_SERVER;
}

/**
 * The stylesheets the app's entry module imports for their side effect
 * (`import './index.css'`), as specifiers the harness at the repo root can
 * import. Without them a real component renders unstyled.
 */
async function entryStyles(root, entry) {
  const source = (await readText(root, entry)) || '';
  const styles = [];
  for (const [, spec] of source.matchAll(/^\s*import\s+["']([^"'\r\n]+\.(?:css|scss|sass|less|styl|pcss))["']/gm)) {
    const resolved = spec.startsWith('.') ? `./${path.posix.join(path.posix.dirname(entry), spec)}` : spec;
    if (!resolved.startsWith('./..') && !styles.includes(resolved)) styles.push(resolved);
  }
  return styles;
}

/** `/__klose` → `__klose.html`: Vite's dev server answers `/x` with `x.html` when that file exists. */
const vitePageFile = (config) => `${config.harnessPath.slice(1)}.html`;

function vitePageSource(config) {
  const up = '../'.repeat(config.harnessPath.split('/').length - 2);
  return `<!doctype html>
<!-- ${GENERATED_HEADER.replace(/^\/\/ /, '')}. Served by the dev server only; it is not part of the build. -->
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Klose harness</title>
  </head>
  <body>
    <div id="klose-harness"></div>
    <script type="module" src="${up ? up : './'}${HARNESS_COMPONENT_FILE}"></script>
  </body>
</html>
`;
}

function viteHarnessSource(config, styles, bridgeNote) {
  const providers = config.providers
    ? `import * as providersModule from ${JSON.stringify(relativeModule('.', config.providers))};\nconst Providers = providersModule.default ?? providersModule.Providers;\n`
    : `const Providers = ({ children }) => <>{children}</>;\n`;
  const styleImports = styles.length ? `// The stylesheets your app's entry imports, so components look as they do in the app.\n${styles.map((s) => `import ${JSON.stringify(s)};`).join('\n')}\n` : '';
  return `// @ts-nocheck
import React, { useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { registry } from './klose.registry';
${styleImports}
${providers}
// Address: <devServer>${config.harnessPath}?c=<file>#<export>&props=<base64 json>
function readAddress() {
  const file = new URLSearchParams(window.location.search).get('c');
  const fragment = window.location.hash.replace(/^#/, '');
  const amp = fragment.indexOf('&');
  const exportName = decodeURIComponent(amp < 0 ? fragment : fragment.slice(0, amp)) || 'default';
  let props = {};
  if (amp >= 0) {
    const encoded = new URLSearchParams(fragment.slice(amp + 1)).get('props');
    if (encoded) {
      try {
        const bytes = Uint8Array.from(atob(encoded), (ch) => ch.charCodeAt(0));
        props = JSON.parse(new TextDecoder().decode(bytes));
      } catch {
        props = {};
      }
    }
  }
  return file ? { key: \`\${file}#\${exportName}\`, props } : null;
}

// ${bridgeNote}
function loadBridge() {
  const parent = window.location.ancestorOrigins?.[0];
  if (!parent || !/^https?:\\/\\/(localhost|127\\.0\\.0\\.1|\\[::1\\]|[^/]*\\.localhost)(:\\d+)?$/.test(parent)) return;
  if (document.querySelector('script[data-klose-bridge]')) return;
  const script = document.createElement('script');
  script.src = \`\${parent}/klose-bridge.js\`;
  script.dataset.kloseBridge = '';
  document.body.appendChild(script);
}

function Message({ children }) {
  return <p style={{ padding: 16, margin: 0, color: '#b91c1c', font: '14px system-ui, sans-serif' }}>{children}</p>;
}

// A component that throws (often: a prop it needs is missing) says so instead of leaving a blank card.
class Boundary extends React.Component {
  state = { error: null };
  static getDerivedStateFromError(error) {
    return { error };
  }
  render() {
    if (this.state.error) return <Message>{\`Klose harness: the component threw: \${this.state.error?.message || this.state.error}\`}</Message>;
    return this.props.children;
  }
}

function KloseHarness() {
  const address = useMemo(readAddress, []);
  const [loaded, setLoaded] = useState(null);
  const load = address ? registry[address.key] : undefined;
  useEffect(loadBridge, []);
  useEffect(() => {
    if (!load) return;
    let live = true;
    Promise.resolve()
      .then(load)
      .then(
        (Component) => live && setLoaded({ Component }),
        (error) => live && setLoaded({ error })
      );
    return () => {
      live = false;
    };
  }, [load]);
  // The hash carries the export and the props, and changing only it doesn't reload the page.
  useEffect(() => {
    const reload = () => window.location.reload();
    window.addEventListener('hashchange', reload);
    return () => window.removeEventListener('hashchange', reload);
  }, []);
  if (!address) return <Message>Klose harness: open this page from the Klose canvas, with ?c=&lt;file&gt;#&lt;export&gt;.</Message>;
  if (!load) return <Message>{\`Klose harness: "\${address.key}" is not in klose.registry.ts. Run "klose harness sync".\`}</Message>;
  if (!loaded) return null;
  if (loaded.error) return <Message>{\`Klose harness: "\${address.key}" could not be loaded: \${loaded.error?.message || loaded.error}\`}</Message>;
  const { Component } = loaded;
  if (!Component) return <Message>{\`Klose harness: "\${address.key}" has no such export.\`}</Message>;
  return (
    <Boundary>
      <Providers>
        <Component {...address.props} />
      </Providers>
    </Boundary>
  );
}

createRoot(document.getElementById('klose-harness')).render(<KloseHarness />);
`;
}

// ── Next.js ─────────────────────────────────────────────────────────────────
//
// Every component gets a page of its own, `<harnessPath>/<slug>`, instead of
// one page that imports them all. A page that isn't opened isn't compiled, and
// each can be rendered on the side it needs: in the browser, like the other
// harnesses, or on the server, where an async component or one that reads the
// database has to run. Which side, and whether it would compile at all, is
// decided in server/nextApp.js before the page is written.
//
// The pages are only for `next dev`. In a production build they answer 404, and
// the `NODE_ENV` test around the import keeps the component out of the bundle.

const PICK_SKETCH = `// A sketch from the canvas: the export it names, else its default export, else the first component it exports.
const isComponent = (value) => typeof value === 'function' || (!!value && typeof value === 'object' && '$$typeof' in value);
const pick = (mod, name) => (isComponent(mod[name]) ? mod[name] : isComponent(mod.default) ? mod.default : Object.values(mod).find(isComponent));
`;

function nextPageSource({ key, mode, router, sketch, from }) {
  const [file, exp] = key.split('#');
  const to = (rel) => JSON.stringify(relativeModule(from, rel));
  const harness = JSON.stringify(relativeModule(from, HARNESS_COMPONENT_FILE, { keepExt: false }));
  const get = sketch ? `pick(mod, ${JSON.stringify(exp)})` : `mod[${JSON.stringify(exp)}]`;
  const load = `const load = process.env.NODE_ENV === 'production' ? null : () => import(${to(file)}).then((mod) => ${get});\n`;
  const lint = '/* eslint-disable */\n// @ts-nocheck\n';
  const helper = sketch ? PICK_SKETCH : '';
  const name = JSON.stringify(key);
  if (router === 'pages') {
    return `${lint}import KloseHarness from ${harness};

${helper}${load}
export default function KlosePage() {
  return load ? <KloseHarness load={load} name={${name}} /> : null;
}

export const getStaticProps = () => (process.env.NODE_ENV === 'production' ? { notFound: true } : { props: {} });
`;
  }
  if (mode === 'client') {
    return `${lint}'use client';
import { notFound } from 'next/navigation';
import KloseHarness from ${harness};

${helper}${load}
export default function KlosePage() {
  if (!load) notFound();
  return <KloseHarness load={load} name={${name}} />;
}
`;
  }
  return `${lint}import { Suspense } from 'react';
import { notFound } from 'next/navigation';
import KloseHarness from ${harness};

${helper}${load}
async function Component({ searchParams }) {
  const { props } = await searchParams;
  const Real = await load();
  if (!Real) return <p style={{ padding: 16, margin: 0, color: '#b91c1c' }}>{${JSON.stringify(`Klose harness: "${key}" has no such export.`)}}</p>;
  return <Real {...(props ? JSON.parse(Buffer.from(String(props), 'base64').toString('utf-8')) : {})} />;
}

// Rendered on the server, where the component has to run.
export default function KlosePage({ searchParams }) {
  if (!load) notFound();
  return (
    <KloseHarness name={${name}}>
      <Suspense fallback={null}>
        <Component searchParams={searchParams} />
      </Suspense>
    </KloseHarness>
  );
}
`;
}

function nextLayoutSource(from, styles) {
  const imports = styles.map((s) => `import ${JSON.stringify(s.spec || relativeModule(from, s.file))};\n`).join('');
  return `/* eslint-disable */
// @ts-nocheck
// Your app has no layout at the top of its app folder, so the harness needs one.
${imports}
export default function KloseLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
`;
}

/** The app's layout files, shallowest first. */
async function layoutsIn(root, dir) {
  const found = [];
  const walk = async (rel, depth) => {
    const entries = await readdir(path.join(root, rel), { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      if (e.isDirectory() && depth < 4 && !e.name.startsWith('_') && e.name !== 'node_modules') await walk(`${rel}/${e.name}`, depth + 1);
      else if (e.isFile() && /^layout\.(tsx|jsx|js)$/.test(e.name)) found.push({ file: `${rel}/${e.name}`, depth });
    }
  };
  await walk(dir, 0);
  return found.sort((a, b) => a.depth - b.depth || a.file.localeCompare(b.file)).map((f) => f.file);
}

/**
 * Bring the pages of a Next.js harness in step with the registry: one per
 * component that would compile, and none for a component that is gone or would
 * break the app. A page a person edited is never rewritten or removed.
 * Returns `{ files, blocked }`.
 */
async function syncNextPages(root, config, built, sketchKeys, { force = false } = {}) {
  const at = nextRouter(root);
  if (!at) return { files: [], blocked: {} };
  const ext = await nextPageExtension(root);
  const dir = nextHarnessDir(at, config.harnessPath);
  const sketches = new Set(sketchKeys);
  const files = [];
  const blocked = {};
  const keep = new Set();
  for (const key of new Set([...built, ...sketchKeys])) {
    let { mode, problem } = await planModule(root, key.split('#')[0]);
    if (!problem && mode === 'server' && at.router === 'pages') problem = 'it only runs on the server, and the pages router has no server components';
    if (problem) {
      blocked[key] = problem;
      continue;
    }
    const file = at.router === 'app' ? `${dir}/${pageSlug(key)}/page.${ext}` : `${dir}/${pageSlug(key)}.${ext}`;
    keep.add(file);
    const body = nextPageSource({ key, mode, router: at.router, sketch: sketches.has(key), from: path.posix.dirname(file) });
    files.push({ file, result: await writeGenerated(root, file, body, { force }) });
  }
  if (at.router === 'app') {
    const layout = `${dir}/layout.${ext}`;
    const styles = keep.size ? await nextOwnLayout(root, at.dir, (await layoutsIn(root, at.dir)).filter((f) => !f.startsWith(`${dir}/`))) : null;
    if (styles) {
      keep.add(layout);
      files.push({ file: layout, result: await writeGenerated(root, layout, nextLayoutSource(dir, styles), { force }) });
    }
  }
  const drop = async (file) => {
    const text = keep.has(file) ? null : await readOrNull(path.join(root, file));
    if (text === null || !isUntouched(text)) return;
    await unlink(path.join(root, file));
    files.push({ file, result: 'removed' });
  };
  // rmdir only takes an empty folder, so anything of the user's stays where it is.
  for (const entry of await readdir(path.join(root, dir), { withFileTypes: true }).catch(() => [])) {
    if (entry.isFile()) await drop(`${dir}/${entry.name}`);
    else if (entry.isDirectory() && /-[0-9a-f]{8}$/.test(entry.name)) {
      for (const name of await readdir(path.join(root, dir, entry.name))) await drop(`${dir}/${entry.name}/${name}`);
      await rmdir(path.join(root, dir, entry.name)).catch(() => {});
    }
  }
  await rmdir(path.join(root, dir)).catch(() => {});
  return { files, blocked };
}

function nextHarnessSource(config, bridgeNote) {
  const providers = config.providers
    ? `import * as providersModule from ${JSON.stringify(relativeModule('.', config.providers))};\nconst Providers = providersModule.default ?? providersModule.Providers;\n`
    : `const Providers = ({ children }) => <>{children}</>;\n`;
  return `/* eslint-disable */
// @ts-nocheck
'use client';
import React, { useEffect, useLayoutEffect, useState } from 'react';
${providers}
// Address: <devServer>${config.harnessPath}/<page>?c=<file>&props=<base64 json>#<export>
// (props too long for a query come in the fragment instead)
function readProps() {
  const fragment = window.location.hash.replace(/^#/, '');
  const amp = fragment.indexOf('&');
  const encoded = new URLSearchParams(window.location.search).get('props') || (amp < 0 ? null : new URLSearchParams(fragment.slice(amp + 1)).get('props'));
  if (!encoded) return {};
  try {
    const bytes = Uint8Array.from(atob(encoded), (ch) => ch.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return {};
  }
}

// ${bridgeNote}
function loadBridge() {
  const parent = window.location.ancestorOrigins?.[0];
  if (!parent || !/^https?:\\/\\/(localhost|127\\.0\\.0\\.1|\\[::1\\]|[^/]*\\.localhost)(:\\d+)?$/.test(parent)) return;
  if (document.querySelector('script[data-klose-bridge]')) return;
  const script = document.createElement('script');
  script.src = \`\${parent}/klose-bridge.js\`;
  script.dataset.kloseBridge = '';
  document.body.appendChild(script);
}

// The page sits inside your root layout, for its providers, fonts and
// stylesheet. Its header, footer and padding are not part of the component, so
// they are hidden: what holds the component loses its box but still passes its
// CSS variables and text styles down. Anything added to <body> later (a dialog,
// a menu) is left alone.
const ONLY_THE_COMPONENT = \`
  body *:has([data-klose-root]) { display: contents !important; }
  body > :has([data-klose-root]) *:not(:has([data-klose-root])):not([data-klose-root]):not([data-klose-root] *),
  body:not([data-klose-ready]) > *:not(:has([data-klose-root])):not([data-klose-root]),
  [data-klose-hidden], nextjs-portal { display: none !important; }
  [data-klose-root] { display: block; width: 100%; }
\`;

function hideTheRest() {
  for (const el of document.body.children) {
    if (!el.querySelector('[data-klose-root]') && !el.hasAttribute('data-klose-root')) el.setAttribute('data-klose-hidden', '');
  }
  document.body.setAttribute('data-klose-ready', '');
}

function Message({ children }) {
  return <p style={{ padding: 16, margin: 0, color: '#b91c1c', font: '14px system-ui, sans-serif' }}>{children}</p>;
}

// A component that throws (often: a prop it needs is missing) says so instead of leaving a blank card.
class Boundary extends React.Component {
  state = { error: null };
  static getDerivedStateFromError(error) {
    return { error };
  }
  render() {
    if (this.state.error) return <Message>{\`Klose harness: the component threw: \${this.state.error?.message || this.state.error}\`}</Message>;
    return this.props.children;
  }
}

/** \`load\` for a component that renders in the browser, \`children\` for one the server rendered. */
export default function KloseHarness({ load, name, children }) {
  const [loaded, setLoaded] = useState(null);
  useLayoutEffect(hideTheRest, []);
  useEffect(loadBridge, []);
  useEffect(() => {
    if (!load) return;
    let live = true;
    load().then(
      (Component) => live && setLoaded({ Component, props: readProps() }),
      (error) => live && setLoaded({ error })
    );
    return () => {
      live = false;
    };
  }, [load]);
  let content = children;
  if (load) {
    if (!loaded) content = null;
    else if (loaded.error) content = <Message>{\`Klose harness: "\${name}" could not be loaded: \${loaded.error?.message || loaded.error}\`}</Message>;
    else if (!loaded.Component) content = <Message>{\`Klose harness: "\${name}" has no such export.\`}</Message>;
    else content = <loaded.Component {...loaded.props} />;
  }
  return (
    <div data-klose-root="">
      <style>{ONLY_THE_COMPONENT}</style>
      <Boundary>
        <Providers>{content}</Providers>
      </Boundary>
    </div>
  );
}
`;
}

async function defaultDevServerOf(root, framework) {
  if (framework === 'vite') return viteDevServer(root);
  return framework === 'next' ? nextDevServer(root, await readPackageJson(root)) : DEFAULT_EXPO_DEV_SERVER;
}

/**
 * Set a repo up for the harness. Idempotent: existing config is kept, and a
 * generated file the user has edited is left alone unless `force`.
 * Returns `{ framework, router, config, files: [{ file, result }], manual?: string }`.
 */
export async function initHarness(root, { force = false, devServer, harnessPath, providers, projects = [] } = {}) {
  const detected = await detectFramework(root);
  if (!detected) {
    throw new HarnessError(
      'klose harness init supports Expo projects (an "expo" dependency in package.json), Next.js apps ' +
        '("next" and "react" in package.json, and an app or pages folder) and Vite + React apps ' +
        '("vite", "react" and "react-dom" in package.json, and an index.html at the repo root that loads a module script).'
    );
  }
  const { framework } = detected;

  const files = [];
  let config = await loadHarnessConfig(root);
  if (!config) {
    const sketchDir = await chooseSketchDir(root);
    const candidate = {
      framework,
      devServer: devServer || (await defaultDevServerOf(root, framework)),
      harnessPath: harnessPath || (framework === 'next' ? DEFAULT_NEXT_HARNESS_PATH : DEFAULT_HARNESS_PATH),
      ...(providers ? { providers } : {}),
      ...(sketchDir !== DEFAULT_SKETCH_DIR ? { sketchDir } : {}),
    };
    const { config: valid, error } = validateHarnessConfig(candidate);
    if (error) throw new HarnessError(error);
    config = valid;
    await writeFile(path.join(root, HARNESS_CONFIG_FILE), JSON.stringify(config, null, 2) + '\n');
    files.push({ file: HARNESS_CONFIG_FILE, result: 'created' });
  } else if (config.framework !== framework) {
    throw new HarnessError(`${HARNESS_CONFIG_FILE} says framework "${config.framework}", but this is ${{ expo: 'an Expo', next: 'a Next.js', vite: 'a Vite' }[framework]} project.`);
  } else {
    files.push({ file: HARNESS_CONFIG_FILE, result: 'unchanged' });
  }

  const bridgeNote = 'The bridge lets the canvas pick elements to comment on. Only loaded when this page is framed by Klose on localhost.';
  const component =
    framework === 'vite'
      ? viteHarnessSource(config, await entryStyles(root, detected.entry), bridgeNote)
      : framework === 'next'
        ? nextHarnessSource(config, bridgeNote)
        : harnessComponentSource(config, bridgeNote);
  files.push({ file: HARNESS_COMPONENT_FILE, result: await writeGenerated(root, HARNESS_COMPONENT_FILE, component, { force }) });
  const synced = await syncRegistry(root, projects, { force });
  files.push({ file: REGISTRY_FILE, result: synced.result }, ...synced.pages);

  let manual;
  if (framework === 'vite') {
    files.push({ file: vitePageFile(config), result: await writeHtml(root, vitePageFile(config), vitePageSource(config), { force }) });
  } else if (framework === 'expo' && detected.router) {
    // The route lives where the configured harnessPath says (/__klose → app/__klose.tsx,
    // /preview/components → app/preview/components.tsx), so the canvas address reaches it.
    const route = `${routesDir(root)}${config.harnessPath}.tsx`;
    files.push({ file: route, result: await writeGenerated(root, route, routeSource(path.posix.dirname(route)), { force }) });
  } else if (framework === 'expo') {
    manual =
      `This project doesn't use expo-router, so add the harness screen by hand: register ` +
      `${HARNESS_COMPONENT_FILE} (default export KloseHarness) as a web route at "${config.harnessPath}" ` +
      `in your navigator, then open ${config.devServer}${config.harnessPath}?c=<file>#<export> to check it.`;
  }

  return { framework, router: detected.router, config, files, manual };
}

// ── Automatic setup ─────────────────────────────────────────────────────────

const notices = [];

/** What automatic setup wrote in this process since the last call, for a CLI to report. */
export function takeAutoSetupNotices() {
  return notices.splice(0);
}

/**
 * Set the harness up without being asked, when the repo's `harness` setting
 * allows it (`auto`, the default; see server/settings.js), there is no
 * klose.config.json yet, and the project is one `initHarness` can finish by
 * itself: an Expo project without expo-router needs a hand-written route, so
 * it is left to `klose harness init`. Returns what `initHarness` did, or null.
 * Never throws: it runs after a save that already succeeded.
 */
export async function autoSetupHarness(root, listProjects) {
  try {
    if (existsSync(path.join(root, HARNESS_CONFIG_FILE))) return null;
    if ((await harnessSetting(root)).value !== 'auto') return null;
    const detected = await detectFramework(root);
    if (!detected || (detected.framework === 'expo' && !detected.router)) return null;
    const result = await initHarness(root, { projects: await listProjects() });
    notices.push(result);
    return result;
  } catch {
    return null;
  }
}

/** Projects as `getProject` returns them, for every project in the repo's store. */
export async function readAllProjects(store, root) {
  const summaries = await store.listProjects(root);
  return Promise.all(summaries.map((s) => store.getProject(root, s.id)));
}

/**
 * What turning the setting on (or `klose init`) does: set the harness up if
 * `autoSetupHarness` would, else bring an existing registry up to date.
 * Returns the setup result, or null when there was nothing to set up.
 */
export async function ensureHarness(root, store) {
  const listAll = () => readAllProjects(store, root);
  const setup = await autoSetupHarness(root, listAll);
  if (!setup && existsSync(path.join(root, HARNESS_CONFIG_FILE))) {
    try {
      await syncRegistry(root, await listAll());
    } catch {
      // An invalid config or an unreadable project: `klose harness sync` says which.
    }
  }
  return setup;
}
