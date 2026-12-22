/**
 * The words a design system is written in: Tailwind classes taken apart, and
 * the repo's tokens with the class each is reached by. Shared by the token
 * check (server/lint.js) and the canvas's style panel (lib/styleEdit.js), so
 * no imports: it bundles into the canvas.
 */

export const PALETTE_RE =
  /^(slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-(50|[1-9]00|950)$/;

// Utilities whose value is a colour, longest first so `border-t` wins over `border`.
export const COLOR_PROPS = [
  'ring-offset', 'placeholder', 'decoration', 'border-x', 'border-y', 'border-t', 'border-b', 'border-l', 'border-r',
  'border-s', 'border-e', 'divide', 'outline', 'accent', 'stroke', 'shadow', 'border', 'caret', 'text', 'fill', 'ring',
  'from', 'via', 'bg', 'to',
];
export const SPACING_PROPS = new Set([
  'p', 'px', 'py', 'pt', 'pb', 'pl', 'pr', 'ps', 'pe', 'm', 'mx', 'my', 'mt', 'mb', 'ml', 'mr', 'ms', 'me',
  'gap', 'gap-x', 'gap-y', 'space-x', 'space-y', 'w', 'h', 'min-w', 'min-h', 'max-w', 'max-h', 'size',
  'inset', 'inset-x', 'inset-y', 'top', 'bottom', 'left', 'right', 'start', 'end', 'translate-x', 'translate-y',
]);
export const RADIUS_RE = /^rounded(?:-(?:t|b|l|r|s|e|tl|tr|bl|br|ss|se|es|ee))?(?:-(none|sm|md|lg|xl|2xl|3xl|full))?$/;
export const SHADOW_RE = /^shadow(?:-(sm|md|lg|xl|2xl|inner|none))?$/;
export const COLOR_VALUE_RE = /^(#[0-9a-f]{3,8}|(rgba?|hsla?|oklch|oklab|lab|lch|color)\(.*\)|\d{1,3}(\.\d+)?\s+\d{1,3}(\.\d+)?%?\s+\d{1,3}(\.\d+)?%?)$/i;
export const LENGTH_RE = /^-?\d*\.?\d+(px|rem|em|%|vh|vw|ch|svh|dvh)$/;

/**
 * `hover:md:!bg-indigo-600/50` → variants `hover:md:`, important, utility
 * `bg-indigo-600`, opacity `/50`. Colons and slashes inside `[…]` belong to
 * the value, not to the syntax.
 */
export function splitClass(cls) {
  let depth = 0;
  let lastColon = -1;
  let slash = -1;
  for (let i = 0; i < cls.length; i++) {
    const ch = cls[i];
    if (ch === '[') depth++;
    else if (ch === ']') depth--;
    else if (depth === 0 && ch === ':') lastColon = i;
    else if (depth === 0 && ch === '/') slash = i;
  }
  const variants = lastColon >= 0 ? cls.slice(0, lastColon + 1) : '';
  let rest = cls.slice(lastColon + 1);
  const opacity = slash > lastColon ? cls.slice(slash) : '';
  if (opacity) rest = rest.slice(0, rest.length - opacity.length);
  const important = rest.startsWith('!') ? '!' : '';
  if (important) rest = rest.slice(1);
  return { variants, important, utility: rest, opacity };
}

/** `bg-[#fff]` → { property: 'bg', value: '#fff', arbitrary: true }; `bg-indigo-600` → { property: 'bg', value: 'indigo-600' }. */
export function parseUtility(utility) {
  const arbitrary = /^([a-z][a-z0-9-]*?)-\[(.+)\]$/.exec(utility);
  if (arbitrary) return { property: arbitrary[1], value: arbitrary[2], arbitrary: true };
  const radius = RADIUS_RE.exec(utility);
  if (radius) return { property: 'rounded', value: radius[1] || 'DEFAULT', arbitrary: false, stock: true };
  const shadow = SHADOW_RE.exec(utility);
  if (shadow) return { property: 'shadow', value: shadow[1] || 'DEFAULT', arbitrary: false, stock: true };
  for (const prop of COLOR_PROPS) {
    if (utility.startsWith(`${prop}-`)) return { property: prop, value: utility.slice(prop.length + 1), arbitrary: false };
  }
  const dash = utility.indexOf('-');
  if (dash > 0) return { property: utility.slice(0, dash), value: utility.slice(dash + 1), arbitrary: false };
  return { property: utility, value: '', arbitrary: false };
}

export const NAMESPACE_PREFIX = { color: '--color-', radius: '--radius-', shadow: '--shadow-', font: '--font-', text: '--text-', spacing: '--spacing-' };

/**
 * The utility class a token is reached by. A Tailwind `@theme` token has one
 * (`--color-brand-500` → `bg-brand-500` for `bg`); a plain `:root` variable is
 * used through `var()`. Returns a function of the property, or null.
 */
export function utilityFor(token) {
  const prefix = NAMESPACE_PREFIX[token.kind];
  if (prefix && token.name.startsWith(prefix)) {
    const suffix = token.name.slice(prefix.length);
    if (token.kind === 'radius') return () => `rounded-${suffix}`;
    if (token.kind === 'shadow') return () => `shadow-${suffix}`;
    if (token.kind === 'font') return () => `font-${suffix}`;
    if (token.kind === 'text') return () => `text-${suffix}`;
    return (property) => `${property}-${suffix}`;
  }
  return (property) => `${property}-[var(${token.name})]`;
}

/**
 * The repo's tokens as the lint sees them, from the CSS `klose theme` renders
 * previews with: every custom property in its `@theme` blocks and `:root`
 * rules, with a namespace from its name (`--color-*`, `--radius-*`, …) or,
 * for a plain `:root` variable, from the look of its value.
 */
export function tokensFromCss(css) {
  const tokens = [];
  for (const [name, value] of variablesFromCss(css)) {
    let kind = Object.entries(NAMESPACE_PREFIX).find(([, prefix]) => name.startsWith(prefix))?.[0];
    if (!kind) kind = COLOR_VALUE_RE.test(value) ? 'color' : 'other';
    if (kind !== 'other') tokens.push({ name, value, kind });
  }
  return tokens;
}

/** Every custom property in a stylesheet, by name. The first value wins, so a `.dark` variant after `:root` does not. */
export function variablesFromCss(css) {
  const seen = new Map();
  for (const m of String(css || '').replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/(--[A-Za-z0-9_-]+)\s*:\s*([^;{}]+)/g)) {
    if (!seen.has(m[1])) seen.set(m[1], m[2].trim());
  }
  return seen;
}
