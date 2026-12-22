import { existsSync } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { badRequest } from './errors.js';
import { SKETCH_MARKER } from './export.js';
import { GENERATED_HEADER } from './harnessCore.js';
// Shared with the theme reader and the hosted canvas (see themeParse.js).
import { IGNORED_DIRS } from './themeParse.js';

/**
 * Scans the host repository for real UI components so Klose can search them and
 * the coding agent can reuse what already exists instead of re-sketching it.
 *
 * This is a deliberately lightweight, dependency-free heuristic scanner (Klose
 * ships zero runtime deps) — it reads source text and pattern-matches exported
 * component declarations, their props, and a leading doc comment. It is not a
 * full TypeScript parser; it aims to be resilient and useful, not exhaustive.
 */

export { IGNORED_DIRS };

const SOURCE_EXTS = new Set(['.tsx', '.jsx']);
const MAX_FILE_BYTES = 256 * 1024;
const MAX_FILES = 6000;
const CACHE_TTL_MS = 4000;

// export default function Name(   |   export function Name(
const RE_FUNC = /^\s*export\s+(default\s+)?(?:async\s+)?function\s+([A-Z][A-Za-z0-9_]*)\s*[<(]/;
// export const Name = ...   |   export const Name: React.FC = ...
const RE_CONST = /^\s*export\s+const\s+([A-Z][A-Za-z0-9_]*)\s*[:=]/;
// export default class Name  |  export class Name
const RE_CLASS = /^\s*export\s+(default\s+)?class\s+([A-Z][A-Za-z0-9_]*)([^{]*)/;
// export default Name;   (default export of an identifier declared elsewhere)
const RE_DEFAULT_IDENT = /^\s*export\s+default\s+([A-Z][A-Za-z0-9_]*)\s*;?\s*$/;

// export { Button, buttonVariants }   |   export { Root as Dialog }
// shadcn/ui writes every component this way. With a `from` it only passes on
// another file's component, which is indexed where it lives.
const RE_EXPORT_LIST = /^[ \t]*export\s*\{([^}]*)\}(?!\s*from\b)/gm;

// DRAFT_PIN_ID: a constant. FAQ and QRCode are left alone, they may be components.
const RE_CONSTANT_NAME = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/;
// Values nothing can render: a number, a string, a list, a plain object, a
// regular expression, `new X()`, a context. Whatever else a const is set to
// (an arrow function, memo(), forwardRef(), styled.div, an alias) may be one.
const RE_PLAIN_VALUE = /^(?:[-+]?[\d.]|["'`[{/]|(?:new|true|false|null|undefined|typeof|void)\b|(?:React\.)?createContext\b|(?:Symbol|Number|String|Boolean|BigInt|process\.env|Object\.(?:freeze|keys|entries|values|fromEntries))\b)/;

/** What an exported const is set to, from its declaration's position in the source, past any type annotation. */
function initializerAt(source, from) {
  let depth = 0;
  for (let i = from; i < Math.min(source.length, from + 4000); i++) {
    const ch = source[i];
    if ('({[<'.includes(ch)) depth++;
    else if (')}]'.includes(ch) || (ch === '>' && source[i - 1] !== '=')) depth--;
    else if (ch === '=' && source[i + 1] !== '>' && depth === 0) {
      return source.slice(i + 1, i + 400).replace(/^(?:\s|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)+/, '');
    }
  }
  return '';
}

function looksLikeComponentFile(source) {
  // Cheap JSX/React signal so we skip plain .ts utilities that happen to be .tsx.
  return /<[A-Za-z][\s\S]*?>/.test(source) || /from\s+['"]react['"]/.test(source) || /React\./.test(source);
}

// The modules the preview sandbox can load (preview-runtime.tsx).
const SANDBOX_MODULES = new Set(['react', 'lucide-react', 'recharts']);

// A component is "previewable" in Klose's isolated sandbox only if everything
// it imports resolves there: no repo-local modules, by path or by alias
// (`@/lib/utils`), and no other packages. Type-only imports are compiled away.
function needsTheApp(source) {
  const imports = source.matchAll(/^[ \t]*(?:import|export)\s+(?!type\b)(?:[^'";]*?\bfrom\s*)?['"]([^'"\n]+)['"]|\b(?:import|require)\s*\(\s*['"]([^'"\n]+)['"]/gm);
  for (const m of imports) if (!SANDBOX_MODULES.has(m[1] ?? m[2])) return true;
  return false;
}

/** Best-effort git identity for the scanned repo — dependency-free, from .git/. */
async function repoInfo(root) {
  const folder = path.basename(root);
  let branch = null;
  let remote = null;
  try {
    const head = await readFile(path.join(root, '.git', 'HEAD'), 'utf-8');
    const m = head.match(/ref:\s*refs\/heads\/(.+)/);
    branch = m ? m[1].trim() : head.trim().slice(0, 12);
  } catch { /* not a git repo */ }
  try {
    const cfg = await readFile(path.join(root, '.git', 'config'), 'utf-8');
    const m = cfg.match(/url\s*=\s*(.+)/);
    if (m) remote = m[1].trim();
  } catch { /* no remote */ }
  let name = folder;
  if (remote) {
    const rm = remote.match(/[/:]([^/\s]+\/[^/\s]+?)(?:\.git)?$/);
    if (rm) name = rm[1];
  }
  return { name, folder, root, branch, remote, isGit: branch !== null };
}

/** Collect a JSDoc block or run of // comments immediately above line index `i`. */
function commentAbove(lines, i) {
  let j = i - 1;
  // skip blank lines and decorators directly above
  while (j >= 0 && lines[j].trim() === '') j--;
  if (j < 0) return '';

  const collected = [];
  if (lines[j].trim().endsWith('*/')) {
    // walk up to the opening /**
    const block = [];
    while (j >= 0) {
      block.unshift(lines[j]);
      if (lines[j].trim().startsWith('/*')) break;
      j--;
    }
    for (const raw of block) {
      const t = raw.trim().replace(/^\/\*+/, '').replace(/\*+\/$/, '').replace(/^\*\s?/, '').trim();
      if (t) collected.push(t);
    }
  } else if (lines[j].trim().startsWith('//')) {
    while (j >= 0 && lines[j].trim().startsWith('//')) {
      collected.unshift(lines[j].trim().replace(/^\/\/\s?/, ''));
      j--;
    }
  }
  return collected.join(' ').replace(/\s+/g, ' ').trim().slice(0, 300);
}

const MAX_PROPS = 16;

/** The source as tokens, comments dropped, and the same text with its string literals blanked out. */
function tokenize(source) {
  // Tokenize strings before comments so URLs and punctuation inside literals survive.
  const tokens = [];
  const lexer = /"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|`(?:\\[\s\S]|[^`\\])*`|\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|=>|\r?\n|[^\S\r\n]+|[A-Za-z_$][\w$]*|[^\s]/g;
  for (const match of source.matchAll(lexer)) {
    const value = match[0];
    if (value.startsWith('//')) continue;
    if (value.startsWith('/*')) { tokens.push(' '); continue; }
    tokens.push(value);
  }
  // Mask literals only when locating declarations, preventing comment/string decoys.
  const searchable = tokens.map(t => /^["'`]/.test(t) ? ' '.repeat(t.length) : t).join('');
  return { tokens, searchable };
}

/** Where the bracket opened at `open` closes, or -1. Arrows are not closing angle brackets. */
function closingBracket(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if ('({[<'.includes(text[i])) depth++;
    else if (')}]'.includes(text[i]) || (text[i] === '>' && text[i - 1] !== '=')) {
      if (--depth === 0) return i;
    }
  }
  return -1;
}

/**
 * The type a component's props are written with when it has no `NameProps`:
 * `function Button({ … }: React.ComponentProps<"button"> & { asChild?: boolean })`,
 * or the second type argument of `React.forwardRef<HTMLButtonElement, …>`.
 * Returns its [start, end) in `text`, or null.
 */
function inlinePropsType(text, name) {
  const at = new RegExp(`\\b(?:function\\s+${name}\\s*|const\\s+${name}\\s*=\\s*(?:(?:React\\.)?memo\\s*\\(\\s*)?(?:(?:React\\.)?forwardRef\\s*(?=<)|(?:async\\s*)?(?=\\()))`).exec(text);
  if (!at) return null;
  const open = at.index + at[0].length;
  const close = '(<'.includes(text[open]) ? closingBracket(text, open) : -1;
  if (close < 0) return null;
  // Past the first parameter's pattern (or the first type argument), at depth one.
  const separator = text[open] === '<' ? ',' : ':';
  for (let i = open + 1; i < close; i++) {
    if ('({[<'.includes(text[i])) {
      i = closingBracket(text, i);
      if (i < 0) return null;
    } else if (text[i] === separator) return [i + 1, close];
  }
  return null;
}

/** The variants of a `cva()` call as props: `variant?: 'default' | 'outline'`. */
function variantProps(source, text, cvaName) {
  const call = new RegExp(`\\b(?:const|let|var)\\s+${cvaName}\\s*=\\s*cva\\s*\\(`).exec(text);
  if (!call) return [];
  const callOpen = call.index + call[0].length - 1;
  const callEnd = closingBracket(text, callOpen);
  const variants = /\bvariants\s*:\s*\{/g;
  variants.lastIndex = callOpen;
  const block = variants.exec(text);
  if (!block || block.index > callEnd) return [];
  const keysOf = (open) => {
    const end = closingBracket(text, open);
    const keys = [];
    for (let i = open + 1; i < end; i++) {
      // A key is a name, or a quoted one, which is blank in `text`.
      const key = /^\s*(?:([A-Za-z_$][\w$]*|\d+)|['"]([^'"\n]+)['"])\s*:\s*/.exec(source.slice(i, end));
      if (!key) break;
      const value = i + key[0].length;
      keys.push({ key: key[1] ?? key[2], value });
      // On to the comma that ends this value.
      for (i = value; i < end && text[i] !== ','; i++) if ('({['.includes(text[i])) i = closingBracket(text, i);
    }
    return keys;
  };
  return keysOf(block.index + block[0].length - 1)
    .filter(({ value }) => text[value] === '{')
    .map(({ key, value }) => {
      const options = keysOf(value).map((o) => o.key);
      const isFlag = options.length > 0 && options.every((o) => o === 'true' || o === 'false');
      return { name: key, optional: true, type: isFlag ? 'boolean' : options.map((o) => `'${o}'`).join(' | ').slice(0, 160) };
    });
}

/** Read direct property signatures without treating nested type punctuation as separators.
 * Still a heuristic: inherited/mapped props and imported type definitions are not resolved.
 */
function extractProps(source, name) {
  const { tokens, searchable } = tokenize(source);
  const clean = tokens.join('');
  const declaration = new RegExp(`\\b(?:interface\\s+${name}Props\\s*(?:extends[^{}]+)?|type\\s+${name}Props\\s*=\\s*)\\{`).exec(searchable);
  const inline = declaration ? null : inlinePropsType(searchable, name);
  const props = [];
  const add = (found) => {
    for (const p of found) if (props.length < MAX_PROPS && !props.some((q) => q.name === p.name)) props.push(p);
  };
  // `VariantProps<typeof buttonVariants>`, in the props type itself or in what NameProps extends.
  const typeText = declaration ? declaration[0] : inline ? searchable.slice(...inline) : '';
  for (const m of typeText.matchAll(/\bVariantProps\s*<\s*typeof\s+([\w$]+)\s*>/g)) add(variantProps(clean, searchable, m[1]));
  if (declaration) add(membersFrom(tokens, declaration.index + declaration[0].length));
  else if (inline) {
    // Only the object types written out at the top level; what a generic wraps is not a prop.
    for (let i = inline[0]; i < inline[1]; i++) {
      if (searchable[i] === '{') add(membersFrom(tokens, i + 1));
      if ('({[<'.includes(searchable[i])) i = closingBracket(searchable, i);
      if (i < 0) break;
    }
  }
  return props;
}

/** The members of the object type whose body starts at `start`, an offset into the joined tokens. */
function membersFrom(tokens, start) {
  let offset = 0;
  let index = 0;
  while (index < tokens.length && offset < start) offset += tokens[index++].length;
  const props = [];
  const stack = [];
  let member = '';
  const append = () => {
    const match = member.trim().match(/^(?:readonly\s+)?([A-Za-z_$][\w$]*)\s*(\?)?\s*:\s*([\s\S]+)$/);
    if (match && props.length < MAX_PROPS) {
      props.push({ name: match[1], optional: !!match[2], type: match[3].trim().replace(/\s+/g, ' ').slice(0, 80) });
    }
    member = '';
  };
  const closers = { '{': '}', '(': ')', '[': ']', '<': '>' };
  for (; index < tokens.length; index++) {
    const token = tokens[index];
    if (!stack.length) {
      if (token === '}') { append(); return props; }
      if (token === ';' || token === ',') { append(); continue; }
      // Newlines separate semicolon-free members, but may also continue a union/type.
      if (/\n/.test(token) && /^(?:\s*)(?:readonly\s+)?[A-Za-z_$][\w$]*\s*\??\s*:/.test(tokens.slice(index + 1, index + 20).join(''))) {
        append();
        continue;
      }
    }
    if (Object.hasOwn(closers, token)) stack.push(closers[token]);
    else if (token === stack.at(-1)) stack.pop();
    member += token;
  }
  // An unterminated declaration should not borrow props from unrelated source.
  return [];
}

function categoryFor(relPath) {
  const segs = relPath.split(path.sep).slice(0, -1);
  const anchor = segs.findIndex((s) => /^(components?|ui|design-system|widgets|elements)$/i.test(s));
  if (anchor !== -1 && segs[anchor + 1]) return segs[anchor + 1];
  if (anchor !== -1) return segs[anchor];
  return segs[segs.length - 1] || 'root';
}

function parseFile(relPath, source) {
  // A sketch saved into the repo by `klose project export` is a picture of a
  // component, not one the app can import — listing it would invite reuse.
  // The same goes for the files the component harness writes.
  if (source.slice(0, 400).includes(SKETCH_MARKER) || source.startsWith(GENERATED_HEADER)) return [];
  if (!looksLikeComponentFile(source)) return [];
  const lines = source.split('\n');
  const found = new Map(); // name -> component
  const importPath = relPath.replace(/\.(tsx|jsx)$/, '');
  const previewable = !needsTheApp(source);

  /** Record that line `i` exports `name`, declared in the file as `local`. */
  const add = (name, i, isDefault, local = name) => {
    const existing = found.get(name);
    const description = commentAbove(lines, i);
    if (existing) {
      existing.isDefaultExport = existing.isDefaultExport || isDefault;
      existing.isNamedExport = existing.isNamedExport || !isDefault;
      if (!existing.description && description) existing.description = description;
      return;
    }
    found.set(name, {
      id: `${relPath}#${name}`,
      name,
      file: relPath,
      importPath,
      line: i + 1,
      isDefaultExport: isDefault,
      isNamedExport: !isDefault,
      description,
      props: extractProps(source, local),
      category: categoryFor(relPath),
      previewable,
    });
  };
  // Whether a const at `at` is set to something that may render.
  const mayRender = (name, at) => !RE_CONSTANT_NAME.test(name) && !RE_PLAIN_VALUE.test(initializerAt(source, at));
  // A class is a component when it extends one; an error or a store is not.
  const extendsComponent = (heritage) => /\bextends\s+[\w$.]*Component\b/.test(heritage);

  let offset = 0;
  lines.forEach((line, i) => {
    const start = offset;
    offset += line.length + 1;
    let m;
    if ((m = line.match(RE_FUNC))) add(m[2], i, !!m[1]);
    else if ((m = line.match(RE_CONST))) {
      if (mayRender(m[1], start + m[0].length - 1)) add(m[1], i, false);
    } else if ((m = line.match(RE_CLASS))) {
      if (extendsComponent(m[3])) add(m[2], i, !!m[1]);
    } else if ((m = line.match(RE_DEFAULT_IDENT))) add(m[1], i, true);
  });

  for (const list of source.matchAll(RE_EXPORT_LIST)) {
    for (const entry of list[1].replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '').split(',')) {
      // `type ButtonProps` has no match here: it is not a value.
      const [, local, exported = local] = /^\s*([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?\s*$/.exec(entry) ?? [];
      const name = exported === 'default' ? local : exported;
      if (!name || !/^[A-Z]/.test(name)) continue;
      // Listed at its declaration, where its comment and its code are. None in
      // this file means it was imported: a barrel, not a component of its own.
      const at = new RegExp(`^[ \\t]*(?:export\\s+)?(?:(?:async\\s+)?function\\s+${local}\\s*[<(]|(const|let|var)\\s+${local}\\s*[:=]|(class)\\s+${local}\\b([^{]*))`, 'm').exec(source);
      if (!at) continue;
      if (at[1] && !mayRender(name, at.index + at[0].length - 1)) continue;
      if (at[2] && !extendsComponent(at[3])) continue;
      add(name, source.slice(0, at.index).split('\n').length - 1, exported === 'default', local);
    }
  }

  return [...found.values()];
}

async function walk(dir, root, out) {
  if (out.count >= MAX_FILES) return;
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (out.count >= MAX_FILES) return;
    if (entry.name.startsWith('.') && entry.name !== '.') {
      if (IGNORED_DIRS.has(entry.name)) continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (IGNORED_DIRS.has(entry.name)) continue;
      // A folder with its own .git is another repo or a worktree of this one:
      // its components belong to it, and listing them here doubles the index.
      if (existsSync(path.join(full, '.git'))) continue;
      await walk(full, root, out);
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name);
      if (!SOURCE_EXTS.has(ext)) continue;
      if (/\.(test|spec|stories|d)\.[jt]sx?$/.test(entry.name)) continue;
      out.count++;
      try {
        const s = await stat(full);
        if (s.size > MAX_FILE_BYTES) continue;
        const source = await readFile(full, 'utf-8');
        const rel = path.relative(root, full);
        for (const comp of parseFile(rel, source)) {
          comp.loc = source.split('\n').length;
          out.components.push(comp);
        }
      } catch {
        // unreadable file — skip
      }
    }
  }
}

const cache = new Map(); // root -> { at, data }

/**
 * Scan `cwd` for components. Results are cached briefly so repeated UI/CLI calls
 * don't re-walk the tree; pass { force: true } to bypass the cache.
 */
export async function scanComponents(cwd = process.cwd(), { force = false } = {}) {
  const cached = cache.get(cwd);
  if (!force && cached && Date.now() - cached.at < CACHE_TTL_MS) {
    return cached.data;
  }
  const out = { count: 0, components: [] };
  const [, repo] = await Promise.all([walk(cwd, cwd, out), repoInfo(cwd)]);
  out.components.sort((a, b) => a.name.localeCompare(b.name) || a.file.localeCompare(b.file));
  const data = {
    root: cwd,
    repo,
    scannedAt: new Date().toISOString(),
    filesScanned: out.count,
    truncated: out.count >= MAX_FILES,
    count: out.components.length,
    components: out.components,
  };
  cache.set(cwd, { at: Date.now(), data });
  return data;
}

/** Simple substring match across the fields a user/agent would search by. */
export function filterComponents(components, query) {
  const q = (query || '').trim().toLowerCase();
  if (!q) return components;
  const terms = q.split(/\s+/);
  return components.filter((c) => {
    const hay = `${c.name} ${c.file} ${c.category} ${c.description} ${c.props.map((p) => p.name).join(' ')}`.toLowerCase();
    return terms.every((t) => hay.includes(t));
  });
}

/**
 * Read a single component file's source for the detail view. `relFile` is
 * validated to stay inside `cwd` and to be a scannable source file.
 */
export async function readComponentSource(cwd, relFile) {
  const resolved = path.resolve(cwd, relFile);
  const rootWithSep = cwd.endsWith(path.sep) ? cwd : cwd + path.sep;
  if (resolved !== cwd && !resolved.startsWith(rootWithSep)) {
    throw badRequest('Path escapes project root', 'PATH_ESCAPES_ROOT');
  }
  const ext = path.extname(resolved);
  if (!SOURCE_EXTS.has(ext) && ext !== '.ts' && ext !== '.js') {
    throw badRequest('Not a source file', 'NOT_A_SOURCE_FILE');
  }
  const source = await readFile(resolved, 'utf-8');
  return { file: relFile, source };
}
