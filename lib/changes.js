/**
 * What changed between the sketches on screen and a copy just read from disk,
 * when something other than this tab (usually the /klose agent) wrote it.
 *
 * Only changes an agent makes are reported (a new sketch; new preview code,
 * notes, description, name, status or built path; comments resolved, left or
 * answered; versions of a design). Moves
 * and resizes are left out: they are layout, not news.
 *
 * @typedef {{ id: string, name?: string, code?: string, notes?: string, description?: string, status?: string, builtFilePath?: string, comments?: { id: string, resolvedAt?: number, by?: string, replies?: { id: string, by?: string }[] }[], variants?: { id: string, code: string }[] }} Node
 * @typedef {{ id: string, name: string, kind: 'added' | 'updated' | 'built' | 'said', resolved: number, said?: number, versions?: number }} NodeChange
 */

const WATCHED = /** @type {const} */ (['code', 'notes', 'description', 'name', 'status', 'builtFilePath']);

/** @param {Node} node */
const nameOf = (node) => node.name || 'Untitled sketch';

/** The ids of what the agent itself said on a sketch. @param {Node} node */
const agentWords = (node) => (node.comments || []).flatMap((c) => [c, ...(c.replies || [])]).filter((said) => said.by === 'agent').map((said) => said.id);

/**
 * @param {Node[]} before
 * @param {Node[]} after
 * @returns {NodeChange[]}
 */
export function diffSketches(before, after) {
  const prev = new Map(before.map((n) => [n.id, n]));
  /** @type {NodeChange[]} */
  const changes = [];
  for (const node of after) {
    const old = prev.get(node.id);
    if (!old) {
      changes.push({ id: node.id, name: nameOf(node), kind: 'added', resolved: 0 });
      continue;
    }
    const wasResolved = new Set((old.comments || []).filter((c) => c.resolvedAt).map((c) => c.id));
    const resolved = (node.comments || []).filter((c) => c.resolvedAt && !wasResolved.has(c.id)).length;
    const edited = WATCHED.some((key) => (old[key] ?? '') !== (node[key] ?? ''));
    const said = agentWords(node).filter((id) => !agentWords(old).includes(id)).length;
    const had = new Map((old.variants || []).map((v) => [v.id, v.code]));
    const versions = (node.variants || []).filter((v) => had.get(v.id) !== v.code).length;
    if (!edited && !resolved && !said && !versions) continue;
    const kind = node.status === 'built' && old.status !== 'built' ? 'built' : edited || resolved || versions ? 'updated' : 'said';
    changes.push({ id: node.id, name: nameOf(node), kind, resolved, ...(said ? { said } : {}), ...(versions ? { versions } : {}) });
  }
  return changes;
}

/**
 * One line for the toast, e.g. `Agent updated "Pricing card" · resolved 2 comments`.
 * @param {NodeChange[]} changes
 * @returns {string}
 */
export function summarizeChanges(changes) {
  if (!changes.length) return '';
  const resolved = changes.reduce((sum, c) => sum + c.resolved, 0);
  const said = changes.reduce((sum, c) => sum + (c.said || 0), 0);
  const tail = (resolved ? ` · resolved ${resolved} comment${resolved === 1 ? '' : 's'}` : '') + (said ? ` · left ${said} comment${said === 1 ? '' : 's'}` : '');
  if (changes.length === 1) {
    const [c] = changes;
    if (c.kind === 'said') return `Agent commented on "${c.name}"`;
    if (c.versions) return `Agent drew ${c.versions} version${c.versions === 1 ? '' : 's'} of "${c.name}"${tail}`;
    const verb = c.kind === 'added' ? 'added' : c.kind === 'built' ? 'built' : 'updated';
    return `Agent ${verb} "${c.name}"${tail}`;
  }
  return `Agent changed ${changes.length} sketches${tail}`;
}

/**
 * The badge a changed sketch wears for a few seconds.
 * @param {NodeChange} change
 */
export function changeBadge(change) {
  if (change.kind === 'added') return 'New from agent';
  if (change.kind === 'built') return 'Built by agent';
  if (change.versions) return `${change.versions} new version${change.versions === 1 ? '' : 's'}`;
  if (change.kind === 'said') return 'Agent commented';
  return change.resolved ? `Agent resolved ${change.resolved}` : 'Updated by agent';
}
