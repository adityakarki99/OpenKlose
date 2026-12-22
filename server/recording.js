/**
 * Flows recorded by using the app: the user presses Record on a live page,
 * clicks through what they want to show, and each screen they pressed something
 * on becomes a card, in a row.
 *
 *   node.recorded: { flow, name, at, start, steps, leaves? }
 *     flow    the recording's id, shared by its cards
 *     name    what the flow is called
 *     at      1-based place in the row
 *     start   the address the recording began at
 *     steps   everything done to get to this screen from there
 *     leaves  what was pressed on it, for the arrow to the next
 *
 *   step: { kind: 'click' | 'fill' | 'choose' | 'key', element, label, value?, secret? }
 *
 * The card keeps a picture of the screen. The steps are what lets it be opened
 * live again (played back on the stage, never against a real backend), and what
 * tells the agent how the user got there.
 *
 * No Node or DOM imports: the page's bridge, the canvas and the CLI share this.
 */
import { isAllowedLiveUrl } from './storeCore.js';

export const STEP_KINDS = ['click', 'fill', 'choose', 'key'];
export const MAX_FRAMES = 40;
export const MAX_RECORDED_STEPS = 200;
export const MAX_VALUE_CHARS = 500;

const isText = (v) => typeof v === 'string';

/** Why a step can't be stored or played, or null. */
export function stepProblem(step) {
  if (!step || typeof step !== 'object' || !STEP_KINDS.includes(step.kind)) return `a recorded step must be one of ${STEP_KINDS.join(', ')}`;
  const el = step.element;
  if (!el || typeof el !== 'object' || !['tagName', 'text', 'classes', 'path'].every((k) => isText(el[k]))) return 'a recorded step needs the element it was done to';
  if (step.value !== undefined && (!isText(step.value) || step.value.length > MAX_VALUE_CHARS)) return `a recorded value must be text, at most ${MAX_VALUE_CHARS} characters`;
  if (step.label !== undefined && !isText(step.label)) return "a recorded step's label must be text";
  return null;
}

/** Why a card's `recorded` can't be stored, or null. */
export function recordedProblem(recorded) {
  if (recorded === undefined || recorded === null) return null;
  if (typeof recorded !== 'object' || Array.isArray(recorded)) return 'recorded must be an object';
  if (!isText(recorded.flow) || !recorded.flow) return 'recorded.flow must be the id of the recording';
  if (!Number.isInteger(recorded.at) || recorded.at < 1) return 'recorded.at must be a whole number from 1';
  if (!isAllowedLiveUrl(recorded.start)) return 'recorded.start must be an address on this machine';
  if (!Array.isArray(recorded.steps) || recorded.steps.length > MAX_RECORDED_STEPS) return `recorded.steps must be a list of at most ${MAX_RECORDED_STEPS}`;
  for (const step of recorded.steps) {
    const problem = stepProblem(step);
    if (problem) return problem;
  }
  return null;
}

const quoted = (text) => `“${String(text).slice(0, 60)}”`;

/** A step in words: `pressed “New event”`. */
export function stepText(step) {
  const what = step.label ? quoted(step.label) : `<${step.element?.tagName || 'element'}>`;
  if (step.kind === 'fill') return step.secret ? `filled in ${what}` : step.value ? `typed ${quoted(step.value)} in ${what}` : `cleared ${what}`;
  if (step.kind === 'choose') return `chose ${quoted(step.value ?? '')} in ${what}`;
  if (step.kind === 'key') return `pressed Enter in ${what}`;
  return `pressed ${what}`;
}

/** Steps in words, with typing in one field said once. */
export const stepsText = (steps) => tidySteps(steps).map(stepText);

const sameElement = (a, b) => a.element.locator === b.element.locator && a.element.tagName === b.element.tagName && a.element.path === b.element.path;

/** Without what a later step undid: only the last of what was typed into a field in one go counts. */
export function tidySteps(steps) {
  const out = [];
  for (const step of steps) {
    const last = out[out.length - 1];
    if (last && step.kind === 'fill' && last.kind === 'fill' && sameElement(last, step)) out[out.length - 1] = step;
    else out.push(step);
  }
  return out;
}

/**
 * The screens of a recording. `events` is what the page reported, in order:
 * `{ step, path, heading, picture }`, the picture taken just before the step
 * was done (null for typing, which doesn't leave the screen). `last` is the
 * screen when the recording was stopped: `{ path, heading, picture }`.
 *
 * Returns `[{ path, heading, picture, steps, leaves? }]`. A card can hold
 * MAX_RECORDED_STEPS, so what came after that many has no screen.
 */
export function screensOf(events, last) {
  const screens = [];
  const steps = [];
  for (const event of events) {
    if (event.step.kind === 'click' || event.step.kind === 'key') {
      screens.push({ path: event.path, heading: event.heading, picture: event.picture, steps: tidySteps(steps), leaves: event.step.label || 'Enter' });
    }
    steps.push(event.step);
  }
  screens.push({ ...last, steps: tidySteps(steps) });
  // Pressing something that changed nothing one can see is no screen of its own.
  const kept = screens
    .filter((s, i) => {
      const next = screens[i + 1];
      return !next || !s.picture || next.picture !== s.picture || next.path !== s.path;
    })
    .filter((s) => s.steps.length <= MAX_RECORDED_STEPS);
  // Too long to look at: the beginning and the end say the most.
  return kept.length <= MAX_FRAMES ? kept : [...kept.slice(0, MAX_FRAMES - 1), kept[kept.length - 1]];
}

export const FLOW_GAP = 160;
/** Above a recording: its name and the words on its arrows, still readable with the whole row in view. */
const ROOM_ABOVE = 560;

/** Where a recording goes: under everything that is on the canvas, from where its page stands. */
export function flowPlace(nodes, source) {
  return { x: source.x, y: Math.max(...nodes.map((n) => n.y + n.height)) + ROOM_ABOVE };
}

/**
 * The cards of a recording, in a row from `at`. `source` is the page card it
 * was made on; `newId` makes ids.
 */
export function recordedNodes({ screens, source, name, at, newId, routeOf = (/** @type {string} */ _path) => /** @type {string | null} */ (null), now = Date.now() }) {
  const flow = newId();
  const base = new URL(source.url).origin;
  // A heading can stay while the page's parts change, or stand on several pages: such a screen is called after what led to it.
  const names = screens.map((screen, i) => {
    const taken = screen.heading === screens[i - 1]?.heading || screens.slice(0, i).some((s) => s.heading === screen.heading && s.path !== screen.path);
    return (taken && screens[i - 1].leaves) || screen.heading;
  });
  return screens.map((screen, i) => {
    const pathname = screen.path.replace(/[?#].*$/, '');
    const route = routeOf(pathname);
    return {
      id: newId(),
      name: names[i] || pathname,
      description: `Screen ${i + 1} of the recorded flow “${name}”.`,
      status: 'sketch',
      url: base + screen.path,
      ...(route ? { route } : {}),
      ...(source.state ? { state: source.state } : {}),
      ...(screen.picture ? { snapshot: screen.picture } : {}),
      recorded: { flow, name, at: i + 1, start: source.url, steps: screen.steps, ...(screen.leaves ? { leaves: screen.leaves } : {}) },
      x: at.x + i * (source.width + FLOW_GAP),
      y: at.y,
      width: source.width,
      height: source.height,
      createdAt: now,
      updatedAt: now,
    };
  });
}

/** The recordings on a canvas, each with its cards in order: `[{ flow, name, frames: [node] }]`. */
export function recordingsOf(nodes) {
  const flows = new Map();
  for (const n of nodes || []) {
    if (!n.recorded) continue;
    if (!flows.has(n.recorded.flow)) flows.set(n.recorded.flow, { flow: n.recorded.flow, name: n.recorded.name, frames: [] });
    flows.get(n.recorded.flow).frames.push(n);
  }
  for (const f of flows.values()) f.frames.sort((a, b) => a.recorded.at - b.recorded.at || a.x - b.x);
  return [...flows.values()];
}

/** What was done between two cards of a recording: the second's steps, less those it shares with the first. */
export const stepsBetween = (before, after) => after.recorded.steps.slice(before ? before.recorded.steps.length : 0);

/** What an agent needs to know of a recorded screen: which one it is, where it is, and how the user got there. */
export const recordedBrief = (node) => ({ flow: node.recorded.name, screen: node.recorded.at, url: node.url, did: stepsText(node.recorded.steps) });
