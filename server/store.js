import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, unlink, readdir, rename, stat } from 'node:fs/promises';
import path from 'node:path';
import { badRequest, notFound } from './errors.js';
import { autoSetupHarness, scheduleRegistrySync } from './harness.js';
import { applySave, same } from './merge.js';
import { mergeShared } from './shareCore.js';
import { noteForeignWrite, noteLocalWrite } from './sketchTrust.js';
import { isFeedback, withReply } from './thread.js';
import { MAX_VARIANTS, builtVariant, chosenVariant, isReal, keepVariant, newVariantId } from './variants.js';

import {
  DEMO_NODE,
  DEMO_PROJECT_NAME,
  chosenOf,
  feedbackOf,
  isValidId,
  liveNodeProblem,
  newProject,
  nextUpdatedAt,
  placeNode,
  projectSummary,
  settleApproval,
  settleApprovals,
} from './storeCore.js';

// The pure parts (ids, placement, the demo sketch) live in storeCore.js, which
// the hosted canvas's folder store shares, so both write the same records.
export { placeNode };

// A write to a project's nodes keeps klose.registry.ts and the sketch files in
// step (a no-op in a repo without a harness config; see server/harness.js).
// The first built node also sets the harness up, unless the repo's `harness`
// setting is off: `built` says whether this write left one behind.
async function syncHarness(cwd, built) {
  const listAll = async () => {
    const summaries = await listProjects(cwd);
    return Promise.all(summaries.map((s) => readProjectFile(cwd, s.id)));
  };
  if (built) await autoSetupHarness(cwd, listAll);
  await scheduleRegistrySync(cwd, listAll);
}

// Every function below that takes sketch code from this machine (the CLI, the
// local canvas) says so, and `putProject`, which takes a project from somewhere
// else, says that: only code written here is ever written into the repo for the
// bundler (server/sketchTrust.js). Neither may fail a save that already happened.
async function wroteLocally(cwd, before, after) {
  await noteLocalWrite(cwd, before, after).catch(() => {});
}

function assertValidId(id) {
  if (!isValidId(id)) {
    throw badRequest(`Invalid project id: ${JSON.stringify(id)}`, 'INVALID_PROJECT_ID');
  }
  return id;
}

function assertLiveNode(node) {
  const problem = liveNodeProblem(node);
  if (problem) throw badRequest(problem, 'INVALID_LIVE_URL');
}

function projectsDir(cwd) {
  return path.join(cwd, '.klose', 'projects');
}

function projectFile(cwd, id) {
  return path.join(projectsDir(cwd), `${assertValidId(id)}.json`);
}

async function ensureDir(cwd) {
  await mkdir(projectsDir(cwd), { recursive: true });
}

async function readProjectFile(cwd, id) {
  let raw;
  try {
    raw = await readFile(projectFile(cwd, id), 'utf-8');
  } catch (err) {
    if (err.code === 'ENOENT') throw notFound(`Project ${id} not found`, 'PROJECT_NOT_FOUND');
    throw err;
  }
  return JSON.parse(raw);
}

// Written to a temporary name and renamed into place, so a reader never sees
// a truncated file: the canvas, the CLI and the directory watcher all read
// while another process may be writing, and `writeFile` alone empties the
// file before it fills it. The temp name doesn't end in .json, so a crash
// between the two steps leaves nothing `listProjects` would mistake for a
// project.
async function writeProjectFile(cwd, project) {
  await ensureDir(cwd);
  const file = projectFile(cwd, project.id);
  const tmp = `${file}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
  try {
    await writeFile(tmp, JSON.stringify(project, null, 2), 'utf-8');
    await rename(tmp, file);
  } catch (err) {
    await unlink(tmp).catch(() => {});
    throw err;
  }
}

const LOCK_RETRY_MS = 15;
/** A lock this old was left by a process that died: a write takes milliseconds. */
const LOCK_STALE_MS = 5000;
/** Then write anyway. A folder that refuses the lock file must still say so itself, from the write. */
const LOCK_WAIT_MS = 8000;
const queues = new Map();

/**
 * Runs `fn` with the project to itself. Every change reads the file, alters it
 * and writes it back, so two at once would lose one. The server answers
 * several requests at a time, and the agent's CLI is another process: a queue
 * for the first, a lock file for the second.
 */
async function withProject(cwd, id, fn) {
  const file = projectFile(cwd, id);
  const before = queues.get(file) || Promise.resolve();
  const run = before.then(async () => {
    const release = await lockFile(`${file}.lock`);
    try {
      return await fn();
    } finally {
      await release();
    }
  });
  const settled = run.catch(() => {});
  queues.set(file, settled);
  settled.then(() => {
    if (queues.get(file) === settled) queues.delete(file);
  });
  return run;
}

async function lockFile(lock) {
  const giveUp = Date.now() + LOCK_WAIT_MS;
  while (Date.now() < giveUp) {
    try {
      await writeFile(lock, String(process.pid), { flag: 'wx' });
      return () => unlink(lock).catch(() => {});
    } catch (err) {
      // No folder: no project either, which the read is about to report.
      if (err.code === 'ENOENT') break;
      // EPERM is what Windows says while the last holder's file is being deleted.
      if (err.code !== 'EEXIST' && err.code !== 'EPERM') break;
    }
    const held = await stat(lock).catch(() => null);
    if (held && Date.now() - held.mtimeMs > LOCK_STALE_MS) await unlink(lock).catch(() => {});
    else await new Promise((resolve) => setTimeout(resolve, LOCK_RETRY_MS));
  }
  return async () => {};
}

// Files whose names aren't well-formed UUIDs (or that don't parse as JSON) are
// skipped rather than failing the whole listing: ids have always been
// randomUUID(), so anything else in the directory isn't a project we wrote.
//
// Reading never creates .klose/: the hub lists repos it has only discovered,
// and nothing may be written into a repo until the user sketches in it.
export async function listProjects(cwd) {
  let names;
  try {
    names = await readdir(projectsDir(cwd));
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
  const files = names.filter((f) => f.endsWith('.json'));
  const projects = await Promise.all(
    files.map(async (f) => {
      try {
        return await readProjectFile(cwd, f.replace(/\.json$/, ''));
      } catch {
        return null;
      }
    })
  );
  return projects
    .filter(Boolean)
    .map(projectSummary)
    .sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1));
}

export async function getProject(cwd, id) {
  return readProjectFile(cwd, id);
}

export async function createProject(cwd, name = 'Untitled Project') {
  const project = newProject(randomUUID(), name);
  await writeProjectFile(cwd, project);
  return project;
}

// `savedToRepo` is bookkeeping owned by setSavedToRepo: a caller round-tripping
// a project it read earlier must not be able to put a stale copy back. A canvas
// saves with `baseNodes` (merge.js), so what was written since it last read
// stays; `kept` on the result names the sketches where it overruled that.
export async function updateProject(cwd, id, updates) {
  for (const n of updates?.nodes || []) assertLiveNode(n);
  const { existing, merged, kept } = await withProject(cwd, id, async () => {
    const existing = await readProjectFile(cwd, id);
    const { updates: applied, kept } = applySave(existing, updates);
    const { savedToRepo: _ignored, ...rest } = applied;
    const merged = { ...existing, ...rest, id, updated_at: nextUpdatedAt(existing.updated_at) };
    if (rest.nodes) merged.nodes = settleApprovals(existing.nodes, rest.nodes);
    await writeProjectFile(cwd, merged);
    return { existing, merged, kept };
  });
  if (updates?.nodes) {
    if (Array.isArray(merged.nodes)) await wroteLocally(cwd, existing.nodes, merged.nodes);
    await syncHarness(cwd, merged.nodes.some?.((n) => n?.status === 'built'));
  }
  return kept.length ? { ...merged, kept } : merged;
}

/**
 * Records where a project was last saved into the repo (see server/export.js).
 * Deliberately leaves `updated_at` alone — saving isn't an edit.
 */
export function setSavedToRepo(cwd, id, savedToRepo) {
  return withProject(cwd, id, async () => {
    const project = await readProjectFile(cwd, id);
    project.savedToRepo = savedToRepo;
    await writeProjectFile(cwd, project);
    return project;
  });
}

/**
 * Writes a whole project record as it is (a merge coming in from a shared
 * canvas, see server/share.js). The id must be well-formed; nothing else is
 * touched, not even `updated_at`: the merge already settled it. `since` is the
 * version that merge started from: anything written here while it was talking
 * to the share is merged in as well.
 */
export async function putProject(cwd, project, { since } = {}) {
  assertValidId(project?.id);
  const written = await withProject(cwd, project.id, async () => {
    const now = since ? await readProjectFile(cwd, project.id).catch(() => null) : null;
    const next = now && JSON.stringify(now) !== JSON.stringify(since) ? mergeShared({ base: since, local: now, incoming: project }) : project;
    await writeProjectFile(cwd, next);
    return next;
  });
  await noteForeignWrite(cwd, project.nodes).catch(() => {});
  await syncHarness(cwd, false);
  return written;
}

export async function deleteProject(cwd, id) {
  await withProject(cwd, id, () => unlink(projectFile(cwd, id)));
  await syncHarness(cwd, false);
}

export async function addNode(cwd, id, node) {
  assertLiveNode(node);
  let before = [];
  const newNode = await withProject(cwd, id, async () => {
    const project = await readProjectFile(cwd, id);
    before = [...(project.nodes || [])];
    const now = Date.now();
    const added = {
      id: randomUUID(),
      status: 'sketch',
      createdAt: now,
      updatedAt: now,
      ...node,
      ...placeNode(project.nodes || [], node),
    };
    project.nodes = [...(project.nodes || []), added];
    project.updated_at = nextUpdatedAt(project.updated_at);
    await writeProjectFile(cwd, project);
    return added;
  });
  await wroteLocally(cwd, before, [newNode]);
  if (newNode.status === 'built' || newNode.code || newNode.variants) await syncHarness(cwd, newNode.status === 'built');
  return newNode;
}

export async function updateNode(cwd, id, nodeId, updates) {
  assertLiveNode(updates);
  return editNode(cwd, id, nodeId, (n) => ({ ...n, ...updates }));
}

/**
 * Changes one node in a single read-modify-write: `change(node)` returns what
 * it becomes. Resolves to the node as saved.
 */
export async function editNode(cwd, id, nodeId, change) {
  const { before, previous, updatedNode } = await withProject(cwd, id, async () => {
    const project = await readProjectFile(cwd, id);
    const before = project.nodes || [];
    const previous = before.find((n) => n.id === nodeId);
    if (!previous) throw notFound(`Node ${nodeId} not found in project ${id}`, 'NODE_NOT_FOUND');
    const updatedNode = settleApproval(previous, change(previous));
    assertLiveNode({ comments: updatedNode.comments, variants: updatedNode.variants });
    project.nodes = project.nodes.map((n) => (n === previous ? updatedNode : n));
    project.updated_at = nextUpdatedAt(project.updated_at);
    await writeProjectFile(cwd, project);
    return { before, previous, updatedNode };
  });
  await wroteLocally(cwd, before, [updatedNode]);
  // A sketch's file follows its code, its export and its turning built (or back).
  const sketchChanged =
    previous.code !== updatedNode.code || previous.exportName !== updatedNode.exportName || previous.name !== updatedNode.name || previous.url !== updatedNode.url || !same(previous.variants, updatedNode.variants);
  if (previous.status === 'built' || updatedNode.status === 'built' || sketchChanged) await syncHarness(cwd, updatedNode.status === 'built');
  return updatedNode;
}

/**
 * Return pending feedback in a stable, agent-friendly shape. This avoids
 * making an agent scrape every project/node or depend on clipboard text.
 */
export async function listFeedback(cwd, { projectId, includeResolved = false } = {}) {
  const projects = projectId ? [await getProject(cwd, projectId)] : await listProjects(cwd);
  return feedbackOf(projects, { includeResolved });
}

/** The versions the user picked of real cards, for the agent to build. */
export async function listChosen(cwd, { projectId } = {}) {
  return chosenOf(projectId ? [await getProject(cwd, projectId)] : await listProjects(cwd));
}

/** A comment from the agent: on the whole card, one of its versions, or an element (`{ tagName, text, classes }`). */
export async function addComment(cwd, id, nodeId, { text, element, variant, by = 'agent', now = Date.now() }) {
  const comment = {
    id: randomUUID().slice(0, 8),
    text,
    createdAt: now,
    by,
    ...(element ? { element: { tagName: '', text: '', classes: '', path: '', ...element } } : {}),
    ...(variant ? { variant } : {}),
  };
  await editNode(cwd, id, nodeId, (n) => {
    if (variant && !n.variants?.some((v) => v.id === variant)) throw notFound(`Variant ${variant} not found on node ${nodeId}`, 'VARIANT_NOT_FOUND');
    return { ...n, comments: [...(n.comments || []), comment], updatedAt: now };
  });
  return comment;
}

/** Answers a comment, as the agent. */
export async function replyToComment(cwd, id, nodeId, commentId, { text, by = 'agent', now = Date.now() }) {
  const reply = { id: randomUUID().slice(0, 8), text, by, createdAt: now };
  const node = await editNode(cwd, id, nodeId, (n) => {
    if (!n.comments?.some((c) => c.id === commentId)) throw notFound(`Comment ${commentId} not found on node ${nodeId}`, 'COMMENT_NOT_FOUND');
    return { ...n, comments: n.comments.map((c) => (c.id === commentId ? withReply(c, reply) : c)), updatedAt: now };
  });
  return node.comments.find((c) => c.id === commentId);
}

/** Puts versions of a card's design beside it. Resolves to the versions added. */
export async function addVariants(cwd, id, nodeId, variants, { now = Date.now() } = {}) {
  const added = variants.map((v, i) => ({
    id: newVariantId(),
    ...(v.name ? { name: v.name } : {}),
    ...(v.note ? { note: v.note } : {}),
    code: v.code,
    ...(v.exportName ? { exportName: v.exportName } : {}),
    by: v.by === 'user' ? 'user' : 'agent',
    createdAt: now + i,
  }));
  await editNode(cwd, id, nodeId, (n) => {
    if (!n.code && !isReal(n)) throw badRequest('This card has nothing drawn yet, so there is nothing to make versions of: give it `code` first', 'NOTHING_TO_VARY');
    if ((n.variants?.length || 0) + added.length > MAX_VARIANTS) throw badRequest(`A card holds at most ${MAX_VARIANTS} variants (this one has ${n.variants?.length || 0})`, 'TOO_MANY_VARIANTS');
    return { ...n, variants: [...(n.variants || []), ...added], updatedAt: now };
  });
  return added;
}

/** Rewrites one version (after a comment on it): `updates` may hold code, name, note and exportName. */
export async function updateVariant(cwd, id, nodeId, variantId, updates, { now = Date.now() } = {}) {
  const node = await editNode(cwd, id, nodeId, (n) => {
    needVariant(n, variantId);
    const fields = Object.fromEntries(['code', 'name', 'note', 'exportName'].filter((k) => updates[k] !== undefined).map((k) => [k, updates[k]]));
    return { ...n, variants: n.variants.map((v) => (v.id === variantId ? { ...v, ...fields } : v)), updatedAt: now };
  });
  return node.variants.find((v) => v.id === variantId);
}

function needVariant(node, variantId) {
  if (!node.variants?.some((v) => v.id === variantId)) throw notFound(`Variant ${variantId} not found on node ${node.id}`, 'VARIANT_NOT_FOUND');
}

export function removeVariants(cwd, id, nodeId, variantIds, { now = Date.now() } = {}) {
  return editNode(cwd, id, nodeId, (n) => {
    variantIds.forEach((v) => needVariant(n, v));
    const left = n.variants.filter((v) => !variantIds.includes(v.id));
    if (!left.length) return keepVariant(n, null, now);
    const comments = n.comments?.map((c) => {
      if (!c.variant || !variantIds.includes(c.variant)) return c;
      const { variant: _variant, ...rest } = c;
      return rest.resolvedAt ? rest : { ...rest, resolvedAt: now, resolution: 'That version was taken away.' };
    });
    return { ...n, variants: left, ...(comments ? { comments } : {}), updatedAt: now };
  });
}

/** Keeps one version, or the original (`variantId` null). See server/variants.js. */
export function chooseVariant(cwd, id, nodeId, variantId, { now = Date.now() } = {}) {
  return editNode(cwd, id, nodeId, (n) => {
    if (variantId !== null) needVariant(n, variantId);
    return keepVariant(n, variantId, now);
  });
}

/** The version the user picked is in the repo now. */
export function markVariantBuilt(cwd, id, nodeId, { now = Date.now() } = {}) {
  return editNode(cwd, id, nodeId, (n) => {
    if (!chosenVariant(n)) throw badRequest('The user has not picked a version of this card yet, so there is none to mark as built', 'NOTHING_CHOSEN');
    return builtVariant(n, now);
  });
}

/**
 * Mark comments on a sketch as addressed. With no ids, resolves every open
 * comment on it. Resolved comments stay on the node (the canvas shows them
 * struck through, and the user can reopen one), but drop out of `listFeedback`
 * and out of what the canvas copies for the agent.
 */
export async function resolveComments(cwd, id, nodeId, commentIds = [], { note, now = Date.now() } = {}) {
  return withProject(cwd, id, async () => {
    const project = await readProjectFile(cwd, id);
    const node = (project.nodes || []).find((n) => n.id === nodeId);
    if (!node) throw notFound(`Node ${nodeId} not found in project ${id}`, 'NODE_NOT_FOUND');
    const comments = node.comments || [];
    const wanted = commentIds.length ? new Set(commentIds) : null;
    if (wanted) {
      const missing = [...wanted].filter((cid) => !comments.some((c) => c.id === cid));
      if (missing.length) throw notFound(`Comment ${missing.join(', ')} not found on node ${nodeId}`, 'COMMENT_NOT_FOUND');
    }
    const resolved = [];
    node.comments = comments.map((c) => {
      // Without ids it answers the feedback; the agent's own unread notes stay up.
      if (c.resolvedAt || (wanted ? !wanted.has(c.id) : !isFeedback(c))) return c;
      resolved.push(c.id);
      return { ...c, resolvedAt: now, ...(note ? { resolution: note } : {}) };
    });
    if (resolved.length) {
      node.updatedAt = now;
      project.updated_at = nextUpdatedAt(project.updated_at, now);
      await writeProjectFile(cwd, project);
    }
    return { resolved, open: node.comments.filter((c) => !c.resolvedAt).length };
  });
}

/**
 * Changes several nodes of a project in one read-modify-write: `apply(node)`
 * returns the replacement node, or null to leave it as it is. Used by the
 * Jev-backed annotations (classification, feedback triage), which answer for
 * many nodes at once and must not race each other through separate writes.
 * Resolves to the nodes that changed.
 */
export async function annotateNodes(cwd, id, apply, { now = Date.now() } = {}) {
  return withProject(cwd, id, async () => {
    const project = await readProjectFile(cwd, id);
    const changed = [];
    project.nodes = (project.nodes || []).map((n) => {
      const next = apply(n);
      if (!next || next === n) return n;
      changed.push(next);
      return next;
    });
    if (changed.length) {
      project.updated_at = nextUpdatedAt(project.updated_at, now);
      await writeProjectFile(cwd, project);
    }
    return changed;
  });
}

/** Stores what Jev said each sketch is: { [nodeId]: classification }. */
export function setNodeClassifications(cwd, id, byNodeId) {
  return annotateNodes(cwd, id, (n) => (byNodeId[n.id] ? { ...n, classification: byNodeId[n.id] } : null));
}

/** Stores what Jev said each comment asks for: { [nodeId]: { [commentId]: triage } }. */
export function setCommentTriage(cwd, id, byNodeId) {
  return annotateNodes(cwd, id, (n) => {
    const answers = byNodeId[n.id];
    if (!answers || !(n.comments || []).some((c) => answers[c.id])) return null;
    return { ...n, comments: n.comments.map((c) => (answers[c.id] ? { ...c, triage: answers[c.id] } : c)) };
  });
}

export function projectsWatchDir(cwd) {
  return projectsDir(cwd);
}

// Gives a first-time `klose init` something on the canvas instead of an empty
// board. Only called when no projects exist yet, so it never clobbers real work.
export async function seedDemoProject(cwd) {
  const project = await createProject(cwd, DEMO_PROJECT_NAME);
  const node = await addNode(cwd, project.id, { ...DEMO_NODE });
  return { project, node };
}

// Built sketches and empty projects are safe to remove: the real component
// already lives in the repo (for `built`), or there was never anything on the
// canvas to lose (for `emptyProjects`). Defaults to a dry run — nothing is
// written to disk unless `apply` is true, so callers can show the user what
// would happen before doing it.
export async function cleanup(cwd, { built = true, emptyProjects = true, apply = false } = {}) {
  await ensureDir(cwd);
  const files = (await readdir(projectsDir(cwd))).filter((f) => f.endsWith('.json'));
  const report = { removedNodes: [], removedProjects: [] };

  for (const f of files) {
    const id = f.replace(/\.json$/, '');
    let project;
    try {
      project = await readProjectFile(cwd, id);
    } catch {
      continue; // not a project we wrote (invalid id or unparseable) — leave it alone
    }

    let nodes = project.nodes || [];
    let removedHere = [];
    if (built) {
      removedHere = nodes.filter((n) => n.status === 'built');
      nodes = nodes.filter((n) => n.status !== 'built');
    }

    if (emptyProjects && nodes.length === 0) {
      report.removedProjects.push({ projectId: id, projectName: project.name });
      report.removedNodes.push(
        ...removedHere.map((n) => ({ projectId: id, projectName: project.name, nodeId: n.id, name: n.name }))
      );
      if (apply) await unlink(projectFile(cwd, id));
      continue;
    }

    if (removedHere.length) {
      report.removedNodes.push(
        ...removedHere.map((n) => ({ projectId: id, projectName: project.name, nodeId: n.id, name: n.name }))
      );
      if (apply) {
        project.nodes = nodes;
        project.updated_at = nextUpdatedAt(project.updated_at);
        await writeProjectFile(cwd, project);
      }
    }
  }

  return report;
}
