/**
 * Merging a version of the sketches read from disk (usually written by the
 * agent) into what's on screen, without losing edits this tab hasn't saved yet.
 *
 * Three versions are involved:
 * - `base`: what this tab last knew to be on disk (its last load, save or merge);
 * - `local`: what's on screen now;
 * - `incoming`: what's on disk now.
 *
 * A field the user changed since `base` keeps the local value; everything else
 * takes the incoming one. So moving a sketch while the agent rewrites its code
 * keeps both. The canvas merges what it reads this way, and the stores merge
 * what the canvas saves. Kept dependency-free so it can be tested without a
 * browser.
 *
 * @typedef {{ id: string }} Node
 */

/**
 * Equal as stored: the order of keys doesn't count, and a missing value, an
 * undefined one and null are the same.
 * @param {any} a @param {any} b
 * @returns {boolean}
 */
export function same(a, b) {
  a ??= null;
  b ??= null;
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && a.length !== b.length) return false;
  for (const key of Object.keys(a)) if (!same(a[key], b[key])) return false;
  for (const key of Object.keys(b)) if (!(key in a) && b[key] != null) return false;
  return true;
}

/**
 * The ids of sketches the user added, changed or deleted since `base`.
 * @param {Node[]} base
 * @param {Node[]} local
 * @returns {Set<string>}
 */
export function locallyChanged(base, local) {
  const before = new Map(base.map((n) => [n.id, n]));
  const now = new Map(local.map((n) => [n.id, n]));
  const changed = new Set();
  for (const [id, node] of now) if (!same(before.get(id), node)) changed.add(id);
  for (const id of before.keys()) if (!now.has(id)) changed.add(id);
  return changed;
}

/**
 * One record, field by field. `conflict` when both sides changed a field to
 * different values, and the local one won.
 * @param {any} base @param {any} local @param {any} incoming
 */
function mergeFields(base, local, incoming, skip = new Set()) {
  const record = { ...incoming };
  let conflict = false;
  for (const key of new Set([...Object.keys(base || {}), ...Object.keys(local)])) {
    if (skip.has(key) || same(local[key], base?.[key])) continue;
    if (!same(incoming[key], base?.[key]) && !same(incoming[key], local[key])) conflict = true;
    if (local[key] === undefined) delete record[key];
    else record[key] = local[key];
  }
  return { record, conflict };
}

const COMMENT_SKIP = new Set(['replies']);

/** One comment both sides have, with every reply either side added. */
function mergeComment(base, local, incoming) {
  const { record, conflict } = mergeFields(base, local, incoming, COMMENT_SKIP);
  if (!local.replies && !incoming.replies) return { record, conflict };
  const replies = mergeById({ base: base?.replies || [], local: local.replies || [], incoming: incoming.replies || [] }, mergeFields);
  record.replies = replies.nodes.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  // Resolved by one side while the user answered on the other: the answer hasn't been read yet.
  if (record.resolvedAt && !base?.resolvedAt) {
    const resolver = incoming.resolvedAt ? incoming : local;
    const seen = new Set((resolver.replies || []).map((r) => r.id));
    if (record.replies.some((r) => r.by !== 'agent' && !seen.has(r.id))) {
      delete record.resolvedAt;
      delete record.resolution;
    }
  }
  if (!record.replies.length) delete record.replies;
  return { record, conflict: conflict || replies.kept.length > 0 };
}

/** Comments by id: every one either side added, each merged by field; one deleted here stays deleted. */
function mergeComments(base = [], local = [], incoming = []) {
  const { nodes, kept } = mergeById({ base, local, incoming }, mergeComment);
  return { comments: nodes.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0)), conflict: kept.length > 0 };
}

const NODE_SKIP = new Set(['comments', 'variants', 'updatedAt']);

/** One sketch both sides have. */
function mergeNode(base, local, incoming) {
  const { record: node, conflict } = mergeFields(base, local, incoming, NODE_SKIP);
  let commentConflict = false;
  if (local.comments || incoming.comments) {
    const merged = mergeComments(base?.comments, local.comments, incoming.comments);
    node.comments = merged.comments;
    commentConflict = merged.conflict;
  }
  let variantConflict = false;
  if (local.variants || incoming.variants) {
    const merged = mergeById({ base: base?.variants || [], local: local.variants || [], incoming: incoming.variants || [] }, mergeFields);
    if (merged.nodes.length) node.variants = merged.nodes;
    else delete node.variants;
    variantConflict = merged.kept.length > 0;
  }
  const updatedAt = Math.max(local.updatedAt || 0, incoming.updatedAt || 0);
  if (updatedAt) node.updatedAt = updatedAt;
  // An approval is of the code its side was looking at: when the code came
  // from the other side, it doesn't carry over.
  if (node.approval) {
    const approver = same(local.approval, base?.approval) ? incoming : local;
    if (!same(approver.code, node.code)) delete node.approval;
  }
  return { record: node, conflict: conflict || commentConflict || variantConflict };
}

/**
 * @template {Node} T
 * @param {{ base: T[], local: T[], incoming: T[] }} versions
 * @returns {{ nodes: T[], kept: string[] }} the merged sketches, and the ids
 *   where a local change won over a different incoming one
 */
export function mergeSketches(versions) {
  return mergeById(versions, mergeNode);
}

function mergeById({ base, local, incoming }, mergeOne) {
  const changed = locallyChanged(base, local);
  const localById = new Map(local.map((n) => [n.id, n]));
  const baseById = new Map(base.map((n) => [n.id, n]));
  const incomingIds = new Set(incoming.map((n) => n.id));
  const kept = [];
  const nodes = [];

  for (const node of incoming) {
    if (!changed.has(node.id)) {
      nodes.push(node);
      continue;
    }
    const mine = localById.get(node.id);
    // Deleted here since the last save: stays deleted.
    if (!mine) continue;
    const { record, conflict } = mergeOne(baseById.get(node.id), mine, node);
    if (conflict) kept.push(node.id);
    nodes.push(record);
  }

  for (const node of local) {
    if (incomingIds.has(node.id)) continue;
    // Added here and not saved yet: keep it.
    if (!baseById.has(node.id)) nodes.push(node);
    // Deleted on disk but edited here since: the edit wins.
    else if (changed.has(node.id)) {
      kept.push(node.id);
      nodes.push(node);
    }
  }

  return { nodes, kept };
}

/**
 * What a canvas sends to save its edits: only the sketches and project fields
 * changed since `base`, with those sketches as they were in `base`
 * (`baseNodes`), so the store can merge them into whatever is on disk by then.
 * Null when nothing changed.
 * @param {Record<string, any> & { nodes: any[] }} base
 * @param {Record<string, any> & { nodes: any[] }} local
 */
export function saveDelta(base, local) {
  const delta = /** @type {Record<string, any>} */ ({});
  for (const key of Object.keys(local)) if (key !== 'nodes' && !same(local[key], base[key])) delta[key] = local[key];
  const changed = locallyChanged(base.nodes, local.nodes);
  if (changed.size) {
    delta.nodes = local.nodes.filter((n) => changed.has(n.id));
    delta.baseNodes = base.nodes.filter((n) => changed.has(n.id));
  }
  return Object.keys(delta).length ? delta : null;
}

/**
 * A store's side of `saveDelta`: the updates with `nodes` made whole again
 * from what's on disk now, and the sketches where the canvas won a conflict.
 * Updates without `baseNodes` replace the list, as a caller that has just read
 * it means them to.
 * @param {any} existing
 * @param {any} updates
 */
export function applySave(existing, updates) {
  const { baseNodes, ...rest } = updates || {};
  if (!Array.isArray(baseNodes) || !Array.isArray(rest.nodes)) return { updates: rest, kept: [] };
  const { nodes, kept } = mergeSketches({ base: baseNodes, local: rest.nodes, incoming: existing.nodes || [] });
  return { updates: { ...rest, nodes }, kept };
}
