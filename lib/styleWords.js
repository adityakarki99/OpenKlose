import { splitClass } from '../server/tokens.js';
import { classFor, resolveValue } from './styleEdit.js';

/**
 * The style panel in the words and shapes people use for a design, not the
 * ones its code is written in: what an element is, what a colour is for, and
 * sizes as a line from less to more. Pure, so it can be tested without a browser.
 *
 * @typedef {import('./styleEdit.js').StyleRow} StyleRow
 * @typedef {import('./styleEdit.js').Choice} Choice
 * @typedef {import('./styleEdit.js').Theme} Theme
 * @typedef {{ color: string, background: string, border: string, size: string, weight: string, align: string }} Look
 * @typedef {{ to: string | null, name: string, size: number | null }} Stop
 */

const sentence = (text) => text.charAt(0).toUpperCase() + text.slice(1);
const plain = (label) => sentence(label.replace(/[-_]+/g, ' ').trim());

// ------------------------------------------------------------------ elements

const TAGS = {
  button: 'Button', a: 'Link', p: 'Text', span: 'Text', strong: 'Text', em: 'Text', small: 'Text', label: 'Label', img: 'Picture', svg: 'Icon', path: 'Icon',
  input: 'Field', textarea: 'Field', select: 'Field', ul: 'List', ol: 'List', li: 'List item', section: 'Section', article: 'Section',
  aside: 'Side panel', header: 'Header', footer: 'Footer', nav: 'Menu', main: 'Page', form: 'Form', table: 'Table', tr: 'Table row', td: 'Table cell', th: 'Table heading',
};
const HOLDS_WORDS = /^(button|a|p|span|strong|em|small|label|h[1-6]|li|td|th|input|textarea|select|code|time|b|i|dt|dd|figcaption|blockquote)$/;
const FILLED = /^(button|input|textarea|select)$/;

/** What a person would call this element. */
export function elementName({ tagName, fullClasses = '' }) {
  if (/^h[1-6]$/.test(tagName)) return 'Heading';
  if (TAGS[tagName]) return TAGS[tagName];
  const classes = fullClasses.split(/\s+/);
  if (HOLDS_WORDS.test(tagName)) return 'Text';
  if (classes.some((c) => /^(inline-)?grid$/.test(c))) return 'Grid';
  if (classes.some((c) => /^(inline-)?flex$/.test(c))) return classes.includes('flex-col') ? 'Column' : 'Row';
  return 'Box';
}

/** The start of what it says, for an element that is its words. */
export function elementWords({ tagName, fullText = '' }) {
  const text = fullText.replace(/\s+/g, ' ').trim();
  return HOLDS_WORDS.test(tagName) ? (text.length > 24 ? `${text.slice(0, 23).trimEnd()}…` : text) : '';
}

/** Whether a row is worth showing at once: what the element already has, and what people change on one like it. */
export function isMain(row, tagName) {
  if (row.when) return false;
  if (row.class) return true;
  const words = HOLDS_WORDS.test(tagName);
  if (row.kind === 'color') return row.property === 'text' ? words : !words || FILLED.test(tagName);
  if (row.kind === 'text' || row.kind === 'weight') return words;
  if (row.kind === 'align') return words && !FILLED.test(tagName);
  return !words || FILLED.test(tagName);
}

const WHEN = {
  hover: 'under the pointer', focus: 'when selected', 'focus-visible': 'when selected by keyboard', 'focus-within': 'when something in it is selected', active: 'while pressed',
  disabled: 'when turned off', dark: 'in dark mode', sm: 'on screens from 640 px', md: 'on screens from 768 px', lg: 'on screens from 1024 px', xl: 'on screens from 1280 px', '2xl': 'on screens from 1536 px',
};
/** `md:hover:` → "On screens from 768 px, under the pointer". */
export const whenName = (when) => sentence(when.slice(0, -1).split(':').map((v) => WHEN[v] ?? v).join(', '));

// ------------------------------------------------------------------- colours

/** `muted-foreground` → "Muted text". */
export function colorName(label) {
  if (label === 'foreground') return 'Text';
  return plain(label.replace(/-(foreground|fg)$/, ' text'));
}

const FOR_TEXT = /(^|-)(foreground|fg|text|ink)(-|$)/;
const FOR_LINES = /(^|-)(border|input|ring|outline|divider)(-|$)/;

/**
 * The few colours to show first: those made for this job, each colour once,
 * with the current one always among them.
 * @param {StyleRow} row
 * @param {Choice[]} choices
 */
export function firstColors(row, choices, limit = 7) {
  const isCurrent = (c) => classFor(row, c) === row.class;
  const rank = ({ label, swatch }) => {
    const use = FOR_TEXT.test(label) ? 'text' : FOR_LINES.test(label) ? 'border' : 'bg';
    const wanted = row.property.startsWith('border') ? 'border' : row.property;
    return (swatch ? 0 : 10) + (use === wanted ? 0 : use === 'border' ? 2 : 1);
  };
  const seen = new Set(choices.filter(isCurrent).map((c) => c.swatch));
  const first = [...choices]
    .sort((a, b) => rank(a) - rank(b))
    .filter((c) => {
      if (isCurrent(c)) return true;
      if (c.swatch && seen.has(c.swatch)) return false;
      seen.add(c.swatch);
      return true;
    });
  const shown = first.slice(0, limit);
  const current = first.find(isCurrent);
  if (current && !shown.includes(current)) shown[shown.length - 1] = current;
  return shown;
}

// --------------------------------------------------------------------- sizes

const TEXT_PX = { xs: 12, sm: 14, base: 16, lg: 18, xl: 20, '2xl': 24, '3xl': 30, '4xl': 36, '5xl': 48, '6xl': 60, '7xl': 72, '8xl': 96, '9xl': 128 };
const ROUND = 9999;
const RADIUS_PX = { none: 0, xs: 2, sm: 4, '': 4, md: 6, lg: 8, xl: 12, '2xl': 16, '3xl': 24, full: ROUND };
const SHADOWS = ['none', '2xs', 'xs', 'sm', '', 'md', 'lg', 'xl', '2xl'];
const SHADOW_NAMES = { none: 'None', '2xs': 'Faint', xs: 'Faint', sm: 'Small', '': 'Small', md: 'Medium', lg: 'Large', xl: 'Larger', '2xl': 'Largest' };
const STEP = /^(\d+(\.\d+)?|none|full|base|default|px|\d*x[sl]|sm|md|lg)$/;

/** A CSS length in pixels, simple sums included, or null. */
export function toPx(value, variables = new Map()) {
  const resolved = resolveValue(value ?? '', variables)?.trim();
  if (!resolved) return null;
  const length = /^(-?\d*\.?\d+)(px|rem|em)?$/.exec(resolved);
  if (length) return length[2] || Number(length[1]) === 0 ? Number(length[1]) * (length[2] === 'px' || !length[2] ? 1 : 16) : null;
  const sum = /^(?:calc)?\((.+)\s+([-+])\s+([^\s()]+)\)$/.exec(resolved);
  if (sum) {
    const [a, b] = [toPx(sum[1]), toPx(sum[3])];
    return a === null || b === null ? null : sum[2] === '+' ? a + b : a - b;
  }
  const times = /^(?:calc)?\((.+?)\s*\*\s*(\d*\.?\d+)\)$/.exec(resolved);
  const base = times && toPx(times[1]);
  return times && base !== null ? base * Number(times[2]) : null;
}

/** How big `value` (the part after `p-`) comes out, as something to sort by. */
function sizeOf(kind, value, token, theme) {
  if (token && kind !== 'shadow') return toPx(theme.variables.get(token), theme.variables);
  if (/^\[.+\]$/.test(value)) return kind === 'shadow' ? null : toPx(value.slice(1, -1), theme.variables);
  if (kind === 'text') return TEXT_PX[value] ?? null;
  if (kind === 'radius') return RADIUS_PX[value] ?? null;
  if (kind === 'shadow') return token || !SHADOWS.includes(value) ? null : SHADOWS.indexOf(value);
  if (value === 'px') return 1;
  return /^\d+(\.\d+)?$/.test(value) ? Number(value) * (toPx(theme.variables.get('--spacing'), theme.variables) ?? 4) : null;
}

function sizeName(kind, label, size) {
  if (kind === 'shadow') return SHADOW_NAMES[label] ?? plain(label);
  if (kind === 'radius' && size === 0) return 'Square';
  if (kind === 'radius' && size !== null && size >= ROUND) return 'Round';
  // A name the repo gave ("gutter") says more than its size.
  if (size === null || !(STEP.test(label) || label === '' || label.startsWith('['))) return plain(label.replace(/^\[|\]$/g, ''));
  return `${Math.round(size * 10) / 10} px`;
}

/**
 * A row's choices as stops on a slider, smallest first, and where it is now.
 * What the element has is always one of them, on the scale or not, so moving
 * away and back is possible.
 * @param {StyleRow} row
 * @param {Choice[]} choices
 * @param {Theme} theme
 * @param {string} [measured] The size it has on screen, for text that takes it from around it.
 * @returns {{ stops: Stop[], at: number }}
 */
export function scaleFor(row, choices, theme, measured) {
  const { kind, property } = row;
  /** @type {Stop[]} */
  let stops = choices.map((c) => {
    const size = sizeOf(kind, c.token ? c.label : c.utility.slice(property.length + 1), c.token, theme);
    return { to: classFor(row, c), name: sizeName(kind, c.label, size), size };
  });
  if (row.class && !stops.some((s) => s.to === row.class)) {
    const { utility } = splitClass(row.class);
    const value = utility.slice(property.length + 1);
    const size = sizeOf(kind, value, null, theme);
    stops.unshift({ to: row.class, name: sizeName(kind, value, size), size });
  }
  if (!row.class) {
    const size = kind === 'text' ? toPx(measured) : 0;
    stops = stops.filter((s) => s.size === null || s.size !== 0);
    stops.unshift({ to: null, name: size === null ? 'As is' : sizeName(kind, kind === 'shadow' ? 'none' : '', size), size });
  } else if ((kind === 'radius' || kind === 'shadow') && !stops.some((s) => s.size === 0)) {
    stops.unshift({ to: null, name: sizeName(kind, 'none', 0), size: 0 });
  }
  if (stops.every((s) => s.size !== null)) {
    stops.sort((a, b) => a.size - b.size);
    // Two ways to write one size are one stop, except that the current one stays.
    const kept = new Map();
    for (const s of stops) if (!kept.has(s.size) || s.to === row.class) kept.set(s.size, s);
    stops = [...kept.values()];
  }
  return { stops, at: stops.findIndex((s) => s.to === row.class) };
}
