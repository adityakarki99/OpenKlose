// What the component harness needs to know about a Next.js repo: where its
// routes live, and whether a component can be compiled into one.
//
// The second half is why this file exists. In `next dev` a compile error isn't
// confined to the page that has it: once one page fails, every page of the app
// answers 500 until it is fixed (Turbopack and webpack alike). A sketch with a
// misspelt import would take the user's whole app down with it. So nothing gets
// a page before `planModule` has read it: imports that don't resolve, names a
// module doesn't export, syntax errors, and code that mixes server and client.
// It only refuses what it is sure about; anything it can't tell is let through.
import { existsSync, statSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { createRequire, isBuiltin } from 'node:module';
import path from 'node:path';
import { importSpecifiers } from './sketchImports.js';

const NEXT_CONFIGS = ['next.config.ts', 'next.config.js', 'next.config.mjs', 'next.config.mts'];

async function readText(file) {
  try {
    return await readFile(file, 'utf-8');
  } catch {
    return null;
  }
}

async function nextConfigText(root) {
  for (const name of NEXT_CONFIGS) {
    const text = await readText(path.join(root, name));
    if (text !== null) return text;
  }
  return '';
}

/** `{ router: 'app' | 'pages', dir }` for a Next.js repo, or null when it has no routes folder. */
export function nextRouter(root) {
  for (const router of ['app', 'pages']) {
    for (const dir of [router, `src/${router}`]) if (existsSync(path.join(root, dir))) return { router, dir };
  }
  return null;
}

/** The address `next dev` answers on: the port in the package.json script, plus a literal `basePath`. */
export async function nextDevServer(root, pkg) {
  const script = Object.values(pkg?.scripts || {}).find((s) => typeof s === 'string' && /\bnext\s+dev\b/.test(s)) || '';
  const port = /(?:\s-p|\s--port)[\s=]+(\d{2,5})\b/.exec(script)?.[1] || /\bPORT=(\d{2,5})\b/.exec(script)?.[1] || '3000';
  const basePath = /\bbasePath\s*:\s*["'`](\/[\w./-]+)["'`]/.exec(await nextConfigText(root))?.[1] || '';
  return `${/--experimental-https\b/.test(script) ? 'https' : 'http'}://localhost:${port}${basePath}`;
}

/**
 * The extension route files get. `.js`, because a `.tsx` route in a JavaScript
 * project makes Next.js install TypeScript and write a tsconfig.json; another
 * one only when `pageExtensions` leaves `js` out.
 */
export async function nextPageExtension(root) {
  const list = /\bpageExtensions\s*:\s*\[([^\]]*)\]/.exec(await nextConfigText(root))?.[1];
  const exts = list ? [...list.matchAll(/["'`]([\w.]+)["'`]/g)].map((m) => m[1]) : [];
  return !exts.length || exts.includes('js') ? 'js' : exts.find((e) => /(^|\.)(jsx|tsx|js)$/.test(e)) || 'js';
}

/** The folder `harnessPath` is served from. In the app router a leading `_` marks a private folder, and `%5F` is its escape. */
export function nextHarnessDir({ router, dir }, harnessPath) {
  const segments = harnessPath.split('/').filter(Boolean);
  return [dir, ...segments.map((s) => (router === 'app' && s.startsWith('_') ? `%5F${s.slice(1).replace(/^_/, '%5F')}` : s))].join('/');
}

/**
 * The stylesheets the app's own layouts import, when there is no layout at the
 * top of the app folder (`app/[locale]/layout.tsx`, `app/(site)/layout.tsx`):
 * the harness then needs a root layout of its own. Null when there is one.
 */
export async function nextOwnLayout(root, dir, layouts) {
  if (['tsx', 'jsx', 'js', 'ts'].some((ext) => existsSync(path.join(root, dir, `layout.${ext}`)))) return null;
  for (const file of layouts) {
    const text = (await readText(path.join(root, file))) || '';
    const styles = [...text.matchAll(/^\s*import\s+["']([^"'\r\n]+\.(?:css|scss|sass))["']/gm)].map(([, spec]) =>
      spec.startsWith('.') ? { file: path.posix.join(path.posix.dirname(file), spec) } : { spec }
    );
    if (styles.length) return styles;
  }
  return [];
}

// ── Reading a module ────────────────────────────────────────────────────────

const parsers = new Map(); // root -> parse function | null

/** The parser Next.js itself ships, from the repo's own install. Null when it isn't there. */
function parserOf(root) {
  if (!parsers.get(root)) {
    let parse = null;
    try {
      parse = createRequire(path.join(root, 'package.json'))('next/dist/compiled/babel/parser').parse;
    } catch {
      // Not installed yet, or moved in a later Next.js: imports are then read off the text.
    }
    parsers.set(root, typeof parse === 'function' ? parse : null);
  }
  return parsers.get(root);
}

const SCRIPT = /\.(tsx|ts|jsx|js|mjs|mts|cjs|cts)$/;

function visit(node, fn) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const child of node) visit(child, fn);
    return;
  }
  if (typeof node.type !== 'string') return;
  fn(node);
  for (const key of Object.keys(node)) if (key !== 'loc' && !key.endsWith('Comments')) visit(node[key], fn);
}

function boundNames(pattern, out) {
  if (!pattern) return;
  if (pattern.type === 'Identifier') out.add(pattern.name);
  else if (pattern.type === 'ObjectPattern') for (const p of pattern.properties) boundNames(p.value || p.argument, out);
  else if (pattern.type === 'ArrayPattern') for (const p of pattern.elements) boundNames(p, out);
  else if (pattern.type === 'AssignmentPattern') boundNames(pattern.left, out);
  else if (pattern.type === 'RestElement') boundNames(pattern.argument, out);
}

const isComponentName = (name) => /^[A-Z]/.test(name || '');
const nameOf = (id) => id?.name ?? id?.value;

/**
 * `{ syntaxError }`, or what a module says about itself:
 * `imports` (`{ spec, names }`; `names` null when only the module matters),
 * `exports` (a Set, or null when it can't be listed), `stars` (`export * from`),
 * `directive`, and `asyncComponent` (it exports one, so it renders on the server).
 */
function analyse(source, file, parse) {
  if (!parse) {
    const directive = /^(?:\s|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*["'](use client|use server)["']/.exec(source)?.[1] || null;
    return { imports: importSpecifiers(source).map((spec) => ({ spec, names: null })), exports: null, stars: [], directive, asyncComponent: /export\s+(?:default\s+)?async\s+function\s+[A-Z]/.test(source) };
  }
  let ast;
  try {
    const typescript = /\.(tsx?|mts|cts)$/.test(file);
    ast = parse(source, { sourceType: 'module', plugins: [...(/\.(ts|mts|cts)$/.test(file) ? [] : ['jsx']), ...(typescript ? ['typescript'] : []), ['decorators', { decoratorsBeforeExport: true }]] });
  } catch (err) {
    return { syntaxError: String(err.message).split('\n')[0] };
  }
  const imports = [];
  const exports = new Set();
  const stars = [];
  const asyncNames = new Set();
  let asyncComponent = false;
  let commonjs = false;
  let esm = false;
  for (const node of ast.program.body) {
    const decl = node.type.startsWith('Export') ? node.declaration : node;
    if (decl?.type === 'FunctionDeclaration' && decl.async) asyncNames.add(decl.id?.name);
    for (const d of decl?.type === 'VariableDeclaration' ? decl.declarations : []) {
      if (/Function/.test(d.init?.type || '') && d.init.async) asyncNames.add(d.id.name);
    }
  }
  for (const node of ast.program.body) {
    if (node.type === 'ImportDeclaration') {
      esm = true;
      if (node.importKind === 'type' || node.importKind === 'typeof') continue;
      const names = [];
      for (const s of node.specifiers) {
        if (s.type === 'ImportDefaultSpecifier') names.push('default');
        else if (s.type === 'ImportSpecifier' && s.importKind !== 'type' && s.importKind !== 'typeof') names.push(nameOf(s.imported));
      }
      imports.push({ spec: node.source.value, names });
    } else if (node.type === 'ExportAllDeclaration') {
      esm = true;
      if (node.exported) exports.add(nameOf(node.exported));
      else stars.push(node.source.value);
      if (node.exportKind !== 'type') imports.push({ spec: node.source.value, names: null });
    } else if (node.type === 'ExportNamedDeclaration') {
      esm = true;
      const decl = node.declaration;
      if (decl?.type === 'VariableDeclaration') for (const d of decl.declarations) boundNames(d.id, exports);
      else if (decl?.id) exports.add(nameOf(decl.id));
      for (const s of node.specifiers || []) {
        exports.add(nameOf(s.exported));
        if (!node.source && isComponentName(nameOf(s.local)) && asyncNames.has(nameOf(s.local))) asyncComponent = true;
      }
      if (node.source && node.exportKind !== 'type') {
        const named = (node.specifiers || []).filter((s) => s.type === 'ExportSpecifier' && s.exportKind !== 'type');
        imports.push({ spec: node.source.value, names: named.map((s) => nameOf(s.local)) });
      }
      const declared = decl?.type === 'VariableDeclaration' ? decl.declarations.map((d) => d.id.name) : [decl?.id?.name];
      if (declared.some((n) => isComponentName(n) && asyncNames.has(n))) asyncComponent = true;
    } else if (node.type === 'ExportDefaultDeclaration') {
      esm = true;
      exports.add('default');
      const decl = node.declaration;
      if (decl.async || (decl.type === 'Identifier' && asyncNames.has(decl.name))) asyncComponent = true;
    }
  }
  visit(ast.program.body, (node) => {
    if (node.type === 'CallExpression' && node.callee?.type === 'Import' && node.arguments[0]?.type === 'StringLiteral') imports.push({ spec: node.arguments[0].value, names: null });
    if (node.type === 'MemberExpression' && ((node.object?.name === 'module' && node.property?.name === 'exports') || node.object?.name === 'exports')) commonjs = true;
  });
  const directive = ast.program.directives.map((d) => d.value.value).find((v) => v === 'use client' || v === 'use server') || null;
  return { imports, exports: commonjs || !esm ? null : exports, stars, directive, asyncComponent };
}

const read = new Map(); // absolute file -> { stamp, info }

async function infoOf(root, file) {
  const s = await stat(file).catch(() => null);
  if (!s?.isFile()) return null;
  const parse = parserOf(root);
  const stamp = `${s.mtimeMs}:${s.size}:${!!parse}`;
  const cached = read.get(file);
  if (cached?.stamp === stamp) return cached.info;
  const text = await readText(file);
  if (text === null) return null;
  const info = analyse(text, file, parse);
  if (read.size > 2000) read.clear();
  read.set(file, { stamp, info });
  return info;
}

// ── Resolving an import ─────────────────────────────────────────────────────

/** JSON with comments and trailing commas, as tsconfig.json is written. */
function parseJsonc(text) {
  const plain = text
    .replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_, string) => string || '')
    .replace(/("(?:\\.|[^"\\])*")|,(?=\s*[}\]])/g, (_, string) => string || '');
  return JSON.parse(plain);
}

/** The path aliases of tsconfig.json (or jsconfig.json): `{ paths: [[pattern, [absolute target]]], baseUrl }`. */
export async function aliasesOf(root) {
  const load = async (file, depth) => {
    const text = await readText(file);
    if (text === null || depth > 4) return {};
    const json = parseJsonc(text);
    const dir = path.dirname(file);
    let inherited = {};
    for (const parent of [json.extends].flat()) {
      if (typeof parent !== 'string' || !parent.startsWith('.')) continue;
      inherited = { ...inherited, ...(await load(path.resolve(dir, parent.endsWith('.json') ? parent : `${parent}.json`), depth + 1)) };
    }
    const own = json.compilerOptions || {};
    const baseUrl = typeof own.baseUrl === 'string' ? path.resolve(dir, own.baseUrl) : inherited.baseUrl;
    const paths = own.paths ? Object.entries(own.paths).map(([k, v]) => [k, v.map((t) => path.resolve(baseUrl || dir, t))]) : inherited.paths;
    return { baseUrl, paths };
  };
  try {
    const name = ['tsconfig.json', 'jsconfig.json'].find((n) => existsSync(path.join(root, n)));
    const found = name ? await load(path.join(root, name), 0) : {};
    return { baseUrl: found.baseUrl, paths: found.paths || [] };
  } catch {
    return { unreadable: true, paths: [] };
  }
}

const BUNDLED = new Set(['server-only', 'client-only', 'styled-jsx']);
const EXTENSIONS = ['.tsx', '.ts', '.jsx', '.js', '.mjs', '.mts', '.cjs', '.json'];

const isFile = (file) => {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
};

function resolveFile(base) {
  if (isFile(base)) return base;
  // `./x.js` may name x.ts, as TypeScript has it.
  const stem = base.replace(/\.(m|c)?jsx?$/, '');
  for (const start of stem === base ? [base] : [base, stem]) for (const ext of EXTENSIONS) if (isFile(start + ext)) return start + ext;
  for (const ext of EXTENSIONS) if (isFile(path.join(base, `index${ext}`))) return path.join(base, `index${ext}`);
  // A folder with a package.json of its own.
  return isFile(path.join(base, 'package.json')) ? path.join(base, 'package.json') : null;
}

function packageDir(root, name) {
  for (let dir = root; ; dir = path.dirname(dir)) {
    const at = path.join(dir, 'node_modules', name);
    if (existsSync(at)) return at;
    if (dir === path.dirname(dir)) return null;
  }
}

/** What an import leads to: `{ file }`, `{ pkg }`, `{ missing: true }`, or `{}` when it can't be told. */
export function resolveImport(ctx, from, rawSpec) {
  const spec = rawSpec.replace(/\?.*$/, '');
  if (/^[a-z][a-z+.-]*:/i.test(spec) || isBuiltin(spec) || spec.startsWith('/')) return {};
  if (spec === '.' || spec === '..' || /^\.\.?\//.test(spec)) {
    const file = resolveFile(path.resolve(path.dirname(from), spec));
    return file ? { file } : { missing: true };
  }
  for (const [pattern, targets] of ctx.aliases.paths) {
    const [head, tail] = pattern.split('*');
    const wild = pattern.includes('*');
    if (wild ? !(spec.startsWith(head) && spec.endsWith(tail) && spec.length >= head.length + tail.length) : spec !== pattern) continue;
    const middle = wild ? spec.slice(head.length, spec.length - tail.length) : '';
    for (const target of targets) {
      const file = resolveFile(target.replace('*', () => middle));
      if (file) return file.includes(`${path.sep}node_modules${path.sep}`) ? {} : { file };
    }
  }
  if (ctx.aliases.baseUrl) {
    const file = resolveFile(path.join(ctx.aliases.baseUrl, spec));
    if (file) return { file };
  }
  // `#x` is package.json "imports"; an alias in next.config.* or a Plug'n'Play install isn't ours to read.
  if (spec.startsWith('#') || ctx.loose || ctx.aliases.unreadable) return {};
  const name = spec.split('/').slice(0, spec.startsWith('@') ? 2 : 1).join('/');
  const pkg = packageDir(ctx.root, name);
  if (pkg) return { pkg, whole: spec === name };
  // Next.js carries these itself, installed or not.
  return BUNDLED.has(name) ? {} : { missing: true };
}

/** The names a local module exports, following `export *`; null when that can't be told. */
async function exportsOf(ctx, file, seen = new Set()) {
  if (!SCRIPT.test(file) || seen.has(file)) return null;
  seen.add(file);
  const info = await infoOf(ctx.root, file);
  if (!info?.exports) return null;
  const names = new Set(info.exports);
  for (const spec of info.stars) {
    const to = resolveImport(ctx, file, spec);
    const more = to.file ? await exportsOf(ctx, to.file, seen) : null;
    if (!more) return null;
    for (const name of more) if (name !== 'default') names.add(name);
  }
  return names;
}

const typings = new Map(); // declaration file -> its text, or null when it re-exports from elsewhere

/** True only when a package's own type declarations never mention `name`. */
async function packageLacks(pkg, name) {
  if (name === 'default') return false;
  let json;
  try {
    json = JSON.parse(await readFile(path.join(pkg, 'package.json'), 'utf-8'));
  } catch {
    return false;
  }
  const root = json.exports?.['.'] ?? json.exports;
  const rel = [root?.types, root?.import?.types, json.types, json.typings].find((t) => typeof t === 'string');
  if (!rel) return false;
  const file = path.join(pkg, rel);
  if (!typings.has(file)) {
    const text = await readText(file);
    typings.set(file, text === null || /export\s*\*|export\s*=|declare\s+module/.test(text) ? null : text);
  }
  const text = typings.get(file);
  return !!text && !new RegExp(`(?<![\\w$])${name.replace(/\$/g, '\\$')}(?![\\w$])`).test(text);
}

// ── Server or client ────────────────────────────────────────────────────────

const SERVER_MODULES = new Set(['server-only', 'next/headers', 'next/root-params', 'pg', 'postgres', 'mysql2', 'better-sqlite3', 'mongodb', 'mongoose', 'ioredis', 'redis', 'sharp', 'bcrypt', 'nodemailer', 'firebase-admin']);
/** Node modules Next.js has no browser stand-in for. */
const NODE_ONLY = new Set(['fs', 'fs/promises', 'net', 'tls', 'dns', 'dns/promises', 'child_process', 'worker_threads', 'async_hooks', 'readline', 'http2', 'cluster', 'module', 'v8', 'perf_hooks']);
const SERVER_HOOKS = new Set(['use', 'useId', 'useMemo', 'useCallback', 'useDebugValue']);

const needsServer = (spec) => SERVER_MODULES.has(spec) || NODE_ONLY.has(spec.replace(/^node:/, '')) || (/^@?[\w.-]+\/.*\bserver$/.test(spec) && spec !== 'react-dom/server' && spec !== 'next/server');
const needsBrowser = ({ spec, names }) =>
  spec === 'client-only' ||
  (['react', 'react-dom', 'next/navigation'].includes(spec) && (names || []).some((n) => (/^use[A-Z]/.test(n) && !SERVER_HOOKS.has(n)) || (spec === 'react' && ['createContext', 'Component', 'PureComponent'].includes(n))));

/**
 * Whether `file` (repo-relative; `source` when it isn't written yet) can have a
 * harness page, and which side renders it: `{ mode: 'client' | 'server' }`, or
 * `{ problem }` with a sentence to show the person.
 */
export async function planModule(root, file, source) {
  const at = path.join(root, file);
  const entry = source === undefined ? await infoOf(root, at) : analyse(source, file, parserOf(root));
  if (!entry) return { problem: `${file} is not in the repo` };
  if (entry.syntaxError) return { problem: `${file} does not parse: ${entry.syntaxError}` };
  const ctx = {
    root,
    aliases: await aliasesOf(root),
    loose: existsSync(path.join(root, '.pnp.cjs')) || /\b(?:resolveAlias|alias)\b/.test(await nextConfigText(root)),
  };
  for (const { spec, names } of entry.imports) {
    const to = resolveImport(ctx, at, spec);
    if (to.missing) return { problem: `it imports "${spec}", which does not resolve` };
    if (!names?.length) continue;
    if (to.file) {
      const exported = await exportsOf(ctx, to.file);
      const lost = exported && names.find((n) => !exported.has(n));
      if (lost) return { problem: lost === 'default' ? `"${spec}" has no default export` : `"${spec}" does not export "${lost}"` };
    } else if (to.pkg && to.whole) {
      for (const n of names) if (await packageLacks(to.pkg, n)) return { problem: `"${spec}" does not export "${n}"` };
    }
  }
  if (entry.directive === 'use client') return { mode: 'client' };

  // Follow the app's own modules down to the first "use client" or "use server"
  // file on each path: what is above that line runs wherever the page puts it.
  let server = entry.asyncComponent ? 'an async component' : /^(?:src\/)?app\/(?:.*\/)?(?:page|layout|template)\.\w+$/.test(file) ? 'a route file' : null;
  let browser = null;
  const seen = new Set([at]);
  const queue = [{ info: entry, from: at }];
  while (queue.length && seen.size < 300) {
    const { info, from } = queue.shift();
    for (const imported of info.imports || []) {
      const { spec } = imported;
      if (needsServer(spec)) server ||= `"${spec}"`;
      if (needsBrowser(imported)) browser ||= from === at ? 'hooks' : `hooks in ${path.relative(root, from).split(path.sep).join('/')}`;
      const { file: next } = resolveImport(ctx, from, spec);
      if (!next || seen.has(next) || !SCRIPT.test(next)) continue;
      seen.add(next);
      const child = await infoOf(root, next);
      if (!child || child.syntaxError || child.directive) continue;
      if (child.asyncComponent) server ||= `an async component in ${path.relative(root, next).split(path.sep).join('/')}`;
      queue.push({ info: child, from: next });
    }
  }
  if (server && browser) return { problem: `it uses ${browser}, which need "use client", together with ${server}, which only runs on the server` };
  return { mode: server ? 'server' : 'client' };
}
