// Loaded into the app's dev server (NODE_OPTIONS=--require …) while it runs on
// the stage (server/stage.js). Code on the server side of the app reaches out
// too: a page that fetches while it renders, an API route that sends an email.
// Here those calls go to the same stand-ins the page's own requests do, and a
// connection to any machine but this one is refused.
//
// What this can't see is code that opens connections without Node: a native
// database engine, or another program the dev server starts that isn't Node.
'use strict';
const settings = process.env.KLOSE_STAGE ? JSON.parse(process.env.KLOSE_STAGE) : null;
if (settings && !globalThis.__kloseStage) {
  globalThis.__kloseStage = true;
  const net = require('node:net');
  const http = require('node:http');
  const https = require('node:https');
  const Module = require('node:module');
  const path = require('node:path');
  const { AsyncLocalStorage } = require('node:async_hooks');

  const isLocal = (host) => {
    const name = String(host || 'localhost').toLowerCase().replace(/^\[|\]$/g, '');
    return name === 'localhost' || name.endsWith('.localhost') || name === '::1' || name === '0.0.0.0' || name === '::' || (net.isIPv4(name.replace(/^::ffff:/, '')) && /^(::ffff:)?127\./.test(name));
  };
  const allowed = (host, port) =>
    settings.allow.some((entry) => {
      const [want, wantPort] = entry.toLowerCase().split(':');
      if (wantPort && Number(wantPort) !== Number(port)) return false;
      const name = String(host).toLowerCase();
      return want.startsWith('*.') ? name.endsWith(want.slice(1)) : name === want;
    });

  // Which world a request to the dev server came from, so what it fetches while
  // answering is answered from the same one.
  const current = new AsyncLocalStorage();
  const emit = http.Server.prototype.emit;
  http.Server.prototype.emit = function (event, req, ...rest) {
    if (event !== 'request' || !req?.headers) return emit.call(this, event, req, ...rest);
    return current.run(req.headers['x-klose-world'] || '', () => emit.call(this, event, req, ...rest));
  };
  const standIn = (url) => `http://127.0.0.1:${settings.port}/__klose/net?from=server&w=${encodeURIComponent(current.getStore() || '')}&u=${encodeURIComponent(url)}`;

  // ── fetch ──
  const realFetch = globalThis.fetch;
  if (typeof realFetch === 'function') {
    const stageFetch = function fetch(input, init) {
      let url;
      try {
        url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
      } catch {
        return realFetch(input, init);
      }
      if ((url.protocol !== 'http:' && url.protocol !== 'https:') || isLocal(url.hostname)) return realFetch(input, init);
      const to = standIn(url.href);
      if (typeof input === 'string' || input instanceof URL) return realFetch(to, init);
      return realFetch(new Request(to, input), init);
    };
    Object.defineProperty(globalThis, 'fetch', { value: stageFetch, configurable: true, writable: true, enumerable: true });
  }

  // ── http(s).request, which most older clients use ──
  const realRequest = http.request;
  const reroute = (scheme, real) =>
    function request(input, options, callback) {
      const args = [input, options, callback];
      let opts = {};
      if (typeof input === 'string' || input instanceof URL) {
        const u = new URL(input);
        opts = { protocol: u.protocol, hostname: u.hostname, port: u.port, path: `${u.pathname}${u.search}`, ...(u.username ? { auth: `${decodeURIComponent(u.username)}:${decodeURIComponent(u.password)}` } : {}) };
        if (typeof options === 'function') callback = options;
        else Object.assign(opts, options);
      } else {
        Object.assign(opts, input);
        callback = typeof options === 'function' ? options : callback;
      }
      const named = String(opts.host || 'localhost');
      const host = opts.hostname || (net.isIP(named) ? named : named.replace(/:\d+$/, ''));
      if (opts.socketPath || isLocal(host)) return real.apply(this, args.filter((a) => a !== undefined));
      const port = opts.port && Number(opts.port) !== (scheme === 'https' ? 443 : 80) ? `:${opts.port}` : '';
      const to = new URL(standIn(`${scheme}://${host}${port}${opts.path || '/'}`));
      const { hostname: _h, host: _o, port: _p, protocol: _s, agent: _a, createConnection: _c, servername: _n, ...rest } = opts;
      const headers = { ...(rest.headers || {}) };
      for (const k of Object.keys(headers)) if (k.toLowerCase() === 'host') delete headers[k];
      return realRequest({ ...rest, headers, protocol: 'http:', hostname: '127.0.0.1', port: to.port, path: `${to.pathname}${to.search}`, agent: http.globalAgent }, callback);
    };
  for (const [scheme, mod] of [['http', http], ['https', https]]) {
    const request = reroute(scheme, mod.request);
    mod.request = request;
    mod.get = (...args) => {
      const req = request(...args);
      req.end();
      return req;
    };
  }
  Module.syncBuiltinESMExports?.();

  // ── Any other way out: a database driver, a mail client, a raw socket ──
  const connect = net.Socket.prototype.connect;
  const said = new Set();
  net.Socket.prototype.connect = function (...args) {
    const first = Array.isArray(args[0]) ? args[0][0] : args[0];
    const at = first && typeof first === 'object' ? first : typeof first === 'number' || /^\d+$/.test(String(first)) ? { port: first, host: typeof args[1] === 'string' ? args[1] : undefined } : { path: first };
    if (at.path || isLocal(at.host) || allowed(at.host, at.port)) return connect.apply(this, args);
    const where = `${at.host}:${at.port}`;
    if (!said.has(where)) {
      said.add(where);
      process.stderr.write(`[klose-stage] refused ${where}\n`);
    }
    const err = Object.assign(new Error(`The Klose stage doesn't let the app connect to ${where}. Give it a stand-in, or list the host in "allow" (klose.stage/stage.json).`), { code: 'ECONNREFUSED', syscall: 'connect', address: at.host, port: at.port });
    process.nextTick(() => this.destroy(err));
    return this;
  };

  // ── Next.js: its own build folder, and modules swapped for stand-ins ──
  if (settings.next) {
    const root = settings.root;
    const files = Object.entries(settings.modules).map(([from, to]) => ({ from, file: path.join(root, from), to: path.join(root, to) }));
    const bare = (file) => file.replace(/\.(tsx?|jsx?|mjs|cjs)$/, '').replace(/[\\/]index$/, '');
    const standIns = new Set(files.map((f) => f.to));
    class StandIns {
      apply(compiler) {
        compiler.hooks.normalModuleFactory.tap('KloseStage', (factory) => {
          factory.hooks.beforeResolve.tap('KloseStage', (data) => {
            // A stand-in may import the real thing it stands in for.
            if (standIns.has(data.contextInfo?.issuer)) return;
            const target = data.request.startsWith('.') ? bare(path.resolve(data.context, data.request)) : null;
            const hit = files.find((f) => f.from === data.request || (target && bare(f.file) === target));
            if (hit) data.request = hit.to;
          });
          factory.hooks.afterResolve.tap('KloseStage', (data) => {
            const resource = data.createData?.resource;
            if (!resource || standIns.has(data.contextInfo?.issuer)) return;
            const hit = files.find((f) => bare(f.file) === bare(resource.split('?')[0]));
            if (hit) data.createData.resource = hit.to;
          });
        });
      }
    }
    const wrapConfig = (load) =>
      async function loadConfig(...args) {
        const config = await load.apply(this, args);
        if (!config || config.__kloseStage) return config;
        const own = config.webpack;
        config.distDir = settings.distDir;
        config.agentRules = false;
        if (config.experimental) config.experimental.agentUpgrade = false;
        if (files.length) {
          config.webpack = (webpackConfig, context) => {
            const out = (own && own(webpackConfig, context)) || webpackConfig;
            out.plugins.push(new StandIns());
            return out;
          };
        }
        Object.defineProperty(config, '__kloseStage', { value: true, enumerable: false });
        return config;
      };
    // `next dev` edits files at the top of the app: tsconfig.json and
    // next-env.d.ts for the build folder in use, notes for agents. The stage's
    // folder is not the app's, so the app's files stay as they are.
    const fs = require('node:fs');
    const kept = new Set(['tsconfig.json', 'jsconfig.json', 'next-env.d.ts', 'AGENTS.md', 'CLAUDE.md'].map((f) => path.join(root, f)));
    const keep = (file) => typeof file === 'string' && kept.has(path.resolve(file)) && (!/config\.json$/.test(file) || fs.existsSync(file));
    const { writeFile, writeFileSync } = fs;
    const later = fs.promises.writeFile;
    fs.writeFileSync = function (file, ...rest) {
      return keep(file) ? undefined : writeFileSync.call(this, file, ...rest);
    };
    fs.writeFile = function (file, ...rest) {
      if (!keep(file)) return writeFile.call(this, file, ...rest);
      process.nextTick(rest[rest.length - 1], null);
    };
    fs.promises.writeFile = function (file, ...rest) {
      return keep(file) ? Promise.resolve() : later.call(this, file, ...rest);
    };
    Module.syncBuiltinESMExports?.();

    const load = Module._load;
    const wrapped = new Map();
    const swap = (exports, name, value) => new Proxy(exports, { get: (target, key) => (key === name ? value : target[key]) });
    Module._load = function (request, parent, isMain) {
      const exports = load.call(this, request, parent, isMain);
      if (!/(^|[\\/])config(\.js)?$/.test(request) || !exports || typeof exports !== 'object') return exports;
      if (wrapped.has(exports)) return wrapped.get(exports);
      let file;
      try {
        file = Module._resolveFilename(request, parent, isMain);
      } catch {
        return exports;
      }
      let out = exports;
      if (/next[\\/]dist[\\/]server[\\/]config\.js$/.test(file) && typeof exports.default === 'function') out = swap(exports, 'default', wrapConfig(exports.default));
      wrapped.set(exports, out);
      return out;
    };
  }
}
