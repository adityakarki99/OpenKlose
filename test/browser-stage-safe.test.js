import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, rmSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createKloseServer } from '../server/http.js';
import { startStage, stageRequests, stopStage } from '../server/stage.js';
import * as store from '../server/store.js';

// What must not leave a page on the stage, and what must not end up in a
// recording, in a real browser. The app is a plain server started with
// "command", so this needs only Playwright and a built web/dist.

let playwright;
try {
  playwright = await import('playwright');
} catch {
  // Optional in local development.
}
process.env.KLOSE_HOME = await mkdtemp(path.join(os.tmpdir(), 'klose-home-'));
process.on('exit', () => rmSync(process.env.KLOSE_HOME, { recursive: true, force: true }));

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const publicDir = path.join(root, 'web', 'dist');
const executable = playwright?.chromium?.executablePath?.();
const skip = !!executable && existsSync(executable) && existsSync(path.join(publicDir, 'index.html')) ? false : 'Chromium or built web assets unavailable';

let browser, canvas, origin, cwd, stage, outside, out;
const reached = [];
const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));

const APP = (OUT) => `import http from 'node:http';
const page = (title, body) => '<!doctype html><html><head><title>' + title + '</title></head><body style="font:16px sans-serif;margin:16px"><h1>' + title + '</h1>' + body + '</body></html>';
const pages = {
  '/': () => page('Home', \`<img src="${OUT}/pixel?user=7" width="9" height="9"><script src="${OUT}/analytics.js"></script><iframe src="${OUT}/frame" width="50" height="20"></iframe>
    <p><button onclick="location.href='${OUT}/script'">Leave</button> <button onclick="window.open('${OUT}/popup')">Pop up</button>
    <a href="${OUT}/link" onclick="event.stopPropagation()">Quiet link</a> <a href="${OUT}/tab" target="_blank" onclick="event.stopPropagation()">New tab</a></p><p><a href="/checkout">Check out</a> <a href="/slow">Next</a></p>\`),
  '/slow': () => page('Slow', \`<button onclick="this.dataset.done=1;document.querySelector('p').textContent='Opened'">Open</button>
    <button onclick="document.querySelector('h1').textContent = document.querySelector('p').textContent === 'Opened' ? 'Finished' : 'Skipped a step'">Finish</button><p></p>\`),
  '/pay': () => page('Pay', \`<form onsubmit="return false"><p><label>Name <input name="who"></label></p><p><input aria-label="Number" autocomplete="billing cc-number"></p><p><label>CVC <input name="x1"></label></p>
    <p><input id="pw" type="password" aria-label="Pass"></p><button type="button" onclick="pw.type='text'">Show</button> <button type="button" onclick="document.querySelector('h1').textContent='Paid'">Pay</button></form>\`),
};
http.createServer((req, res) => {
  const { pathname } = new URL(req.url, 'http://x');
  if (pathname === '/checkout') { res.writeHead(302, { location: '${OUT}/redirect?id=7' }); return res.end(); }
  if (!pages[pathname]) { res.writeHead(404); return res.end(); }
  setTimeout(() => { res.writeHead(200, { 'content-type': 'text/html' }); res.end(pages[pathname]()); }, pathname === '/slow' ? 1500 : 0);
}).listen(process.argv[2], '127.0.0.1');`;

before(async () => {
  if (skip) return;
  outside = http.createServer((req, res) => { reached.push(req.url); res.end('outside'); });
  out = `http://127.0.0.1:${await listen(outside)}`;
  const probe = net.createServer();
  const port = await listen(probe);
  await new Promise((resolve) => probe.close(resolve));
  cwd = await mkdtemp(path.join(os.tmpdir(), 'klose-safe-'));
  await mkdir(path.join(cwd, 'klose.stage'));
  await writeFile(path.join(cwd, 'app.mjs'), APP(out));
  await writeFile(path.join(cwd, 'klose.stage', 'stage.json'), JSON.stringify({ port, command: `"${process.execPath}" app.mjs {port}`, cookies: { session: 'STANDIN' }, localStorage: { token: 'DEVTOKEN' } }));
  stage = await startStage(cwd);
  assert.equal(stage.phase, 'ready');
  canvas = createKloseServer({ cwd, publicDir });
  origin = `http://127.0.0.1:${await listen(canvas)}`;
  browser = await playwright.chromium.launch({ executablePath: executable, headless: true });
});

after(async () => {
  await browser?.close();
  for (const s of [canvas, outside]) if (s) await new Promise((resolve) => { s.close(resolve); s.closeAllConnections(); });
  if (cwd) {
    await stopStage(cwd);
    await rm(cwd, { recursive: true, force: true });
  }
});

async function open(node) {
  const project = await store.createProject(cwd, `Safe ${Date.now()}`);
  const added = await store.addNode(cwd, project.id, { name: 'Home', x: 100, y: 150, width: 600, height: 420, route: '/', url: `${stage.url}/`, ...node });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(8000);
  await page.goto(`${origin}/canvas/${project.id}`);
  const card = page.locator(`[data-node-id="${added.id}"]`);
  await card.waitFor();
  await card.focus();
  await card.press('Enter');
  return { page, project, card, app: card.frameLocator('iframe') };
}
const asked = async () => (await stageRequests(cwd)).requests.map((r) => `${r.by} ${r.method} ${r.url.replace(out, 'OUT')}`);

test('nothing a page loads, opens or goes to reaches another site', { skip }, async () => {
  const { page, app } = await open({});
  await app.getByRole('heading', { name: 'Home' }).waitFor();
  const tabs = [];
  page.context().on('page', (p) => tabs.push(p.url()));
  for (const name of ['Leave', 'Pop up']) await app.getByRole('button', { name }).click();
  for (const name of ['Quiet link', 'New tab']) await app.getByRole('link', { name }).click();
  await app.getByRole('heading', { name: 'Home' }).waitFor();
  await app.getByRole('link', { name: 'Check out' }).click();
  await app.getByRole('heading', { name: 'On to 127.0.0.1' }).waitFor();
  const want = ['refused IMAGE OUT/pixel?user=7', 'refused SCRIPT OUT/analytics.js', 'held LINK OUT/script', 'held LINK OUT/popup', 'held LINK OUT/link', 'held LINK OUT/tab', 'held LINK OUT/redirect?id=7'];
  let list = [];
  for (let i = 0; i < 50 && !want.every((w) => list.includes(w)); i++) {
    await page.waitForTimeout(100);
    list = await asked();
  }
  assert.deepEqual(want.filter((w) => !list.includes(w)), [], list.join('\n'));
  assert.ok(list.some((r) => /^refused FRAME/.test(r)), list.join('\n'));
  assert.deepEqual(reached, []);
  assert.deepEqual(tabs, []);
  await page.close();
});

test("another site can't read the stand-in login or act with it", { skip }, async () => {
  const evil = http.createServer((req, res) => { res.setHeader('content-type', 'text/html'); res.end(`<!doctype html><script src="${stage.url}/__klose/stage.js"></script>`); });
  const port = await listen(evil);
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${port}/`);
  assert.equal(await page.evaluate(() => typeof window.__KLOSE_STAGE__), 'undefined');
  const before = await asked();
  await page.evaluate((url) => fetch(`${url}/api/pay`, { method: 'POST', mode: 'no-cors', credentials: 'include', body: 'x' }).catch(() => {}), stage.url);
  assert.deepEqual(await asked(), before);
  await page.close();
  await new Promise((resolve) => { evil.close(resolve); evil.closeAllConnections(); });
});

test('playback waits for a page that is slow to come', { skip }, async () => {
  const click = (tagName, label) => ({ kind: 'click', element: { tagName, text: label, classes: '', path: tagName }, label });
  const { page, card, app } = await open({
    snapshot: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    recorded: { flow: 'f1', name: 'Slow', at: 4, start: `${stage.url}/`, steps: [click('a', 'Next'), click('button', 'Open'), click('button', 'Finish')] },
  });
  await card.getByRole('button', { name: 'Live' }).click();
  await app.getByRole('heading', { name: /Finished|Skipped/ }).waitFor({ timeout: 20000 });
  assert.equal(await app.getByRole('heading').innerText(), 'Finished');
  await page.close();
});

test('a recording holds no card number, code, password or token, in its steps, its pictures or its address', { skip }, async () => {
  const { page, project, app } = await open({ url: `${stage.url}/pay?token=tok_live_9&tab=2`, route: '/pay' });
  await app.getByRole('heading', { name: 'Pay' }).waitFor();
  await page.getByRole('button', { name: 'Record a flow' }).click();
  await page.getByRole('form', { name: 'Recording a flow' }).waitFor();
  await app.getByRole('heading', { name: 'Pay' }).waitFor();
  await page.waitForTimeout(500);
  await app.getByLabel('Name').fill('Ada');
  await app.getByLabel('Number').fill('4111111111111111');
  await app.getByLabel('CVC').fill('987');
  await app.getByRole('button', { name: 'Show' }).click();
  await app.getByLabel('Pass').fill('hunter2hunter2');
  // The picture is a copy of the page: what is drawn into it is read here, before it becomes dots of colour.
  await app.getByRole('heading').evaluate(() => {
    window.drawn = [];
    const real = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
    Object.defineProperty(HTMLImageElement.prototype, 'src', { ...real, set(v) { window.drawn.push(decodeURIComponent(v)); real.set.call(this, v); } });
  });
  await app.getByRole('button', { name: 'Pay', exact: true }).click();
  await app.getByRole('heading', { name: 'Paid' }).waitFor();
  await page.waitForTimeout(500);
  const drawn = (await app.getByRole('heading').evaluate(() => window.drawn)).join('');
  assert.match(drawn, /value="Ada"/);
  assert.doesNotMatch(drawn, /4111|987"|hunter2/);
  await page.getByRole('textbox', { name: 'Name of the flow' }).fill('Pay');
  await page.getByRole('button', { name: 'Save flow' }).click();
  let cards = [];
  for (let i = 0; i < 80 && !cards.length; i++) {
    await page.waitForTimeout(100);
    cards = (await store.getProject(cwd, project.id)).nodes.filter((n) => n.recorded);
  }
  const steps = JSON.stringify(cards.map((n) => n.recorded.steps));
  assert.match(steps, /"value":"Ada"/);
  assert.doesNotMatch(steps, /4111|987|hunter2/);
  assert.ok(cards.every((n) => n.url === `${stage.url}/pay?token=stand-in&tab=2`), cards.map((n) => n.url).join('\n'));
  await page.close();
});
