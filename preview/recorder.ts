/**
 * Recording a flow in a live page, and playing one back. Part of the bridge
 * (bridge.ts); the canvas turns it on and keeps what it reports
 * (server/recording.js has the shape).
 *
 * Recording only watches: nothing the user does is held up or changed. The
 * picture of a screen is taken as something on it is pressed, before the page
 * has reacted, so it shows what the user saw and had typed.
 */
import { elementInfo, findElement } from '../lib/elementInfo.js';
import { MAX_VALUE_CHARS } from '../server/recording.js';

type Report = (event: { step: any; path: string; heading: string }, picture: boolean) => void;

const PRESSABLE =
  'a[href], button, summary, label, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="option"], [role="checkbox"], [role="switch"], [role="radio"], input[type="checkbox"], input[type="radio"], input[type="submit"], input[type="button"], input[type="image"]';
const TYPED = 'input:not([type="checkbox"]):not([type="radio"]):not([type="submit"]):not([type="button"]):not([type="image"]):not([type="reset"]):not([type="file"]):not([type="hidden"]), textarea, [contenteditable=""], [contenteditable="true"]';
/** Never kept, whatever is in them. */
const SECRET = 'input[type="password"], input[autocomplete*="password"], input[autocomplete="one-time-code"], input[autocomplete^="cc-"]';

const words = (text: string | null | undefined) => (text || '').replace(/\s+/g, ' ').trim().slice(0, 60);

/** What an element is called on screen. */
export function labelFor(el: HTMLElement): string {
  const by = el.getAttribute('aria-labelledby');
  const named = by && by.split(/\s+/).map((id) => document.getElementById(id)?.textContent).join(' ');
  const labels = (el as HTMLInputElement).labels;
  const own = el.matches(TYPED) || el instanceof HTMLSelectElement ? '' : (el as HTMLInputElement).value && el instanceof HTMLInputElement && /submit|button/.test(el.type) ? el.value : el.innerText;
  return (
    words(el.getAttribute('aria-label')) || words(named) || words(labels?.[0] && withoutControls(labels[0])) || words(own) ||
    words(el.getAttribute('placeholder')) || words(el.getAttribute('title')) || words(el.querySelector('img[alt]')?.getAttribute('alt')) || words(el.getAttribute('name'))
  );
}

/** A label's words, not those of the field inside it. */
function withoutControls(label: HTMLLabelElement) {
  const copy = label.cloneNode(true) as HTMLElement;
  copy.querySelectorAll('input, select, textarea, button').forEach((c) => c.remove());
  return copy.textContent;
}

export const whereNow = () => {
  const shown = (selector: string, inside: ParentNode = document) => Array.from(inside.querySelectorAll<HTMLElement>(selector)).filter((el) => el.getClientRects().length > 0);
  // The dialog on top, when it holds the page: one that lies beside it (aria-modal="false", or a plain role) is part of it.
  const dialog = shown('dialog:modal, [aria-modal="true"]').pop();
  const heading = dialog ? words(dialog.getAttribute('aria-label')) || words(document.getElementById(dialog.getAttribute('aria-labelledby') || '')?.textContent) || words(shown('h1, h2, h3', dialog)[0]?.innerText) : '';
  return { path: location.pathname + location.search + location.hash, heading: heading || words(shown('h1')[0]?.innerText) || words(document.title) };
};

/** What a press on `target` is a press of: the button or link around it, or whatever looks pressable. */
function pressed(target: HTMLElement): HTMLElement | null {
  const known = target.closest<HTMLElement>(PRESSABLE);
  if (known) {
    if (known instanceof HTMLLabelElement) {
      // Pressing a field's label only puts the cursor in it.
      if (known.control?.matches(TYPED) || known.control instanceof HTMLSelectElement) return null;
      return known.control ? (known.control as HTMLElement) : null;
    }
    return known;
  }
  if (target.closest(TYPED) || target.closest('select')) return null;
  let el: HTMLElement | null = target;
  if (getComputedStyle(el).cursor !== 'pointer') return null;
  while (el.parentElement && el.parentElement !== document.body && getComputedStyle(el.parentElement).cursor === 'pointer') el = el.parentElement;
  return el;
}

const isSecret = (el: Element) => el.matches(SECRET);
const valueOf = (el: HTMLElement) => ('value' in el ? String((el as HTMLInputElement).value) : el.innerText);

/** Starts watching. `flush` reports what is being typed, `stop` ends it. */
export function record(root: HTMLElement, report: Report): { flush: () => void; stop: () => void } {
  let typing: HTMLElement | null = null; // the field with something in it not reported yet
  let lastPress = { el: null as HTMLElement | null, at: 0 };

  const step = (kind: string, el: HTMLElement, more = {}) => ({ kind, element: elementInfo(el, root), label: labelFor(el), ...more });
  const flush = () => {
    const el = typing;
    typing = null;
    if (!el?.isConnected) return;
    report({ step: isSecret(el) ? step('fill', el, { secret: true }) : step('fill', el, { value: valueOf(el).slice(0, MAX_VALUE_CHARS) }), ...whereNow() }, false);
  };

  const onInput = (event: Event) => {
    const el = event.target as HTMLElement;
    if (el instanceof HTMLSelectElement) return;
    if (!el.matches?.(TYPED)) return;
    if (typing && typing !== el) flush();
    typing = el;
  };
  const onChange = (event: Event) => {
    const el = event.target as HTMLElement;
    if (el instanceof HTMLSelectElement) report({ step: step('choose', el, { value: el.selectedOptions[0]?.text.trim() ?? '' }), ...whereNow() }, false);
    else if (el === typing) flush();
  };
  const onClick = (event: MouseEvent) => {
    if (!event.isTrusted) return;
    const el = pressed(event.target as HTMLElement);
    if (!el || (el as HTMLButtonElement).disabled) return;
    // A press on a label comes again as one on what it labels.
    if (lastPress.el === el && event.timeStamp - lastPress.at < 40) return;
    lastPress = { el, at: event.timeStamp };
    flush();
    report({ step: step('click', el), ...whereNow() }, true);
  };
  const onKey = (event: KeyboardEvent) => {
    if (!event.isTrusted || event.key !== 'Enter' || event.isComposing || event.shiftKey) return;
    const el = event.target as HTMLElement;
    if (!el.matches?.(TYPED)) return; // on a button, Enter comes as a click
    const form = (el as HTMLInputElement).form;
    if (el instanceof HTMLInputElement && form?.querySelector('button:not([type="button"]):not([type="reset"]), input[type="submit"]')) return; // so does this: the form's button is pressed
    if (el instanceof HTMLTextAreaElement && !event.metaKey && !event.ctrlKey && !el.matches('[data-enter-sends]')) {
      // A new line, unless the page takes it for something else.
      window.setTimeout(() => event.defaultPrevented && report({ step: step('key', el), ...whereNow() }, true), 0);
      return;
    }
    flush();
    report({ step: step('key', el), ...whereNow() }, true);
  };

  const events: [string, any][] = [['input', onInput], ['change', onChange], ['click', onClick], ['keydown', onKey]];
  events.forEach(([name, handler]) => document.addEventListener(name, handler, true));
  const stop = () => {
    flush();
    events.forEach(([name, handler]) => document.removeEventListener(name, handler, true));
  };
  return { flush, stop };
}

// ── Playing back ────────────────────────────────────────────────────────────

const FIND_MS = 8000;
const pause = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

/** Until nothing on the page has changed for a moment, but not for long: some pages never rest. */
export async function settled(quiet = 200, most = 2500) {
  let last = performance.now();
  const observer = new MutationObserver(() => (last = performance.now()));
  observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, characterData: true });
  const start = performance.now();
  while (performance.now() - last < quiet && performance.now() - start < most) await pause(40);
  observer.disconnect();
}

const usable = (el: HTMLElement) => el.getClientRects().length > 0 && !(el as HTMLButtonElement).disabled;

/** The element of a step, once it is there and can be used. */
async function waitFor(root: HTMLElement, step: any): Promise<HTMLElement> {
  const start = performance.now();
  for (;;) {
    const at = findElement(root, step.element) as HTMLElement | null;
    // Something else can stand where it stood: its name decides, once the page has had time.
    const right = at && usable(at) && (!step.label || labelFor(at) === step.label);
    if (right) return at;
    const named = step.label
      ? Array.from(root.querySelectorAll<HTMLElement>(step.element.tagName)).filter((el) => usable(el) && labelFor(el) === step.label)
      : [];
    if (named.length === 1 || (named.length && performance.now() - start > 1500)) return named[0];
    if (performance.now() - start > FIND_MS) {
      if (at && usable(at)) return at;
      throw new Error(step.label ? `“${step.label}” isn't on this page` : `What was pressed here isn't on this page`);
    }
    await pause(80);
  }
}

/** Puts text in a field the way typing does, so the page's own code notices. */
function type(el: HTMLElement, value: string) {
  el.focus();
  if (!('value' in el)) {
    el.innerText = value;
  } else {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
  }
  el.dispatchEvent(new InputEvent('input', { bubbles: true, data: value, inputType: 'insertText' }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

/** Does one recorded step. Throws when what it was done to isn't there. */
export async function act(root: HTMLElement, step: any) {
  const el = await waitFor(root, step);
  el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  if (step.kind === 'fill') {
    type(el, step.secret ? 'stand-in-password' : step.value ?? '');
  } else if (step.kind === 'choose') {
    const option = Array.from((el as HTMLSelectElement).options || []).find((o) => o.text.trim() === step.value);
    if (!option) throw new Error(`“${step.value}” isn't one of the choices in “${step.label}”`);
    type(el, option.value);
  } else if (step.kind === 'key') {
    el.focus();
    const key = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true } as KeyboardEventInit;
    const goOn = el.dispatchEvent(new KeyboardEvent('keydown', key));
    el.dispatchEvent(new KeyboardEvent('keyup', key));
    if (goOn && el instanceof HTMLInputElement) el.form?.requestSubmit();
  } else {
    const { left, top, width, height } = el.getBoundingClientRect();
    const at = { bubbles: true, cancelable: true, composed: true, clientX: left + width / 2, clientY: top + height / 2, button: 0, detail: 1 };
    // Menus and dialogs often open on the way down.
    el.dispatchEvent(new PointerEvent('pointerdown', { ...at, buttons: 1, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
    el.dispatchEvent(new MouseEvent('mousedown', { ...at, buttons: 1 }));
    el.focus?.();
    el.dispatchEvent(new PointerEvent('pointerup', { ...at, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
    el.dispatchEvent(new MouseEvent('mouseup', at));
    el.click();
  }
  await settled();
}
