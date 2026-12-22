import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStageServer, startStage, stageStatus, stopStage } from '../server/stage.js';
import { validateStage } from '../server/stageCore.js';

// The stage's proxy in front of a plain server, and the process that starts and
// restarts the dev server. No browser: what one would send is sent by hand.

const open = [];
const listen = (server, host = '127.0.0.1') => new Promise((resolve) => server.listen(0, host, () => resolve(server.address().port)));
async function serve(handler) {
  const server = http.createServer(handler);
  open.push(server);
  return { server, port: await listen(server) };
}
after(() => open.forEach((s) => { s.closeAllConnections(); s.close(); }));

/** A request as it is: fetch would set, or refuse, what these are about. */
const ask = (port, url, { method = 'GET', headers = {}, body } = {}) =>
  new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: url, method, headers: { host: `localhost:${port}`, ...headers } }, (res) => {
      let text = '';
      res.on('data', (c) => (text += c)).on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
    });
    req.on('error', reject);
    req.end(body);
  });

async function stageFor(handler, raw = {}, more = {}) {
  const app = await serve(handler);
  const state = { phase: 'ready', lines: [], refused: new Set(), problem: null };
  const { config, error } = validateStage({ port: 4310, ...raw });
  assert.equal(error, undefined);
  const server = createStageServer({ root: '/nowhere', config, appPort: app.port, state, ...more });
  open.push(server);
  return listen(server);
}
const requestsOf = async (port) => JSON.parse((await ask(port, '/__klose/requests')).text).requests.map((r) => `${r.by} ${r.method} ${r.url}`);
const html = (res, body, headers = {}) => { res.writeHead(200, { 'content-type': 'text/html', ...headers }); res.end(`<!doctype html><head></head><body>${body}</body>`); };

test("another site's page can't use the stage, its own pages and the canvas can", async () => {
  const seen = [];
  const port = await stageFor((req, res) => { seen.push(`${req.method} ${req.url}`); html(res, 'app'); }, { cookies: { session: 'STANDIN' }, data: { '/api/events': [] }, localStorage: { token: 'dev' } });
  const cross = { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'no-cors' };
  assert.equal((await ask(port, '/api/pay', { method: 'POST', headers: cross })).status, 403);
  assert.equal((await ask(port, '/api/events', { method: 'POST', headers: { ...cross, 'content-type': 'text/plain' }, body: '{"name":"x"}' })).status, 403);
  assert.equal((await ask(port, '/pay', { method: 'POST', headers: { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' } })).status, 403, 'a form on another page');
  assert.equal((await ask(port, '/__klose/stage.js', { headers: cross })).status, 403);
  assert.equal((await ask(port, '/__klose/net?u=https%3A%2F%2Ffonts.googleapis.com%2F', { headers: { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' } })).status, 403);
  assert.equal((await ask(port, '/api/pay', { method: 'POST', headers: { origin: 'https://evil.example' } })).status, 403, 'a browser that only says where from');
  assert.deepEqual(seen, []);
  assert.equal((await ask(port, '/', { headers: { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'iframe' } })).status, 200, 'the canvas frames it');
  assert.equal((await ask(port, '/api/pay', { method: 'POST', headers: { 'sec-fetch-site': 'same-origin', origin: `http://localhost:${port}` } })).status, 200);
  const script = await ask(port, '/__klose/stage.js', { headers: { 'sec-fetch-site': 'same-origin' } });
  assert.equal(script.headers['cross-origin-resource-policy'], 'same-origin');
  assert.match(script.text, /STANDIN/);
});

test("a socket is only for the app's own pages", async () => {
  const app = await serve((req, res) => res.end());
  app.server.on('upgrade', (req, socket) => socket.end('HTTP/1.1 101 Switching Protocols\r\n\r\n'));
  const { config } = validateStage({ port: 4310 });
  const server = createStageServer({ root: '/nowhere', config, appPort: app.port, state: { phase: 'ready', lines: [], refused: new Set() } });
  open.push(server);
  const port = await listen(server);
  const said = (origin) =>
    new Promise((resolve) => {
      let text = '';
      const socket = net.connect(port, '127.0.0.1', () => socket.write(`GET / HTTP/1.1\r\nHost: localhost:${port}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nOrigin: ${origin}\r\n\r\n`));
      socket.on('data', (c) => (text += c)).on('close', () => resolve(text)).on('error', () => {});
    });
  assert.equal(await said('https://evil.example'), '');
  assert.match(await said(`http://localhost:${port}`), /^HTTP\/1\.1 101/);
});

test('a page may only load from itself and the hosts allowed; so may a worker', async () => {
  const port = await stageFor((req, res) => (req.url === '/w.js' ? res.end('1') : html(res, 'app', { 'content-security-policy': 'default-src *' })), { allow: ['images.example.com'] });
  for (const url of ['/', '/w.js']) {
    const policy = (await ask(port, url)).headers['content-security-policy'];
    assert.match(policy, /default-src 'self'[^;]*https:\/\/images\.example\.com/);
    assert.match(policy, /frame-ancestors 'self' http:\/\/localhost:\*/);
    assert.doesNotMatch(policy.split(';')[0], /\*|https?:( |$)/);
  }
});

test('the app is not followed to another site', async () => {
  const port = await stageFor((req, res) => {
    res.writeHead(req.url === '/home' ? 302 : 303, { location: req.url === '/home' ? `http://${req.headers.host}/in?a=1#b` : 'https://checkout.example.com/pay?id=7' });
    res.end();
  }, { requests: { 'GET https://checkout.example.com/pay': { body: { ok: true } } } });
  const page = await ask(port, '/buy', { headers: { 'sec-fetch-mode': 'navigate', 'sec-fetch-site': 'same-origin' } });
  assert.equal(page.status, 200);
  assert.equal(page.headers.location, undefined);
  assert.match(page.text, /On to checkout\.example\.com/);
  assert.deepEqual(await requestsOf(port), ['held LINK https://checkout.example.com/pay?id=7']);
  const call = await ask(port, '/buy', { headers: { 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty', 'sec-fetch-site': 'same-origin' } });
  assert.equal(call.headers.location, '/__klose/net?u=https%3A%2F%2Fcheckout.example.com%2Fpay%3Fid%3D7', 'a request goes to the stand-ins');
  assert.equal((await ask(port, call.headers.location)).text, '{"ok":true}');
  assert.equal((await ask(port, '/home')).headers.location, '/in?a=1#b');
});

test('an allowed host can only send a request on to another that is allowed', async () => {
  const got = [];
  const elsewhere = await serve((req, res) => { got.push(req.headers); res.end('leaked'); });
  const second = await serve(async (req, res) => { let body = ''; for await (const c of req) body += c; res.end(`${req.method} ${body} ${req.headers.authorization}`); });
  const allowed = await serve((req, res) => {
    req.resume();
    const to = { '/away': [302, `http://localhost:${elsewhere.port}/x`], '/on': [307, `http://127.0.0.1:${second.port}/y`], '/see': [303, '/end'] }[req.url];
    if (!to) return res.end(`${req.method} end`);
    res.writeHead(to[0], { location: to[1] });
    res.end();
  });
  const port = await stageFor((req, res) => res.end(), { allow: [`127.0.0.1:${allowed.port}`, `127.0.0.1:${second.port}`] });
  const net_ = (path_, init) => ask(port, `/__klose/net?u=${encodeURIComponent(`http://127.0.0.1:${allowed.port}${path_}`)}`, init);
  assert.equal((await net_('/away', { headers: { 'x-api-key': 'k' } })).status, 501);
  assert.deepEqual(got, []);
  assert.ok((await requestsOf(port)).includes(`refused GET http://localhost:${elsewhere.port}/x`));
  assert.equal((await net_('/on', { method: 'POST', headers: { authorization: 'Bearer x' }, body: 'hello' })).text, 'POST hello undefined');
  assert.equal((await net_('/see', { method: 'POST', body: 'hello' })).text, 'GET end');
});

test('a request that went to a real host, or nowhere, counts for "after"', async () => {
  const port = await stageFor((req, res) => res.end(), { requests: { 'GET /api/order': [{ body: 'open' }, { after: 'POST https://pay.example.com/charge', body: 'paid' }] } });
  assert.equal((await ask(port, '/api/order')).text, 'open');
  assert.equal((await ask(port, '/__klose/net?u=https%3A%2F%2Fpay.example.com%2Fcharge', { method: 'POST' })).status, 501);
  assert.equal((await ask(port, '/api/order')).text, 'paid');
});

test('after a reset the login is gone, one the page cannot see too', async () => {
  const port = await stageFor((req, res) => html(res, /sid=/.test(req.headers.cookie || '') ? 'in' : 'out', req.url === '/login' ? { 'set-cookie': ['sid=1; HttpOnly', 'csrf=2'] } : {}));
  const nav = { 'sec-fetch-mode': 'navigate', 'sec-fetch-site': 'none' };
  await ask(port, '/login', { headers: nav });
  const script = (await ask(port, '/__klose/stage.js')).text;
  assert.match(script, /"csrf":"2"/, 'what the server set stays when the page starts its world');
  assert.doesNotMatch(script, /"sid"/, 'and what is kept from the page is not told to it');
  const mark = /"epoch":"([^"]+)"/.exec(script)[1];
  const cookie = `sid=1; csrf=2; __klose=${mark}`;
  const before = await ask(port, '/', { headers: { ...nav, cookie } });
  assert.match(before.text, />in</);
  assert.equal(before.headers['set-cookie'], undefined);
  await ask(port, '/__klose/reset', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  const now = await ask(port, '/', { headers: { ...nav, cookie } });
  assert.match(now.text, />out</);
  assert.ok(now.headers['set-cookie'].some((c) => /^sid=; Path=\/; Max-Age=0/.test(c)));
});

test('stand-in modules are refused where nothing would swap them', () => {
  assert.match(validateStage({ port: 4310, command: 'x {port}', modules: { '@/db': 'klose.stage/db.ts' } }).error, /not with "command"/);
});

// ── The process ─────────────────────────────────────────────────────────────

const freePort = async () => { const s = net.createServer(); const port = await listen(s); await new Promise((r) => s.close(r)); return port; };
const until = async (what, ms = 15000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) if (await what()) return;
  assert.fail('it never happened');
};
const isAlive = (pid) => {
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  // Ended, but not cleared away yet by whoever adopted it.
  try { return !/^State:\s+Z/m.test(readFileSync(`/proc/${pid}/status`, 'utf-8')); } catch { return true; }
};

test('settings changed twice in a row leave one dev server, and none once stopped', async () => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), 'klose-stage-run-'));
  try {
    // Slow to go, and it writes down who it is.
    await writeFile(path.join(cwd, 'app.mjs'), `import http from 'node:http'; import { appendFileSync } from 'node:fs';
appendFileSync('pids', process.pid + '\\n');
process.on('SIGTERM', () => setTimeout(() => process.exit(), 1200));
http.createServer((q, r) => r.end('v' + process.env.V)).listen(process.argv[2], '127.0.0.1');`);
    await mkdir(path.join(cwd, 'klose.stage'));
    const port = await freePort();
    const write = (V, more = {}) => writeFile(path.join(cwd, 'klose.stage', 'stage.json'), JSON.stringify({ port, command: `"${process.execPath}" app.mjs {port}`, env: { V }, ...more }));
    await write('1');
    assert.equal((await startStage(cwd)).phase, 'ready');
    const says = async () => (await ask(port, '/')).text;
    const status = () => stageStatus(cwd);
    assert.equal(await says(), 'v1');
    await write('2');
    await until(async () => (await status()).phase === 'starting');
    await write('3');
    await until(async () => (await says()) === 'v3');
    const pids = async () => (await readFile(path.join(cwd, 'pids'), 'utf-8')).trim().split('\n').map(Number);
    assert.equal((await pids()).filter(isAlive).length, 1);

    await write('3', { port: port + 1 });
    await until(async () => /still at port/.test((await status()).problem || ''));
    await write('3', { command: undefined });
    await until(async () => (await status()).phase === 'failed');
    assert.match((await status()).log.join('\n'), /can't tell how this app is started/);
    await write('4');
    await until(async () => (await says()) === 'v4');
    assert.equal((await status()).problem, undefined);

    // Stopped in the middle of a restart.
    await write('5');
    await until(async () => (await status()).phase === 'starting');
    await stopStage(cwd);
    assert.deepEqual((await pids()).filter(isAlive), []);
  } finally {
    await stopStage(cwd);
    await rm(cwd, { recursive: true, force: true });
  }
});

const hasIPv6 = await new Promise((resolve) => { const s = net.createServer().once('error', () => resolve(false)).listen(0, '::1', () => s.close(() => resolve(true))); });
test('a dev server that only listens at ::1 is found', { skip: hasIPv6 ? false : 'no IPv6 here' }, async () => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), 'klose-stage-v6-'));
  try {
    await writeFile(path.join(cwd, 'app.mjs'), "import http from 'node:http'; http.createServer((q, r) => r.end('six')).listen(process.argv[2], '::1');");
    await mkdir(path.join(cwd, 'klose.stage'));
    const port = await freePort();
    await writeFile(path.join(cwd, 'klose.stage', 'stage.json'), JSON.stringify({ port, command: `"${process.execPath}" app.mjs {port}` }));
    assert.equal((await startStage(cwd, { timeoutMs: 10000 })).phase, 'ready');
    assert.equal((await ask(port, '/')).text, 'six');
  } finally {
    await stopStage(cwd);
    await rm(cwd, { recursive: true, force: true });
  }
});

test("the app's server reaches this machine by any of its names, and no name that only looks like one", async () => {
  const run = (code) =>
    new Promise((resolve) => {
      const child = spawn(process.execPath, ['--require', path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'server', 'stagePreload.cjs'), '-e', code], {
        env: { ...process.env, KLOSE_STAGE: JSON.stringify({ root: '/', port: 9, appPort: 9, allow: [], modules: {} }) },
      });
      let text = '';
      child.stdout.on('data', (c) => (text += c));
      child.on('close', () => resolve(text));
    });
  const local = await serve((req, res) => res.end('local'));
  assert.equal(await run(`require('http').get({ host: '127.0.0.1', port: ${local.port} }, (r) => r.on('data', (c) => process.stdout.write(c)))`), 'local');
  // Refused by the guard, before any look-up of the name.
  assert.match(await run(`require('net').connect(80, '127.evil.example').on('error', (e) => process.stdout.write(e.message))`), /doesn't let the app connect to 127\.evil\.example:80/);
  // ::1 goes to the machine itself, not to the stand-ins (port 9 here).
  assert.doesNotMatch(await run(`require('http').get({ host: '::1', port: 1 }).on('error', (e) => process.stdout.write(String(e.port ?? e.message)))`), /^9$|127\.0\.0\.1:9/);
});
