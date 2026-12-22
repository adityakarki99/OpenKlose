// Runs first in every page of the app on the stage (server/stage.js serves it,
// with `__KLOSE_STAGE__` set above it). Requests to other machines go to the
// stand-ins; the world's storage starts as stage.json says. A Content-Security-
// Policy on the page refuses whatever gets past this.
(() => {
  const stage = window.__KLOSE_STAGE__;
  if (!stage || stage.on) return;
  stage.on = true;
  const own = new Set([location.origin, ...stage.appOrigins]);

  /** Where a request to `url` goes on the stage. */
  const reroute = (url) => {
    let u;
    try {
      u = new URL(url, document.baseURI);
    } catch {
      return url;
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return url;
    if (u.origin === location.origin) return url;
    if (own.has(u.origin)) return `${location.origin}${u.pathname}${u.search}`;
    return `${location.origin}/__klose/net?u=${encodeURIComponent(u.href)}`;
  };

  const fetch = window.fetch;
  window.fetch = function (input, init) {
    if (input instanceof Request) {
      const to = reroute(input.url);
      return to === input.url ? fetch.call(this, input, init) : fetch.call(this, new Request(to, input), { mode: 'cors', ...init });
    }
    return fetch.call(this, reroute(String(input)), init);
  };
  const open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    return open.call(this, method, reroute(String(url)), ...rest);
  };
  if (navigator.sendBeacon) {
    const beacon = navigator.sendBeacon.bind(navigator);
    navigator.sendBeacon = (url, data) => beacon(reroute(String(url)), data);
  }
  if (window.EventSource) {
    const Source = window.EventSource;
    window.EventSource = class extends Source {
      constructor(url, init) {
        super(reroute(String(url)), init);
      }
    };
  }

  const report = (what) => fetch.call(window, `${location.origin}/__klose/refused`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(what), keepalive: true }).catch(() => {});
  document.addEventListener('securitypolicyviolation', (e) => {
    if (e.effectiveDirective === 'connect-src' || e.effectiveDirective === 'form-action') report({ method: e.effectiveDirective === 'form-action' ? 'FORM' : 'CONNECT', url: e.blockedURI });
  });
  // A link out of the app stays where it is: the card would show someone else's page, or nothing,
  // and mailto: or tel: would start the user's own mail or phone app.
  document.addEventListener('click', (e) => {
    const link = e.target instanceof Element ? e.target.closest('a[href]') : null;
    if (!link || e.defaultPrevented || /^(blob|data|javascript|about):$/.test(link.protocol) || own.has(link.origin)) return;
    e.preventDefault();
    report({ method: 'LINK', url: link.href });
  });

  // The app sits in a frame of another site, where a browser only keeps cookies that say they may be there.
  const cookie = Object.getOwnPropertyDescriptor(Document.prototype, 'cookie');
  const setCookie = (value) => cookie.set.call(document, `${String(value).replace(/;\s*(samesite|domain)=[^;]*/gi, '').replace(/;\s*(secure|partitioned)\b/gi, '')}; SameSite=None; Secure; Partitioned`);
  const cookies = () => cookie.get.call(document).split('; ').filter((c) => c && !c.startsWith('__klose='));
  Object.defineProperty(document, 'cookie', { configurable: true, get: () => cookies().join('; '), set: setCookie });

  // A world starts from what stage.json says, once, and again after a reset.
  try {
    if (localStorage.getItem('__klose_world') !== stage.epoch) {
      localStorage.clear();
      sessionStorage.clear();
      for (const pair of cookies()) setCookie(`${pair.split('=')[0]}=; path=/; max-age=0`);
      indexedDB.databases?.().then((all) => all.forEach((db) => indexedDB.deleteDatabase(db.name))).catch(() => {});
      const text = (v) => (typeof v === 'string' ? v : JSON.stringify(v));
      for (const [k, v] of Object.entries(stage.localStorage)) localStorage.setItem(k, text(v));
      for (const [k, v] of Object.entries(stage.sessionStorage)) sessionStorage.setItem(k, text(v));
      for (const [k, v] of Object.entries(stage.cookies)) setCookie(`${k}=${encodeURIComponent(text(v))}; path=/`);
      setCookie(`__klose=${stage.epoch}; path=/`);
      localStorage.setItem('__klose_world', stage.epoch);
    }
  } catch {
    // Storage can be blocked for frames; the app then runs without what was to be in it.
  }

  // The canvas points at elements, pins comments and records flows through this.
  if (window.parent !== window) {
    const bridge = document.createElement('script');
    bridge.src = '/__klose/bridge.js';
    bridge.dataset.kloseBridge = '';
    document.head.appendChild(bridge);
  }
})();
