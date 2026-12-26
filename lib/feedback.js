/**
 * Text helpers for sketch feedback: how a comment's element is described, and
 * the block of text "Copy feedback for agent" puts on the clipboard.
 *
 * Kept dependency-free so the wording the agent reads can be tested without a
 * browser.
 *
 * @typedef {{ tagName: string, text: string, classes: string, path: string, locator?: string }} ElementInfo
 * @typedef {{ kind: 'copy' | 'visual' | 'layout' | 'behaviour' | 'scope', effort: 'quick' | 'moderate' | 'rethink', kindConfidence?: number | null, effortConfidence?: number | null, key?: string, model?: string, at?: string }} Triage
 * @typedef {{ id: string, text: string, by?: 'agent' | 'user', createdAt: number, refs?: import('../server/refs.js').ElementRef[] }} Reply
 * @typedef {{ id: string, text: string, createdAt: number, by?: 'agent' | 'user', replies?: Reply[], variant?: string, element?: ElementInfo, refs?: import('../server/refs.js').ElementRef[], sentAt?: number, resolvedAt?: number, resolution?: string, triage?: Triage }} SketchComment
 * @typedef {{ id: string, name?: string, note?: string, code: string, chosen?: boolean, sentAt?: number }} Variant
 * @typedef {{ id: string, name: string, comments?: SketchComment[], variants?: Variant[], status?: string, url?: string, route?: string, builtFilePath?: string }} SketchNode
 */
import { recordedBrief } from '../server/recording.js';
import { isAgent, isFeedback, isForUser, threadStatus } from '../server/thread.js';
import { chosenVariant, variantLetter } from '../server/variants.js';

export { isAgent, isForUser };

/** A box's text is that of everything in it, a line each. */
const oneLine = (/** @type {string} */ text) => text.replace(/\s+/g, ' ');

/**
 * A short label for a comment's element, as shown on chips.
 * @param {ElementInfo} el
 * @returns {string}
 */
export function describeElement(el) {
  const label = el.text ? `"${oneLine(el.text).slice(0, 40)}"` : el.path || el.tagName;
  if (!el.tagName) return label;
  return `<${el.tagName}> ${label}`;
}

/**
 * The full element description the agent gets.
 * @param {ElementInfo} el
 * @returns {string}
 */
export function elementDetailLine(el) {
  const bits = el.tagName ? [`<${el.tagName}>`] : [];
  if (el.text) bits.push(`text "${oneLine(el.text)}"`);
  if (el.path) bits.push(`path ${el.path}`);
  if (el.classes) bits.push(`classes "${el.classes}"`);
  return bits.join(', ');
}

/**
 * "6h ago" style age of a timestamp.
 * @param {number} ts
 * @param {number} [now]
 * @returns {string}
 */
export function timeAgo(ts, now = Date.now()) {
  const mins = Math.floor((now - ts) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

/**
 * Where a comment is in the loop with the agent:
 * 'new' = the user said something the agent hasn't been handed, 'sent' = copied
 * for the agent and waiting on it, 'agent' = the agent spoke last, 'resolved' =
 * the agent (or the user) marked it addressed.
 * @param {SketchComment} c
 * @returns {'new' | 'sent' | 'agent' | 'resolved'}
 */
export const commentStatus = (c) => /** @type {any} */ (threadStatus(c));

/**
 * The comments still waiting on something (new or sent), in order. Pins, the
 * tray and the copied text all number comments by their place in this list.
 * @param {SketchComment[] | undefined} comments
 * @returns {SketchComment[]}
 */
export function openComments(comments) {
  return (comments || []).filter((c) => !c.resolvedAt);
}

/** @param {SketchComment[] | undefined} comments */
export function resolvedComments(comments) {
  return (comments || []).filter((c) => !!c.resolvedAt);
}

/**
 * How many open comments across these sketches the agent hasn't been given yet.
 * @param {SketchNode[]} nodes
 */
export function countNew(nodes) {
  return nodes.reduce((sum, n) => sum + openComments(n.comments).filter((c) => commentStatus(c) === 'new').length + (freshChoice(n) ? 1 : 0), 0);
}

/** A version the user picked of something real, that the agent hasn't been told about. @param {SketchNode} n */
const freshChoice = (n) => {
  const chosen = chosenVariant(n);
  return !!chosen && !chosen.sentAt;
};

/** How many things the agent could be handed: what the user said and is open, and the versions they picked. @param {SketchNode[]} nodes */
export function countForAgent(nodes) {
  return nodes.reduce((sum, n) => sum + openComments(n.comments).filter(isFeedback).length + (chosenVariant(n) ? 1 : 0), 0);
}

/** How many open comments wait on the user. @param {SketchNode[]} nodes */
export function countForUser(nodes) {
  return nodes.reduce((sum, n) => sum + openComments(n.comments).filter(isForUser).length, 0);
}

/** @param {SketchNode[]} nodes */
export function countOpen(nodes) {
  return nodes.reduce((sum, n) => sum + openComments(n.comments).length, 0);
}

/**
 * Stamps `sentAt` on the comments a copy just handed to the agent. Returns the
 * same node object when nothing on it changed, so callers can skip no-op saves.
 * @template {SketchNode} T
 * @param {T[]} nodes
 * @param {Set<string>} commentIds
 * @param {number} [now]
 * @returns {T[]}
 */
export function markSent(nodes, commentIds, now = Date.now()) {
  const isNew = (/** @type {SketchComment} */ c) => commentIds.has(c.id) && commentStatus(c) === 'new';
  return nodes.map((n) => {
    const chosen = freshChoice(n) && commentIds.has(chosenVariant(n).id);
    if (!chosen && !(n.comments || []).some(isNew)) return n;
    return {
      ...n,
      ...(n.comments ? { comments: n.comments.map((c) => (isNew(c) ? { ...c, sentAt: now } : c)) } : {}),
      ...(chosen ? { variants: (n.variants || []).map((v) => (v.chosen ? { ...v, sentAt: now } : v)) } : {}),
    };
  });
}

/**
 * Which comments a copy should carry. With any new comments it carries only
 * those (the agent already has the rest); with none, it re-sends everything
 * still open, so the button always does something useful.
 * @param {SketchNode[]} nodes
 * @returns {{ newOnly: boolean, ids: Set<string> }}
 */
export function commentsToSend(nodes) {
  const newOnly = countNew(nodes) > 0;
  const ids = new Set();
  for (const n of nodes) {
    for (const c of openComments(n.comments)) if (newOnly ? commentStatus(c) === 'new' : isFeedback(c)) ids.add(c.id);
    const chosen = chosenVariant(n);
    if (chosen && (!newOnly || !chosen.sentAt)) ids.add(chosen.id);
  }
  return { newOnly, ids };
}

/** Jev's triage of a comment, as a short label: "quick · visual". */
export function triageLine(triage) {
  return `${triage.effort} · ${triage.kind}`;
}

/**
 * How the open comments across these sketches break down by effort, once
 * Jev has triaged them: { quick, moderate, rethink, untriaged, triaged }.
 * @param {SketchNode[]} nodes
 */
export function triageSummary(nodes) {
  const out = { quick: 0, moderate: 0, rethink: 0, untriaged: 0, triaged: 0 };
  for (const n of nodes) {
    for (const c of openComments(n.comments)) {
      const effort = c.triage?.effort;
      if (effort && effort in out) {
        out[effort]++;
        out.triaged++;
      } else out.untriaged++;
    }
  }
  return out;
}

/** "3 quick · 1 rethink", or an empty string when nothing is triaged. */
export function triageSummaryLine(nodes) {
  const s = triageSummary(nodes);
  const parts = [];
  if (s.quick) parts.push(`${s.quick} quick`);
  if (s.moderate) parts.push(`${s.moderate} moderate`);
  if (s.rethink) parts.push(`${s.rethink} rethink`);
  return parts.join(' · ');
}

const CLOSING_LINE =
  'Please address this feedback — use `npx klose project get <id>` to read the current sketch, `npx klose project update-node` to update it, and `npx klose resolve <projectId> <nodeId> <commentId...>` to mark each comment you addressed. To ask something back, `npx klose comment reply`; to offer other versions, `npx klose variant add`.';

/**
 * What each `@name` in a comment or a reply is, and where, unless that is where the comment is.
 * @param {{ refs?: import('../server/refs.js').ElementRef[] }} said
 * @param {{ node: SketchNode, variant?: string, sketches: SketchNode[] }} at
 */
function refLines({ refs = [] }, { node, variant, sketches }) {
  return refs.map((ref) => {
    const other = ref.nodeId ? sketches.find((n) => n.id === ref.nodeId) : null;
    const home = ref.nodeId ? other : node;
    const known = (/** @type {string | undefined} */ id) => (home?.variants?.some((v) => v.id === id) ? id : undefined);
    const version = known(ref.variant);
    const where = [];
    if (version !== (ref.nodeId ? undefined : known(variant))) where.push(version ? `version ${variantLetter(home, version)} (variant ${version})` : 'the original version');
    if (ref.nodeId) where.push(other ? `the "${other.name || 'Untitled sketch'}" sketch (node ${ref.nodeId})` : `a sketch that is gone (node ${ref.nodeId})`);
    return `   ↳ @${ref.name} is: ${elementDetailLine(ref.element)}${where.length ? `, in ${where.join(' of ')}` : ''}`;
  });
}

/**
 * @param {SketchNode} node
 * @param {(c: any) => boolean} include
 * @param {string[]} lines
 * @param {SketchNode[]} sketches
 */
function pushComments(node, include, lines, sketches) {
  const chosen = chosenVariant(node);
  if (chosen && include(chosen)) {
    const where = node.builtFilePath || (node.route ? `the ${node.route} page` : 'the real page');
    lines.push(`Build version ${variantLetter(node, chosen.id)}${chosen.name ? ` "${chosen.name}"` : ''} into ${where}: the user picked it. Its code: \`npx klose variant list <projectId> ${node.id}\` (variant ${chosen.id}). Then \`npx klose variant built <projectId> ${node.id}\`.`);
  }
  openComments(node.comments).forEach((c, i) => {
    if (!include(c)) return;
    lines.push(`${i + 1}. ${isAgent(c) ? 'You said: ' : ''}${c.text} [comment ${c.id}]`);
    if (c.variant) lines.push(`   ↳ about version ${variantLetter(node, c.variant)} (variant ${c.variant})`);
    if (c.element) lines.push(`   ↳ targets element: ${elementDetailLine(c.element)}`);
    const at = { node, variant: c.variant, sketches };
    lines.push(...refLines(c, at));
    for (const r of c.replies || []) lines.push(`   ↳ ${isAgent(r) ? 'you' : 'the user'} replied: ${r.text}`, ...refLines(r, at));
    if (c.triage) lines.push(`   ↳ triage: ${triageLine(c.triage)}`);
  });
}

/** Which page of the app a card is, and for a screen of a recorded flow how the user got to it. */
function whereLines(node) {
  const lines = [];
  if (node.route && node.url) lines.push(`This is the app's own page ${node.route}: change it in the app's source.`);
  if (node.recorded) {
    const { flow, screen, did } = recordedBrief(node);
    lines.push(`Screen ${screen} of the recorded flow "${flow}"${did.length ? `. How the user got here: ${did.join(', then ')}.` : ', where it starts.'}`);
  }
  return lines;
}

/**
 * The clipboard text for one sketch, or for every sketch that has feedback.
 *
 * Comment numbers match the pins on the canvas: they count within a sketch,
 * so "2" in the text is the pin labelled 2 on that sketch's preview.
 *
 * Resolved comments are left out. `only`, when given, narrows the text to
 * those comment ids (a copy of just the new ones) while keeping each
 * comment's number, so it still matches its pin.
 *
 * `sketches` are all the project's, for naming the ones a comment points into.
 *
 * @param {{ projectId: string, projectName: string, nodes: SketchNode[], only?: Set<string>, sketches?: SketchNode[] }} input
 * @returns {string}
 */
export function buildFeedbackText({ projectId, projectName, nodes, only, sketches = nodes }) {
  const lines = [];
  // Resolved comments are done; they never go back to the agent.
  const include = (/** @type {any} */ c) => !c.resolvedAt && ('code' in c || isFeedback(c)) && (!only || only.has(c.id));
  const withFeedback = nodes.filter((n) => openComments(n.comments).some(include) || (chosenVariant(n) && include(chosenVariant(n))));

  if (nodes.length === 1) {
    const node = nodes[0];
    lines.push(`Feedback on the "${node.name || 'Untitled sketch'}" sketch (project "${projectName}", id ${projectId}, node ${node.id}):`);
    lines.push(...whereLines(node));
    lines.push('');
    if (withFeedback.length === 0) lines.push('(no comments left yet)');
    else pushComments(node, include, lines, sketches);
  } else {
    lines.push(`Feedback on ${withFeedback.length} sketch${withFeedback.length === 1 ? '' : 'es'} (project "${projectName}", id ${projectId}):`);
    if (withFeedback.length === 0) {
      lines.push('');
      lines.push('(no comments left yet)');
    }
    for (const node of withFeedback) {
      lines.push('');
      lines.push(`## "${node.name || 'Untitled sketch'}" (node ${node.id})`);
      lines.push(...whereLines(node));
      pushComments(node, include, lines, sketches);
    }
  }

  lines.push('');
  lines.push(CLOSING_LINE);
  return lines.join('\n');
}

/**
 * The clipboard text that asks the agent to draw a sketch that has only been described.
 * @param {{ projectId: string, projectName: string, node: { id: string, name?: string, description?: string, notes?: string } }} input
 * @returns {string}
 */
export function buildDrawText({ projectId, projectName, node }) {
  return [
    `Draw the "${node.name || 'Untitled sketch'}" sketch on the canvas (project "${projectName}", id ${projectId}, node ${node.id}). It is empty so far. What it should be:`,
    '',
    (node.description || '').trim(),
    ...(node.notes?.trim() ? ['', `Notes: ${node.notes.trim()}`] : []),
    '',
    `Put its preview code on that same sketch with \`npx klose project update-node ${projectId} ${node.id}\`; don't add a second one.`,
  ].join('\n');
}
