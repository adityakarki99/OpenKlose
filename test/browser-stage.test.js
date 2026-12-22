import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, rmSync } from 'node:fs';
import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createKloseServer } from '../server/http.js';
import { resetStage, startStage, stageRequests, stopStage } from '../server/stage.js';
import * as store from '../server/store.js';

// The stage end to end: a real Vite app started by Klose with stand-ins, framed
// by the built canvas, used, recorded and played back there. Needs Playwright,
// a built web/dist, and this repo's own vite + react.

let playwright;
try {
  playwright = await import('playwright');
} catch {
  // Optional in local development.
}

process.env.KLOSE_HOME = await mkdtemp(path.join(os.tmpdir(), 'klose-home-'));
process.on('exit', () => rmSync(process.env.KLOSE_HOME, { recursive: true, force: true }));

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const publicDir = path.join(root, 'web', 'dist');
const executable = playwright?.chromium?.executablePath?.();
const canRun = !!executable && existsSync(executable) && existsSync(path.join(publicDir, 'index.html')) && existsSync(path.join(root, 'node_modules', '@vitejs', 'plugin-react'));
const skip = canRun ? false : 'Chromium, vite or built web assets unavailable';

let browser;
let server;
let origin;
let cwd;
let stage;

const freePort = () =>
  new Promise((resolve) => {
    const probe = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

before(async () => {
  if (!canRun) return;
  // Inside the repo, so the fixture's vite and react resolve to this repo's.
  cwd = await mkdtemp(path.join(here, '.tmp-stage-'));
  await cp(path.join(here, 'fixtures', 'stage-app'), cwd, { recursive: true });
  await writeFile(
    path.join(cwd, 'klose.stage', 'stage.json'),
    JSON.stringify({
      port: await freePort(),
      modules: { 'src/mailer.ts': 'klose.stage/mailer.ts' },
      data: { '/api/events': [{ id: '1', name: 'Spring launch' }] },
      localStorage: { user: 'Priya' },
      cookies: { theme: 'sepia' },
      states: { empty: { data: { '/api/events': [] } } },
    })
  );
  stage = await startStage(cwd);
  assert.equal(stage.phase, 'ready');
  server = createKloseServer({ cwd, publicDir });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await playwright.chromium.launch({ executablePath: executable, headless: true });
});

// The pages share what was made in them, so each test begins with the data as it is written.
beforeEach(async () => {
  if (canRun) await resetStage(cwd);
});

after(async () => {
  await browser?.close();
  if (server) await new Promise((resolve) => server.close(resolve));
  if (cwd) {
    await stopStage(cwd);
    await rm(cwd, { recursive: true, force: true });
  }
});

async function open(...nodes) {
  const project = await store.createProject(cwd, `Stage ${Date.now()}`);
  const added = [];
  for (const [i, node] of nodes.entries()) added.push(await store.addNode(cwd, project.id, { name: 'Events', x: 100 + i * 700, y: 200, width: 560, height: 420, route: '/', url: `${stage.url}/`, ...node }));
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(8000);
  await page.goto(`${origin}/canvas/${project.id}`);
  const cards = added.map((n) => page.locator(`[data-node-id="${n.id}"]`));
  await cards[0].waitFor();
  return { page, project, nodes: added, cards, frames: cards.map((c) => c.frameLocator('iframe')) };
}
const select = async (card) => {
  await card.focus();
  await card.press('Enter');
};
/** A plain mouse click. Playwright misplaces what is in a frame of another site that is drawn smaller, so the place is worked out here. */
const press = async (page, card, target) => {
  await target.waitFor();
  const frame = await card.locator('iframe').boundingBox();
  const at = await target.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { x: (r.x + r.width / 2) / innerWidth, y: (r.y + r.height / 2) / innerHeight };
  });
  await page.mouse.click(frame.x + frame.width * at.x, frame.y + frame.height * at.y);
};
const refused = async () => (await stageRequests(cwd)).requests.filter((r) => ['refused', 'unanswered', 'held'].includes(r.by)).map((r) => `${r.method} ${r.url}`);

test('a page runs on the canvas with its stand-in data, login, cookies and modules', { skip }, async () => {
  const { page, frames: [app], cards: [card] } = await open({});
  await app.getByText('Spring launch').waitFor();
  await app.getByText('Signed in as Priya').waitFor();
  await app.getByText('Theme sepia').waitFor();
  await select(card);
  await app.getByRole('button', { name: 'New event' }).click();
  await app.getByLabel('Name').fill('Garden party');
  await app.getByRole('button', { name: 'Create' }).click();
  await app.getByRole('heading', { name: 'Garden party' }).waitFor();
  await app.getByRole('button', { name: 'Send invites' }).click();
  await app.getByText('Sent by the stand-in').waitFor();
  await page.close();
});

test('pages share what was made in the app; a state has its own data', { skip }, async () => {
  const { page, cards, frames: [first, second, empty] } = await open({}, {}, { name: 'Events, empty', state: 'empty' });
  await empty.getByText('No events yet').waitFor();
  await second.getByText('Spring launch').waitFor();
  await first.getByText('Spring launch').waitFor();
  await select(cards[0]);
  await press(page, cards[0], first.getByRole('button', { name: 'New event' }));
  await first.getByLabel('Name').fill('Garden party');
  await press(page, cards[0], first.getByRole('button', { name: 'Create' }));
  await first.getByRole('heading', { name: 'Garden party' }).waitFor();
  await press(page, cards[0], first.getByRole('link', { name: 'All events' }));
  await first.getByText('Garden party').waitFor();
  await page.reload();
  await second.getByText('Garden party').waitFor();
  await empty.getByText('No events yet').waitFor();
  await page.close();
});

test('what leaves the app is refused and written down, never sent', { skip }, async () => {
  const { page, frames: [app], cards: [card] } = await open({});
  await app.getByText('Spring launch').waitFor();
  await select(card);
  const reached = [];
  page.on('request', (r) => /example\.com/.test(new URL(r.url()).host) && reached.push(r.url()));
  await app.getByRole('button', { name: 'Report' }).click();
  await app.getByRole('link', { name: 'Email venue' }).click();
  await app.getByRole('heading', { name: 'Events' }).waitFor();
  for (let i = 0; i < 50 && (await refused()).length < 2; i++) await page.waitForTimeout(100);
  const list = await refused();
  assert.ok(list.some((r) => r === 'POST https://api.example.com/report'), list.join('\n'));
  assert.ok(list.some((r) => r === 'LINK mailto:venue@example.com'), list.join('\n'));
  const { requests } = await stageRequests(cwd);
  assert.equal(requests.find((r) => r.method === 'LINK').by, 'held', 'a link is not a missing stand-in');
  assert.deepEqual(reached, []);
  await page.close();
});

test('a flow is recorded by using the app, laid out as pictures, and played back live', { skip }, async () => {
  const { page, project, frames: [app], cards: [card] } = await open({});
  await app.getByText('Spring launch').waitFor();
  await select(card);
  await page.getByRole('button', { name: 'Record a flow' }).click();
  await page.getByRole('form', { name: 'Recording a flow' }).waitFor();
  await app.getByText('Spring launch').waitFor();
  await app.getByRole('button', { name: 'New event' }).click();
  await app.getByLabel('Name').fill('Garden party');
  await app.getByLabel('Door code').fill('hunter2');
  await page.waitForTimeout(400);
  await app.getByRole('button', { name: 'Create' }).click();
  await app.getByRole('heading', { name: 'Garden party' }).waitFor();
  await page.waitForTimeout(600);
  // A full page load in the middle of a recording.
  await app.getByRole('link', { name: 'All events' }).click();
  await app.getByText('Garden party').waitFor();
  await page.waitForTimeout(600);
  await page.getByRole('textbox', { name: 'Name of the flow' }).fill('Make an event');
  await page.getByRole('button', { name: 'Save flow' }).click();

  let saved = [];
  for (let i = 0; i < 80 && !saved.length; i++) {
    await page.waitForTimeout(100);
    saved = (await store.getProject(cwd, project.id)).nodes.filter((n) => n.recorded);
  }
  assert.deepEqual(saved.map((n) => [n.name, n.route]), [['Events', '/'], ['New event', '/new'], ['Garden party', '/events/[id]'], ['Events', '/']]);
  for (const n of saved) assert.match(n.snapshot, /^data:image\//);
  const text = JSON.stringify(saved.map((n) => n.recorded));
  assert.ok(!text.includes('hunter2'), 'a password is never kept');
  assert.deepEqual(saved[2].recorded.steps.map((s) => s.kind), ['click', 'fill', 'fill', 'click']);

  const last = page.locator(`[data-node-id="${saved[2].id}"]`);
  await last.locator('img').first().waitFor();
  await select(last);
  await page.keyboard.press('Shift+Digit2');
  await last.getByRole('button', { name: 'Live' }).click();
  await last.frameLocator('iframe').getByRole('heading', { name: 'Garden party' }).waitFor({ timeout: 20000 });
  await page.close();
});

test('a press that ends the page before its picture is drawn still leaves a picture, and no wait', { skip }, async () => {
  const { page, project, frames: [app], cards: [card] } = await open({});
  await app.getByText('Spring launch').waitFor();
  await select(card);
  await page.getByRole('button', { name: 'Record a flow' }).click();
  await page.getByRole('form', { name: 'Recording a flow' }).waitFor();
  await app.getByRole('button', { name: 'New event' }).click();
  await app.getByLabel('Name').fill('Garden party');
  await app.getByRole('button', { name: 'Create' }).click();
  const heading = app.getByRole('heading', { name: 'Garden party' });
  await heading.waitFor();
  await page.waitForTimeout(600);
  // From here on this page never finishes a picture.
  await heading.evaluate(() => {
    window.Image = class {};
  });
  await app.getByRole('link', { name: 'All events' }).click();
  await app.getByText('Garden party').waitFor();
  await page.waitForTimeout(600);
  await page.getByRole('button', { name: 'Save flow' }).click();
  let saved = [];
  for (let i = 0; i < 80 && !saved.length; i++) {
    await page.waitForTimeout(100);
    saved = (await store.getProject(cwd, project.id)).nodes.filter((n) => n.recorded);
  }
  assert.deepEqual(saved.map((n) => n.name), ['Events', 'New event', 'Garden party', 'Events']);
  for (const n of saved) assert.match(n.snapshot || 'no picture', /^data:image\/png/, n.name);
  const { width, height } = await page.evaluate(async (src) => {
    const image = new Image();
    image.src = src;
    await image.decode();
    return { width: image.naturalWidth, height: image.naturalHeight };
  }, saved[2].snapshot);
  assert.ok(width > 300 && height > 300, `${width}x${height}`);
  await page.close();
});

test('playback stops, and says where, when the page has nothing like what was pressed', { skip }, async () => {
  const step = (label) => ({ kind: 'click', element: { tagName: 'button', text: label, classes: '', path: 'button' }, label });
  const { page, cards: [card], frames: [app] } = await open({
    name: 'Gone',
    snapshot: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    recorded: { flow: 'f1', name: 'Old flow', at: 3, start: `${stage.url}/`, steps: [step('New event'), step('Invite everyone')] },
  });
  await select(card);
  await card.getByRole('button', { name: 'Live' }).click();
  await card.locator('[data-replay="stopped"]').waitFor({ timeout: 20000 });
  assert.match(await card.locator('[data-replay]').innerText(), /Invite everyone/);
  await app.getByRole('heading', { name: 'New event' }).waitFor();
  await page.close();
});

test('a real page takes a comment on one of its elements, and the agent is told which page it is', { skip }, async () => {
  const { page, project, cards: [card], frames: [app] } = await open({});
  await app.getByText('Spring launch').waitFor();
  await select(card);
  await page.getByRole('button', { name: 'Comment', exact: true }).click();
  await page.getByText('Click an element in the sketch to comment on just that.').waitFor();
  await press(page, card, app.getByRole('button', { name: 'New event' }));
  await page.getByRole('img', { name: 'Element for the next comment' }).waitFor();
  await page.getByLabel(/^Comment on Events/).fill('Make this better');
  await page.getByRole('button', { name: 'Add comment' }).click();
  let feedback = [];
  for (let i = 0; i < 60 && !feedback.length; i++) {
    await page.waitForTimeout(100);
    feedback = (await store.listFeedback(cwd)).filter((f) => f.projectId === project.id);
  }
  assert.equal(feedback[0].text, 'Make this better');
  assert.equal(feedback[0].element.text, 'New event');
  assert.equal(feedback[0].route, '/');
  await app.getByRole('heading', { name: 'Events' }).waitFor();
  await page.close();
});
