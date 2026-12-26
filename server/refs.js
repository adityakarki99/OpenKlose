/**
 * Pointing at other elements from inside a comment: "move this into @div".
 *
 * The words hold a name (`@div`), and the comment holds what that name is:
 *
 *   comment.refs / reply.refs: [{ name, element, nodeId?, variant? }]
 *
 * `nodeId` is there when the element is in another sketch than the comment, and
 * `variant` when it is in a version of the design rather than the original. A
 * reference counts only while its name is in the text, so deleting the word
 * deletes the reference. The canvas and the CLI share this.
 *
 * @typedef {{ tagName: string, text: string, classes: string, path: string, locator?: string }} ElementInfo
 * @typedef {{ name: string, element: ElementInfo, nodeId?: string, variant?: string }} ElementRef
 * @typedef {ElementRef & { around: ElementInfo[], step: number }} DraftRef  While it is written: the element clicked and those around it, and which of them is meant.
 */

// Not in the middle of a word: "me@div.com" points at nothing.
const MENTION = /(^|[^\w@])@([a-z][a-z0-9]*(?:-[a-z0-9]+)*)(?![\w-])/gi;

/**
 * The text in pieces, each either words or a reference in it.
 *
 * @template {ElementRef} T
 * @param {string} text
 * @param {T[]} [refs]
 * @returns {Array<{ text: string, ref?: T }>}
 */
export function splitRefs(text, refs = []) {
  const parts = [];
  let from = 0;
  for (const match of refs.length ? text.matchAll(MENTION) : []) {
    const ref = refs.find((r) => r.name === match[2]);
    if (!ref) continue;
    const start = match.index + match[1].length;
    if (start > from) parts.push({ text: text.slice(from, start) });
    from = start + 1 + ref.name.length;
    parts.push({ text: text.slice(start, from), ref });
  }
  if (from < text.length) parts.push({ text: text.slice(from) });
  return parts;
}

/**
 * The references the text still names, in the order it first names them.
 *
 * @template {ElementRef} T
 * @param {string} text
 * @param {T[]} [refs]
 * @returns {T[]}
 */
export const usedRefs = (text, refs) => [...new Set(splitRefs(text, refs).flatMap((part) => (part.ref ? [part.ref] : [])))];

/**
 * The reference the caret is on: in its name, at either end of it, or past the space put in after it.
 *
 * @template {ElementRef} T
 * @param {string} text
 * @param {T[]} refs
 * @param {number} caret
 * @returns {{ ref: T, end: number } | null}
 */
export function refAt(text, refs, caret) {
  let end = 0;
  for (const part of splitRefs(text, refs)) {
    const start = end;
    end += part.text.length;
    if (part.ref && caret >= start && (caret <= end || (caret === end + 1 && text[end] === ' '))) return { ref: part.ref, end };
  }
  return null;
}

/** What is saved of them. @param {string} text @param {DraftRef[]} [refs] @returns {ElementRef[]} */
export const savedRefs = (text, refs) => usedRefs(text, refs).map(({ around: _around, step: _step, ...ref }) => ref);

/** Every reference made in a comment and under it. @param {{ refs?: ElementRef[], replies?: { refs?: ElementRef[] }[] }} comment @returns {ElementRef[]} */
export const threadRefs = (comment) => [...(comment.refs || []), ...(comment.replies || []).flatMap((r) => r.refs || [])];

/** "div", then "div-2": the tag is what people call it. */
function nameFor(element, taken) {
  const tag = (element.tagName || '').toLowerCase();
  const base = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(tag) ? tag : 'element';
  let name = base;
  for (let n = 2; taken.some((r) => r.name === name); n++) name = `${base}-${n}`;
  return name;
}

const place = (ref) => JSON.stringify([ref.nodeId || '', ref.variant || '', ref.element.locator || [ref.element.path, ref.element.classes, ref.element.text]]);

/** Whether an "@" just typed, ending at `caret`, starts a reference. */
export const startsRef = (before, after, caret) => after.length === before.length + 1 && after[caret - 1] === '@' && (caret === 1 || /[\s([{"'“‘]/.test(after[caret - 2]));

/**
 * Puts a clicked element into the text at `at`, in place of the "@" typed there if there is one.
 * `known` are the references already made in the same conversation: one of those is named again, not made twice.
 *
 * @param {{ text: string, refs: DraftRef[], known?: ElementRef[], at: number, typed: boolean }} draft
 * @param {{ around: ElementInfo[], nodeId?: string, variant?: string }} clicked
 * @returns {{ text: string, refs: DraftRef[], caret: number }}
 */
export function insertRef({ text, refs, known = [], at, typed }, { around, nodeId, variant }) {
  const used = usedRefs(text, refs);
  const ref = { element: around[0], ...(nodeId ? { nodeId } : {}), ...(variant ? { variant } : {}) };
  const same = [...used, ...known].find((r) => place(r) === place(ref));
  const name = same?.name ?? nameFor(ref.element, [...used, ...known]);
  const head = text.slice(0, at);
  const tail = text.slice(at + (typed ? 1 : 0));
  const before = `${head}${head && !/[\s([{"'“‘]$/.test(head) ? ' ' : ''}@${name}`;
  const next = `${before}${/^[\s.,;:!?)\]}"'”’]/.test(tail) ? '' : ' '}${tail}`;
  return {
    text: next,
    refs: used.some((r) => r.name === name) ? used : [...used, { name, ...ref, around, step: 0 }],
    caret: before.length + (/^\s/.test(next.slice(before.length)) ? 1 : 0),
  };
}

/**
 * Means another of the elements around the one that was clicked. Its name follows, in the text too.
 *
 * @param {{ text: string, refs: DraftRef[], known?: ElementRef[] }} draft
 * @param {string} name
 * @param {number} step
 * @returns {{ text: string, refs: DraftRef[] }}
 */
export function stepRef({ text, refs, known = [] }, name, step) {
  const ref = refs.find((r) => r.name === name);
  const element = ref?.around[step];
  if (!ref || !element) return { text, refs };
  const renamed = nameFor(element, [...usedRefs(text, refs).filter((r) => r !== ref), ...known]);
  return {
    text: splitRefs(text, refs).map((part) => (part.ref === ref ? `@${renamed}` : part.text)).join(''),
    refs: refs.map((r) => (r === ref ? { ...r, name: renamed, element, step } : r)),
  };
}

/** Why a comment's or a reply's references can't be stored, or null. */
export function refsProblem(refs) {
  if (refs === undefined || refs === null) return null;
  const text = (value) => typeof value === 'string';
  const optional = (value) => value === undefined || text(value);
  const fine = (r) => r && text(r.name) && optional(r.nodeId) && optional(r.variant) && r.element && ['tagName', 'text', 'classes', 'path'].every((key) => text(r.element[key])) && optional(r.element.locator);
  return Array.isArray(refs) && refs.every(fine) ? null : 'every entry in "refs" needs a name and an element (tagName, text, classes, path)';
}
