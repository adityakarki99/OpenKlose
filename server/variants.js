/**
 * Versions of one design, on the same card. The agent adds them (`klose
 * variant add`), the canvas shows them as tabs, and the user keeps one.
 *
 *   node.variants: [{ id, name?, note?, code, exportName?, by, createdAt, chosen?, sentAt? }]
 *
 * `node.code` (or the page of a live card, or the built file) stays the
 * original while there are versions of it. What keeping one does depends on
 * what the card is:
 *
 *   - a sketch: the version's code becomes the sketch's, and the rest go;
 *   - a built card or a live page: the real thing is in the repo, so the
 *     version is marked `chosen` and handed to the agent to build. It goes
 *     once the agent says it is built.
 *
 * No Node or DOM imports: the canvas, the CLI and the harness all use this.
 */

/** As many as fit on a card's tabs and can still be compared. */
export const MAX_VARIANTS = 8;
const VARIANT_ID = /^[A-Za-z0-9][\w-]{0,15}$/;
export const newVariantId = () => Math.random().toString(36).slice(2, 10).padEnd(4, '0');

/** Why a card's `variants` can't be stored, or null. */
export function variantsProblem(variants) {
  if (variants === undefined || variants === null) return null;
  if (!Array.isArray(variants)) return 'variants must be a list';
  if (variants.length > MAX_VARIANTS) return `a card holds at most ${MAX_VARIANTS} variants`;
  const ids = new Set();
  for (const v of variants) {
    if (!v || typeof v !== 'object' || typeof v.id !== 'string' || !VARIANT_ID.test(v.id)) return 'every variant needs an id (letters, digits, "-", "_", at most 16)';
    if (ids.has(v.id)) return `two variants share the id ${JSON.stringify(v.id)}`;
    ids.add(v.id);
    if (typeof v.code !== 'string' || !v.code.trim()) return `variant ${JSON.stringify(v.name || v.id)} has no code`;
    for (const key of ['name', 'note', 'exportName']) if (v[key] !== undefined && v[key] !== null && typeof v[key] !== 'string') return `a variant's ${key} must be text`;
  }
  return null;
}

/** Whether what a card shows lives in the repo already, so a version of it has to be built rather than swapped in. */
export const isReal = (node) => node.status === 'built' || !!node.url;

/** "A" is the original; versions follow in order. */
export const variantLetter = (node, id) => String.fromCharCode(65 + (id ? 1 + (node.variants || []).findIndex((v) => v.id === id) : 0));

/** A version as the sketch it would be on its own: what the preview, the repo's bundler and the trust record see. */
export function variantNode(node, variant) {
  const { variants: _variants, url: _url, builtFilePath: _file, approval: _approval, snapshot: _snapshot, exportName: _export, recorded: _recorded, ...rest } = node;
  return { ...rest, id: `${node.id}--${variant.id}`, name: `${node.name || 'Untitled sketch'} (${variant.name || `version ${variantLetter(node, variant.id)}`})`, status: 'sketch', code: variant.code, ...(variant.exportName ? { exportName: variant.exportName } : {}) };
}

/** Every sketch with code to draw: the cards, each followed by its versions. */
export const withVariants = (nodes) => (nodes || []).flatMap((n) => (n?.variants?.length ? [n, ...n.variants.map((v) => variantNode(n, v))] : [n]));

/** The version of a real card that the user picked and the agent has yet to build. */
export const chosenVariant = (node) => (node.variants || []).find((v) => v.chosen) || null;

const NOT_KEPT = 'That version was not kept.';

/** Without its versions. What was said about them is settled, and kept with why. */
function settle(node, keptId, now) {
  const { variants: _variants, ...rest } = node;
  if (!rest.comments?.some((c) => c.variant)) return rest;
  return {
    ...rest,
    comments: rest.comments.map((c) => {
      if (!c.variant) return c;
      const { variant, ...comment } = c;
      return variant === keptId || c.resolvedAt ? comment : { ...comment, resolvedAt: now, resolution: NOT_KEPT };
    }),
  };
}

/**
 * The card with one of its versions kept: `id` null is the original. Returns
 * the card as it is when there is no such version.
 */
export function keepVariant(node, id, now = Date.now()) {
  if (id === null) return { ...settle(node, null, now), updatedAt: now };
  const variant = (node.variants || []).find((v) => v.id === id);
  if (!variant) return node;
  if (isReal(node)) {
    return {
      ...node,
      variants: node.variants.map((v) => {
        const { chosen: _chosen, sentAt: _sentAt, ...rest } = v;
        return v.id === id ? { ...rest, chosen: true } : rest;
      }),
      updatedAt: now,
    };
  }
  const { exportName: _export, ...base } = settle(node, id, now);
  return { ...base, code: variant.code, ...(variant.exportName ? { exportName: variant.exportName } : {}), updatedAt: now };
}

/**
 * Takes back what keeping a version did to a card: `before` is the card as it
 * was then, `now` as it is. What was said or added since stays.
 */
export function unkeepVariant(now, before) {
  const { code: _code, exportName: _export, approval: _approval, ...rest } = now;
  const was = new Map((before.variants || []).map((v) => [v.id, v]));
  const since = (now.variants || []).filter((v) => !was.has(v.id));
  const variants = isReal(before)
    ? now.variants?.map((v) => {
        const { chosen: _chosen, sentAt: _sentAt, ...plain } = v;
        const { chosen, sentAt } = was.get(v.id) || {};
        return { ...plain, ...(chosen ? { chosen } : {}), ...(sentAt ? { sentAt } : {}) };
      })
    : [...(before.variants || []), ...since].slice(0, MAX_VARIANTS);
  const said = new Map((before.comments || []).map((c) => [c.id, c]));
  const comments = now.comments?.map((c) => {
    const old = said.get(c.id);
    if (!old?.variant || c.variant) return c;
    const { resolvedAt, resolution, ...open } = c;
    // Resolved by the keeping itself, and by nobody else.
    return { ...(resolution === NOT_KEPT && !old.resolvedAt ? open : c), variant: old.variant };
  });
  return {
    ...rest,
    ...(before.code !== undefined ? { code: before.code } : {}),
    ...(before.exportName !== undefined ? { exportName: before.exportName } : {}),
    ...(before.approval !== undefined ? { approval: before.approval } : {}),
    ...(variants ? { variants } : {}),
    ...(comments ? { comments } : {}),
  };
}

/** A real card once its chosen version is in the repo: the versions have done their job. */
export function builtVariant(node, now = Date.now()) {
  const chosen = chosenVariant(node);
  const { exportName, ...base } = settle(node, chosen?.id ?? null, now);
  // The sketch behind a built card keeps up with its file; the export named there is the file's.
  return { ...base, ...(exportName ? { exportName } : {}), ...(chosen && node.code ? { code: chosen.code } : {}), updatedAt: now };
}
