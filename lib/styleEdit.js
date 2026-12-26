import { parse } from '@babel/parser';
import babelTraverse from '@babel/traverse';
import { COLOR_VALUE_RE, LENGTH_RE, NAMESPACE_PREFIX, PALETTE_RE, splitClass, tokensFromCss, utilityFor, variablesFromCss } from '../server/tokens.js';

/**
 * Restyling one element of a sketch by hand: reading its classes as design
 * decisions, offering the repo's tokens for each, and writing the choice into
 * the sketch's code. No model is involved, so it must never guess: an element
 * that can't be tied to exactly one place in the code is refused, and the
 * canvas offers a comment for the agent instead.
 */

const traverse = babelTraverse.default ?? babelTraverse;

/**
 * @typedef {'color' | 'radius' | 'shadow' | 'text' | 'font' | 'weight' | 'align' | 'spacing'} Kind
 * @typedef {{ name: string, value: string, kind: string }} Token
 * @typedef {{ tokens: Token[], variables: Map<string, string> }} Theme
 * @typedef {{ id: string, label: string, when: string, kind: Kind, property: string, class: string | null, value: string, isToken: boolean }} StyleRow
 * @typedef {{ utility: string, label: string, token: string | null, swatch: string | null }} Choice
 * @typedef {{ tagName: string, fullClasses: string, fullText: string, index: number, count: number }} Target
 */

/** @param {string} css The stylesheet previews are rendered with. */
export function readTheme(css) {
  return { tokens: tokensFromCss(css), variables: variablesFromCss(css) };
}

// ------------------------------------------------------ classes as decisions

const COLOR_WORDS = new Set(['white', 'black', 'transparent', 'current', 'inherit']);
const TEXT_STEPS = ['xs', 'sm', 'base', 'lg', 'xl', '2xl', '3xl', '4xl'];
const RADIUS_STEPS = ['none', 'sm', 'md', 'lg', 'xl', '2xl', 'full'];
const SHADOW_STEPS = ['none', 'sm', 'md', 'lg', 'xl'];
const SPACING_STEPS = ['0', '1', '2', '3', '4', '5', '6', '8', '10', '12', '16'];

const WEIGHT_STEPS = ['normal', 'medium', 'semibold', 'bold'];
const ALIGN_STEPS = ['left', 'center', 'right'];

const SIDES = { x: 'sides', y: 'top/bottom', t: 'top', b: 'bottom', l: 'left', r: 'right', s: 'start', e: 'end' };
const SPACING_LABELS = { gap: 'Space between', 'gap-x': 'Between, across', 'gap-y': 'Between, down', p: 'Space inside', m: 'Space around' };
for (const [side, words] of Object.entries(SIDES)) {
  SPACING_LABELS[`p${side}`] = `Inside, ${words}`;
  SPACING_LABELS[`m${side}`] = `Around, ${words}`;
}
SPACING_LABELS.mt = 'Space above';
SPACING_LABELS.mb = 'Space below';
const COLOR_LABELS = { bg: 'Background', text: 'Text colour', border: 'Outline' };
for (const [side, words] of Object.entries(SIDES)) COLOR_LABELS[`border-${side}`] = `Outline, ${words}`;

const suffixOf = (token) => (token.name.startsWith(NAMESPACE_PREFIX[token.kind]) ? token.name.slice(NAMESPACE_PREFIX[token.kind].length) : null);

/** Is `value` (the part after `bg-`) one of the repo's tokens of this kind? */
function namesToken(value, kind, theme) {
  const variable = /^(?:\[(?:color:)?(?:(?:rgb|hsl)a?\()?var\((--[\w-]+)\)\)?\]|\((--[\w-]+)\))$/.exec(value);
  return theme.tokens.some((t) => t.kind === kind && (variable ? t.name === (variable[1] ?? variable[2]) : suffixOf(t) === value));
}

/** What a utility decides (`bg-brand-500` → the background's colour), or null for one this panel has no say in. */
function decisionOf(utility, theme) {
  const arbitrary = (value) => /^\[.+\]$/.test(value) && value.slice(1, -1);
  let m;
  if ((m = /^(rounded(?:-(?:tl|tr|bl|br|ss|se|es|ee|t|b|l|r|s|e))?)(?:-(.+))?$/.exec(utility))) return { kind: 'radius', property: m[1], value: m[2] ?? '' };
  if ((m = /^shadow(?:-(.+))?$/.exec(utility))) {
    const value = m[1] ?? '';
    const isSize = !value || SHADOW_STEPS.includes(value) || ['2xl', 'inner', 'xs', '2xs'].includes(value) || namesToken(value, 'shadow', theme) || (arbitrary(value) && /\s|_/.test(value));
    return isSize ? { kind: 'shadow', property: 'shadow', value } : null;
  }
  if ((m = /^(bg|text|border(?:-[xytblrse])?)-(.+)$/.exec(utility))) {
    const [, property, value] = m;
    const literal = arbitrary(value);
    if (COLOR_WORDS.has(value) || PALETTE_RE.test(value) || (literal && COLOR_VALUE_RE.test(literal.replace(/_/g, ' '))) || namesToken(value, 'color', theme)) return { kind: 'color', property, value };
    if (property === 'text' && /^(left|center|right|justify|start|end)$/.test(value)) return { kind: 'align', property, value };
    if (property === 'text' && (TEXT_STEPS.includes(value) || /^[5-9]xl$/.test(value) || (literal && LENGTH_RE.test(literal)) || namesToken(value, 'text', theme))) return { kind: 'text', property, value };
    return null;
  }
  if ((m = /^font-(thin|extralight|light|normal|medium|semibold|bold|extrabold|black|\[\d+\])$/.exec(utility))) return { kind: 'weight', property: 'font', value: m[1] };
  if ((m = /^font-(.+)$/.exec(utility))) return ['sans', 'serif', 'mono'].includes(m[1]) || namesToken(m[1], 'font', theme) ? { kind: 'font', property: 'font', value: m[1] } : null;
  if ((m = /^((?:p|m)[xytblrse]?|gap(?:-[xy])?)-(.+)$/.exec(utility))) {
    const literal = arbitrary(m[2]);
    return /^(\d+(\.\d+)?|px|auto)$/.test(m[2]) || (literal && LENGTH_RE.test(literal)) || namesToken(m[2], 'spacing', theme) ? { kind: 'spacing', property: m[1], value: m[2] } : null;
  }
  return null;
}

const KIND_LABEL = { radius: 'Corners', shadow: 'Shadow', text: 'Text size', font: 'Font', weight: 'Weight', align: 'Align' };
const CORNERS = { t: 'top', b: 'bottom', l: 'left', r: 'right', s: 'start', e: 'end', tl: 'top left', tr: 'top right', bl: 'bottom left', br: 'bottom right', ss: 'top start', se: 'top end', es: 'bottom start', ee: 'bottom end' };

function labelFor({ kind, property }) {
  if (kind === 'color') return COLOR_LABELS[property];
  if (kind === 'spacing') return SPACING_LABELS[property];
  if (kind === 'radius' && property !== 'rounded') return `Corners, ${CORNERS[property.slice(8)]}`;
  return KIND_LABEL[kind];
}

const ORDER = ['color:bg', 'color:text', 'color:border', 'text:', 'weight:', 'align:', 'font:', 'radius:', 'shadow:', 'spacing:p', 'spacing:gap', 'spacing:m'];
const orderOf = (row) => ORDER.findIndex((start) => `${row.kind}:${row.property}`.startsWith(start));

/**
 * An element's classes as rows to change: one per decision it has made,
 * hover and breakpoint variants included, then the common ones it could make.
 * @param {string} classes
 * @param {Theme} theme
 * @returns {StyleRow[]}
 */
export function styleRows(classes, theme) {
  const list = classes.split(/\s+/).filter(Boolean);
  const rows = [];
  for (const cls of list) {
    const { variants, utility } = splitClass(cls);
    const decision = decisionOf(utility, theme);
    if (!decision) continue;
    const { kind, property, value } = decision;
    rows.push({ id: `${variants}${kind}:${property}`, label: labelFor(decision), when: variants, kind, property, class: cls, value: value || 'default', isToken: namesToken(value, kind, theme) });
  }
  const has = (kind, property) => rows.some((r) => r.class && r.id === `${kind}:${property}`);
  const missing = (kind, property) => {
    if (!has(kind, property)) rows.push({ id: `${kind}:${property}`, label: labelFor({ kind, property }), when: '', kind, property, class: null, value: '', isToken: false });
  };
  missing('color', 'bg');
  missing('color', 'text');
  if (list.some((c) => /^border(-[xytblrse])?(-\d+)?$/.test(c)) && !rows.some((r) => r.kind === 'color' && r.property.startsWith('border'))) missing('color', 'border');
  if (!rows.some((r) => !r.when && r.kind === 'radius')) missing('radius', 'rounded');
  missing('shadow', 'shadow');
  missing('text', 'text');
  missing('weight', 'font');
  missing('align', 'text');
  if (!rows.some((r) => !r.when && /^p[xytblrse]?$/.test(r.property))) missing('spacing', 'p');
  if (list.some((c) => /^(inline-)?(flex|grid)$/.test(c)) && !rows.some((r) => !r.when && r.property.startsWith('gap'))) missing('spacing', 'gap');
  // Array.prototype.sort is stable, so rows of one kind stay in the order they were written.
  return rows.sort((a, b) => orderOf(a) - orderOf(b));
}

// ------------------------------------------------------------------ choices

/** A CSS value with its `var()`s followed, or null when one leads nowhere. */
export function resolveValue(value, variables, depth = 0) {
  if (depth > 8) return null;
  let failed = false;
  const out = value.replace(/var\(\s*(--[\w-]+)\s*(?:,\s*([^()]+))?\)/g, (_, name, fallback) => {
    const next = variables.has(name) ? resolveValue(variables.get(name), variables, depth + 1) : fallback?.trim();
    if (next == null) failed = true;
    return next ?? '';
  });
  return failed ? null : out;
}

// `37 99 235` or `222 47% 11%`: the channels alone, for `rgb(var(--x))` and `hsl(var(--x))`.
const BARE_CHANNELS = /^\d{1,3}(\.\d+)?\s+\d{1,3}(\.\d+)?%?\s+\d{1,3}(\.\d+)?%?$/;
const channelsAs = (value, inner) => `${value.includes('%') ? 'hsl' : 'rgb'}(${inner})`;

/** A colour the canvas can paint, or null. Only colour syntax passes: the value comes from a stylesheet. */
function swatchOf(value, variables) {
  const resolved = resolveValue(value, variables);
  if (!resolved) return null;
  if (BARE_CHANNELS.test(resolved)) return channelsAs(resolved, resolved);
  return COLOR_VALUE_RE.test(resolved) || /^(color-mix\([\w\s%.,#()/-]+\)|[a-z]+)$/i.test(resolved) ? resolved : null;
}

/**
 * What a row can be changed to: the repo's own tokens first. Tailwind's steps
 * are offered where the repo has none of that kind, and always for spacing,
 * whose steps are multiples of the repo's own `--spacing`. A colour is only
 * ever a token.
 * @param {Pick<StyleRow, 'kind' | 'property'>} row
 * @param {Theme} theme
 * @returns {Choice[]}
 */
export function choicesFor({ kind, property }, theme) {
  const ofKind = theme.tokens.filter((t) => t.kind === kind && !(suffixOf(t) ?? '').includes('--') && !t.name.startsWith('--font-weight-'));
  // shadcn's `--primary` is the value behind `--color-primary`: one choice, not two.
  const behind = new Set(ofKind.filter((t) => suffixOf(t) !== null).flatMap((t) => [...t.value.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1])));
  const choices = ofKind
    .filter((t) => suffixOf(t) !== null || !behind.has(t.name))
    .map((t) => {
      const suffix = suffixOf(t);
      const channels = suffix === null && BARE_CHANNELS.test(t.value);
      // A corner's radius keeps its corner: `rounded-t-card`, not `rounded-card`.
      const utility = suffix !== null ? `${property}-${suffix}` : channels ? `${property}-[${channelsAs(t.value, `var(${t.name})`)}]` : utilityFor(t)(property);
      return { utility, label: suffix ?? t.name.slice(2), token: t.name, swatch: kind === 'color' ? swatchOf(t.value, theme.variables) : null };
    });
  const steps = { radius: RADIUS_STEPS, shadow: SHADOW_STEPS, text: TEXT_STEPS, font: ['sans', 'serif', 'mono'], weight: WEIGHT_STEPS, align: ALIGN_STEPS, spacing: SPACING_STEPS }[kind];
  if (steps && (!choices.length || kind === 'spacing')) {
    choices.push(...steps.map((step) => ({ utility: `${property}-${step}`, label: step, token: null, swatch: null })));
  }
  return choices;
}

/** The class a choice becomes on this row: its variants, `!` and opacity stay. */
export function classFor(row, choice) {
  if (!row.class) return choice.utility;
  const { variants, important, opacity } = splitClass(row.class);
  return `${variants}${important}${choice.utility}${row.kind === 'color' ? opacity : ''}`;
}

/** The element's classes once `from` has become `to` (null: added, or taken off). */
export function replaceClass(classes, from, to) {
  const list = classes.split(/\s+/).filter(Boolean);
  if (from === null) return [...list, to].join(' ');
  return list.map((c) => (c === from ? to : c)).filter(Boolean).join(' ');
}

/**
 * Every class to change for one choice. A hover or press colour written as the
 * same colour goes along (`bg-primary hover:bg-primary/90`): left behind, the
 * element would turn back to the old one under the pointer. So does the text
 * made for a background (`bg-primary text-primary-foreground`), where the repo
 * has one for the new background: the old one may not be readable on it.
 * @param {StyleRow[]} rows
 * @param {StyleRow} row
 * @param {string | null} to
 * @param {Theme} theme
 * @returns {[string | null, string | null][]}
 */
export function editsFor(rows, row, to, theme) {
  /** @type {[string | null, string | null][]} */
  const edits = [[row.class, to]];
  if (row.kind !== 'color' || row.when || !row.class || !to) return edits;
  const { utility } = splitClass(row.class);
  for (const other of rows) {
    if (!other.class || !/^(hover|active|focus|focus-visible):$/.test(other.when) || splitClass(other.class).utility !== utility) continue;
    edits.push([other.class, classFor(other, { utility: splitClass(to).utility })]);
  }
  if (row.property === 'bg') {
    const textOn = (bg) => `text-${bg === 'bg-background' ? '' : `${bg.slice(3)}-`}foreground`;
    const next = textOn(splitClass(to).utility);
    const text = rows.find((r) => r.kind === 'color' && r.property === 'text' && !r.when && r.class && splitClass(r.class).utility === textOn(utility));
    if (text && namesToken(next.slice(5), 'color', theme)) edits.push([text.class, classFor(text, { utility: next })]);
  }
  return edits;
}

// ------------------------------------------------------- the element's code

const parseSketch = (code) => parse(code, { sourceType: 'module', plugins: ['jsx', 'typescript', 'decorators-legacy'] });
const attribute = (opening, name) => opening.attributes.find((a) => a.type === 'JSXAttribute' && a.name.name === name);

/**
 * The string literals a className is put together from. `sure`: always on the
 * element. `open`: something else, which the code here can't tell, is in there
 * too.
 */
function classParts(opening) {
  const parts = [];
  let open = opening.attributes.some((a) => a.type === 'JSXSpreadAttribute');
  const add = (start, end, text, sure) => parts.push({ start, end, text, sure });
  const visit = (node, sure) => {
    if (!node) return;
    switch (node.type) {
      case 'StringLiteral':
        // Inside the quotes, as written.
        add(node.start + 1, node.end - 1, node.value, sure);
        return;
      case 'TemplateLiteral':
        node.quasis.forEach((q, i) => {
          // `bg-${tone}-500`: the ends that touch a hole are pieces of a class.
          let text = q.value.raw;
          if (i > 0) text = text.replace(/^\S+/, () => { open = true; return ''; });
          if (i < node.quasis.length - 1) text = text.replace(/\S+$/, () => { open = true; return ''; });
          add(q.start, q.end, text, sure);
        });
        node.expressions.forEach((e) => visit(e, sure));
        return;
      case 'ConditionalExpression':
        visit(node.consequent, false);
        visit(node.alternate, false);
        return;
      case 'LogicalExpression':
        if (node.operator !== '&&') visit(node.left, false);
        visit(node.right, false);
        return;
      case 'CallExpression':
        // cn(), clsx(), twMerge(): the last may drop classes, so none is sure.
        if (node.callee.type === 'MemberExpression') visit(node.callee.object, false);
        node.arguments.forEach((a) => visit(a, false));
        return;
      case 'ArrayExpression':
        node.elements.forEach((e) => visit(e, false));
        return;
      case 'ObjectExpression':
        for (const p of node.properties) {
          if (p.type === 'ObjectProperty' && p.key.type === 'StringLiteral') visit(p.key, false);
          else if (p.type !== 'ObjectProperty' || p.computed || p.key.type !== 'Identifier') open = true;
          else add(p.key.start, p.key.end, p.key.name, false);
        }
        return;
      case 'TSAsExpression':
      case 'TSNonNullExpression':
      case 'ParenthesizedExpression':
        visit(node.expression, sure);
        return;
      case 'NullLiteral':
      case 'BooleanLiteral':
        return;
      default:
        if (!(node.type === 'Identifier' && node.name === 'undefined')) open = true;
    }
  };
  const value = attribute(opening, 'className')?.value;
  visit(value?.type === 'JSXExpressionContainer' ? value.expression : value, true);
  return { parts, open };
}

const words = (text) => text.split(/\s+/).filter(Boolean);
const oneLine = (text) => text.replace(/\s+/g, ' ').trim();

/** Does the code use this function itself, as a component or a call? The sketch's own root it doesn't. */
function isUsed(owner, code) {
  const name = owner?.node.id?.name ?? owner?.findParent((p) => p.isVariableDeclarator())?.node.id.name;
  return !!name && new RegExp(`<${name}\\b|(?<!function\\s+)(?<![\\w$.])${name}\\(`).test(code);
}

/**
 * Where in the sketch's code an element of its preview is written: the offset
 * of its opening tag, or why that can't be told.
 *
 * The tag and classes have to fit, and the text where the code spells it out.
 * When several places still fit, the preview's order settles it, but only
 * where the code's order is certain to be the same: one piece of JSX, nothing
 * repeated, conditional or handed over as a prop.
 * @param {string} code
 * @param {Target} target
 * @returns {{ start: number } | { reason: 'unreadable' | 'elsewhere' | 'ambiguous' }}
 */
export function locateElement(code, target) {
  let ast;
  try {
    ast = parseSketch(code);
  } catch {
    return { reason: 'unreadable' };
  }
  const onElement = new Set(words(target.fullClasses));
  const found = [];
  // Everything in the code that draws this tag with these classes, whatever its text.
  let places = 0;
  let repeats = false;
  traverse(ast, {
    JSXOpeningElement(path) {
      const { node } = path;
      if (node.name.type !== 'JSXIdentifier' || node.name.name !== target.tagName) return;
      const { parts, open } = classParts(node);
      const known = new Set(parts.flatMap((p) => words(p.text)));
      if (parts.some((p) => p.sure && words(p.text).some((c) => !onElement.has(c)))) return;
      if (!open && [...onElement].some((c) => !known.has(c))) return;
      // With a part the code can't tell, at least something has to be recognised.
      if (open && ![...onElement].some((c) => known.has(c))) return;
      const owner = path.getFunctionParent();
      const inCall = !!path.findParent((p) => p.isCallExpression() && !/^(memo|forwardRef)$/.test(p.node.callee.property?.name ?? p.node.callee.name));
      const conditional = !!path.findParent((p) => p.isConditionalExpression() || p.isLogicalExpression() || p.isIfStatement());
      const inProp = !!path.findParent((p) => p.isJSXAttribute());
      // The outermost JSX around it: two trees may be put on the page in either order.
      const tree = path.getAncestry().filter((p) => p.isJSXElement() || p.isJSXFragment()).at(-1)?.node;
      places += 1;
      repeats ||= inCall || isUsed(owner, code);
      const children = path.parent.children;
      if (children.length && children.every((c) => c.type === 'JSXText') && oneLine(children.map((c) => c.value).join('')) !== oneLine(target.fullText)) return;
      // Text beside other children has to be there too.
      const shown = oneLine(target.fullText);
      if (children.some((c) => c.type === 'JSXText' && !shown.includes(oneLine(c.value)))) return;
      const varies = inCall || conditional || inProp;
      found.push({ start: node.start, tree, varies });
    },
  });
  if (!found.length) return { reason: 'elsewhere' };
  // More of them drawn than the code accounts for: something else (an imported
  // component) draws the rest, and the click may have been on one of those.
  if (!repeats && places < target.count) return { reason: 'ambiguous' };
  if (found.length === 1) return { start: found[0].start };
  const inOrder = found.length === target.count && found.every((f) => !f.varies && f.tree === found[0].tree);
  return inOrder && found[target.index] ? { start: found[target.index].start } : { reason: 'ambiguous' };
}

/**
 * The sketch's code with one class of one element changed, everything else
 * left as written. `from` null adds `to`; `to` null takes `from` off. Null when
 * the class isn't written out on that element.
 * @param {string} code
 * @param {number} start The opening tag's offset, from locateElement.
 * @param {string | null} from
 * @param {string | null} to
 * @returns {string | null}
 */
export function editClass(code, start, from, to) {
  let opening = null;
  try {
    traverse(parseSketch(code), {
      JSXOpeningElement(path) {
        if (path.node.start !== start) return;
        opening = path.node;
        path.stop();
      },
    });
  } catch {
    return null;
  }
  if (!opening) return null;
  const splice = (at, end, text) => code.slice(0, at) + text + code.slice(end);

  const { parts } = classParts(opening);
  if (from === null) {
    if (!to) return null;
    const attr = attribute(opening, 'className');
    // No className yet, but one may come in through `{...props}`: which wins depends on the order.
    if (!attr) return opening.attributes.some((a) => a.type === 'JSXSpreadAttribute') ? null : splice(opening.name.end, opening.name.end, ` className="${to}"`);
    const expression = attr.value?.type === 'JSXExpressionContainer' ? attr.value.expression : null;
    // Into the string that is always there: the whole className, or the first one handed to cn().
    const first = parts.find((p) => p.sure) ?? (expression?.type === 'CallExpression' && expression.arguments[0]?.type === 'StringLiteral' ? parts[0] : null);
    if (!first) return null;
    const written = code.slice(first.start, first.end);
    const text = written.replace(/^(\s*)/, `$1${to}${written.trim() ? ' ' : ''}`);
    return splice(first.start, first.end, text);
  }
  let out = code;
  let changed = false;
  // From the end, so the earlier offsets still hold.
  for (const part of [...parts].sort((a, b) => b.start - a.start)) {
    const written = code.slice(part.start, part.end);
    const pieces = written.split(/(\s+)/);
    if (!pieces.includes(from)) continue;
    // `loading: …` in clsx({ loading }) is an object key, not a string to write a class into.
    if (!/["'`}]/.test(code[part.start - 1])) return null;
    changed = true;
    let text = pieces.map((piece) => (piece === from ? (to ?? '\0') : piece)).join('');
    text = text.replace(/\0\s+|\s*\0/g, '');
    out = out.slice(0, part.start) + text + out.slice(part.end);
  }
  return changed ? out : null;
}
