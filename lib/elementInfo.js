/**
 * Describing and finding elements inside a preview, shared by the sandbox
 * (preview-runtime.tsx) and the bridge a live page loads (preview/bridge.ts),
 * so a comment made in one is pinned the same way as in the other.
 *
 * Both run in a DOM; `root` is the element a locator is measured from (the
 * sandbox's #root, or the live page's <body>).
 */
import { elementLabel } from './elementWords.js';
import { locatorFor, pickBestCandidate, resolveLocator } from './pins.js';

/**
 * A short ancestor breadcrumb of tag names, e.g. "div > div > button".
 *
 * @param {Element} element
 * @param {Element} root
 * @returns {string}
 */
export function describePath(element, root) {
  const parts = [];
  let current = element;
  while (current?.tagName && current !== root && parts.length < 5) {
    parts.unshift(current.tagName.toLowerCase());
    current = current.parentElement;
  }
  return parts.join(' > ');
}

/**
 * What a comment stores about the element it points at (`SelectedElementInfo`).
 *
 * @param {HTMLElement} element
 * @param {Element} root
 */
export function elementInfo(element, root) {
  return {
    tagName: (element.tagName || '').toLowerCase(),
    text: (element.innerText || element.textContent || '').trim().slice(0, 100),
    classes: (typeof element.className === 'string' ? element.className : '').trim().slice(0, 200),
    path: describePath(element, root),
    locator: locatorFor(element, root),
  };
}

/**
 * What the hover outline calls an element, in the words its comment will use.
 * Put above the element, or just inside it at the top edge of the frame.
 *
 * @param {HTMLElement} label
 * @param {HTMLElement} element
 */
export function labelElement(label, element) {
  label.textContent = elementLabel({ tagName: element.tagName.toLowerCase(), classes: classAttribute(element), text: element.innerText || element.textContent || '' });
  label.style.top = element.getBoundingClientRect().top < 18 ? '0' : '-18px';
}

const MAX_TARGETS = 6;

/** @param {Element} el */
const classAttribute = (el) => (el.getAttribute('class') || '').trim();

/** How an element comes out on screen, whether or not its own classes say so. @param {Element} el */
function lookOf(el) {
  const style = getComputedStyle(el);
  return { color: style.color, background: style.backgroundColor, border: style.borderTopColor, size: style.fontSize, weight: style.fontWeight, align: style.textAlign };
}

/**
 * A clicked element and its ancestors, nearest first, with what the style
 * panel needs to find each in the sketch's code (`StyleTarget[]`).
 *
 * @param {HTMLElement} element
 * @param {Element} root
 */
export function styleTargets(element, root) {
  const targets = [];
  for (let el = /** @type {HTMLElement | null} */ (element); el && el !== root && targets.length < MAX_TARGETS; el = el.parentElement) {
    const fullClasses = classAttribute(el);
    const alike = Array.from(root.getElementsByTagName(el.tagName)).filter((other) => classAttribute(other) === fullClasses);
    targets.push({ ...elementInfo(el, root), fullClasses, fullText: (el.textContent || '').trim(), index: alike.indexOf(el), count: alike.length, look: lookOf(el) });
  }
  return targets;
}

/** The innermost element whose whole text is `text`: how the agent, which can't click, says what it means. */
function elementSaying(root, text) {
  const says = (el) => (el.textContent || '').trim().replace(/\s+/g, ' ') === text;
  let found = Array.from(root.querySelectorAll('*')).find(says) || null;
  for (let inner = found; inner; inner = Array.from(inner.children).find(says) || null) found = inner;
  return found;
}

/**
 * The element a saved `SelectedElementInfo` points at, or null when it is gone.
 *
 * @param {Element} root
 * @param {ReturnType<typeof elementInfo>} info
 * @returns {Element | null}
 */
export function findElement(root, info) {
  const byLocator = /** @type {Element | null} */ (resolveLocator(root, info.locator || ''));
  if (byLocator && byLocator.tagName.toLowerCase() === info.tagName) return byLocator;
  if (!info.tagName && info.text) return elementSaying(root, info.text);
  if (!info.tagName || !/^[a-z][a-z0-9-]*$/.test(info.tagName)) return null;
  const elements = /** @type {HTMLElement[]} */ (Array.from(root.querySelectorAll(info.tagName)));
  const index = pickBestCandidate(
    elements.map((el) => elementInfo(el, root)),
    info
  );
  return index >= 0 ? elements[index] : null;
}

/**
 * Where each commented element is, in the frame's own pixels (`PinPosition[]`).
 *
 * @param {Element} root
 * @param {Array<{ id: string, element: ReturnType<typeof elementInfo> }>} targets
 */
export function measurePins(root, targets) {
  return targets.map(({ id, element }) => {
    const el = findElement(root, element);
    if (!el) return { id, found: false };
    const rect = el.getBoundingClientRect();
    return { id, found: true, x: rect.left, y: rect.top, width: rect.width, height: rect.height };
  });
}
