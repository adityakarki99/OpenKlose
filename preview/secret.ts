/**
 * What must never be kept of a page: passwords, card numbers, one-time codes,
 * tokens. A recording's steps and pictures are saved in the project and can be
 * shared, so both leave these out (recorder.ts, screenshot.ts).
 */

const TYPED = 'input, textarea, [contenteditable=""], [contenteditable="true"]';
const NAMED =
  /(^|[^a-z])(pass|passwd|password|passcode|passphrase|pwd|cvc|cvv|cvn|csc|security code|card (number|no|num)|cc (number|num)|otp|totp|mfa|one time|verification code|auth code|pin|pin code|ssn|social security|iban|account number|routing number|api key|access key|private key|secret|token)([^a-z]|$)/;
/** `cardNumber`, `card-number` and `Card number` read the same. */
const plain = (text: string | null | undefined) => (text || '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[\s_\-.[\]]+/g, ' ').toLowerCase();

/** Fields that were a password's once: "Show password" makes one look like any other. */
const once = new WeakSet<Element>();
const remember = (from: ParentNode) => from.querySelectorAll('input[type="password"]').forEach((el) => once.add(el));
export function watchPasswords(doc: Document) {
  remember(doc);
  new MutationObserver((changes) => {
    for (const change of changes) {
      if (change.type === 'attributes') {
        if (change.oldValue?.toLowerCase() === 'password' || (change.target as Element).matches('input[type="password"]')) once.add(change.target as Element);
      } else {
        change.addedNodes.forEach((n) => {
          if (!(n instanceof Element)) return;
          if (n.matches('input[type="password"]')) once.add(n);
          remember(n);
        });
      }
    }
  }).observe(doc.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['type'], attributeOldValue: true });
}

/** What kind of secret goes in a field, or null when it is an ordinary one. */
function secretKind(el: Element): 'password' | 'card' | 'expiry' | 'code' | 'other' | null {
  if (!el.matches(TYPED)) return null;
  if (once.has(el) || el.matches('input[type="password"]')) return 'password';
  if (el instanceof HTMLInputElement && /^(checkbox|radio|submit|button|reset|image|file|hidden|range|color)$/.test(el.type)) return null;
  const purpose = (el.getAttribute('autocomplete') || '').toLowerCase().split(/\s+/);
  if (purpose.some((p) => p.endsWith('password'))) return 'password';
  if (purpose.includes('one-time-code') || purpose.includes('cc-csc')) return 'code';
  if (purpose.includes('cc-number')) return 'card';
  if (purpose.some((p) => p.startsWith('cc-exp'))) return 'expiry';
  if (purpose.some((p) => p.startsWith('cc-'))) return 'other';
  const names = [el.getAttribute('name'), el.id, el.getAttribute('aria-label'), el.getAttribute('placeholder'), ...Array.from((el as HTMLInputElement).labels || [], (l) => l.textContent)];
  const found = names.map((n) => NAMED.exec(plain(n))?.[2]).find(Boolean);
  if (!found) return null;
  if (/^pass|^pwd/.test(found)) return 'password';
  if (/^(card|cc) /.test(found)) return 'card';
  if (/^(cv|csc|security|otp|totp|mfa|one|verification|auth|pin)/.test(found)) return 'code';
  return 'other';
}

export const isSecret = (el: Element) => secretKind(el) !== null;

/** Something of the right shape to fill in when a flow is played back. */
export const standInFor = (el: Element) => ({ card: '4242 4242 4242 4242', expiry: '12/34', code: '123456', password: 'stand-in-password', other: 'stand-in' })[secretKind(el) || 'password'];

const SECRET_PARAM = /^(code|sig|signature|auth|authorization|session id|sid|jwt|ticket|credential|refresh)$/;
const hideIn = (query: string) =>
  query.replace(/([^?&#=]+)=([^&#]*)/g, (all, name) => {
    let read = name;
    try {
      read = decodeURIComponent(name);
    } catch {
      // Read as it is written.
    }
    return SECRET_PARAM.test(plain(read)) || NAMED.test(plain(read)) ? `${name}=stand-in` : all;
  });

/** A page's own address without the tokens and codes in it. */
export const safePath = ({ pathname, search, hash }: { pathname: string; search: string; hash: string }) => pathname + hideIn(search) + hideIn(hash);
