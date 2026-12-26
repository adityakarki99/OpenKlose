import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createKloseServer } from '../server/http.js';
import * as store from '../server/store.js';

// The canvas itself, driven in headless Chromium against a real server and a
// temp repo. Like browser-preview.test.js, this needs Playwright and a built
// web/dist, and skips without them; CI's build job provides both.

let playwright;
try {
  playwright = await import('playwright');
} catch {
  // Optional in local development.
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const publicDir = path.join(root, 'web', 'dist');
const executable = playwright?.chromium?.executablePath?.();
const canRun = !!executable && existsSync(executable) && existsSync(path.join(publicDir, 'index.html'));
const skip = canRun ? false : 'Chromium or built web assets unavailable';

const CARD = `export default function Card() {
  return <div className="p-6"><h1 className="text-xl font-semibold">Card</h1><button className="mt-4 rounded bg-blue-600 px-3 py-1 text-white">Go</button></div>;
}`;

let browser;
let server;
let origin;
let cwd;

before(async () => {
  if (!canRun) return;
  cwd = await mkdtemp(path.join(os.tmpdir(), 'klose-canvas-test-'));
  server = createKloseServer({ cwd, publicDir });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await playwright.chromium.launch({ executablePath: executable, headless: true });
});

after(async () => {
  await browser?.close();
  if (server) await new Promise((resolve) => server.close(resolve));
  if (cwd) await rm(cwd, { recursive: true, force: true });
});

/** Polls `fn` until it returns a truthy value, or fails with `what`. */
async function eventually(fn, what, timeout = 8000) {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeout) {
    last = await fn();
    if (last) return last;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.fail(`timed out waiting for ${what} (last: ${JSON.stringify(last)})`);
}

/** A project with two sketches side by side, opened on the canvas. */
async function openCanvas({ comments = [], code = CARD } = {}) {
  const project = await store.createProject(cwd, `Test ${Date.now()}`);
  const a = await store.addNode(cwd, project.id, { name: 'Card A', code, x: 100, y: 100, width: 420, height: 300, comments });
  const b = await store.addNode(cwd, project.id, { name: 'Card B', code: CARD, x: 600, y: 100, width: 420, height: 300 });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${origin}/canvas/${project.id}`);
  await page.locator(`[data-node-id="${a.id}"]`).waitFor();
  return { page, project, a, b, errors };
}

const select = (page, id) => page.locator(`[data-node-id="${id}"]`).click({ position: { x: 200, y: 16 } });

test('component reuse distinguishes an indexed import from an inline control', { skip }, async () => {
  await mkdir(path.join(cwd, 'reuse-test'), { recursive: true });
  await writeFile(path.join(cwd, 'reuse-test', 'button.client.tsx'), 'export default function Button() { return <button>Real</button>; }');
  const { page, a, errors } = await openCanvas({
    code: "import Button, { Button as WrongNamed } from './reuse-test/button.client'; export default () => <><Button/><WrongNamed/><button>Inline</button></>;",
  });
  try {
    await select(page, a.id);
    await page.getByRole('toolbar', { name: 'Card A actions' }).getByRole('button', { name: 'More actions' }).click();
    await page.getByRole('menuitem', { name: 'Find components to reuse…' }).click();
    const panel = page.getByRole('dialog', { name: 'Component reuse' });
    await panel.getByRole('heading', { name: 'Already reused from the repo' }).waitFor();
    await panel.getByRole('heading', { name: 'The repo may already have' }).waitFor();
    assert.match(await panel.locator('section').filter({ has: page.getByRole('heading', { name: 'Already reused from the repo' }) }).innerText(), /reuse-test\/button\.client\.tsx:1/);
    assert.match(await panel.locator('section').filter({ has: page.getByRole('heading', { name: "Couldn't be checked" }) }).innerText(), /<WrongNamed>/);
    await panel.getByRole('button', { name: 'Close component reuse' }).click();
    assert.equal(await panel.count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});

test('opening a file writes nothing and reads as saved', { skip }, async () => {
  const { page, project, errors } = await openCanvas();
  const before = (await store.getProject(cwd, project.id)).updated_at;
  // Longer than the 2s autosave debounce.
  await page.waitForTimeout(2600);
  assert.equal((await store.getProject(cwd, project.id)).updated_at, before);
  assert.equal(await page.getByRole('button', { name: 'All changes saved' }).count(), 1);
  assert.deepEqual(errors, []);
  await page.close();
});

test("the agent's write keeps an unsaved local edit, and undo can't revert the agent", { skip }, async () => {
  const { page, project, a, b, errors } = await openCanvas();
  await select(page, a.id);
  // Unsaved local edit: nudge A one grid step right (autosave waits 2s).
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Escape');
  // Meanwhile the agent rewrites B.
  await store.updateNode(cwd, project.id, b.id, { name: 'Card B v2' });

  await page.getByText('Card B v2').first().waitFor();
  await page.getByText(/Agent updated "Card B v2"/).waitFor();
  const aBox = await page.locator(`[data-node-id="${a.id}"]`).evaluate((el) => el.style.left);
  assert.equal(aBox, '120px', 'the local nudge survived the merge');

  // Undo after the agent's update must not bring the old B back.
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(200);
  assert.equal(await page.getByText('Card B v2').count() > 0, true);

  // Autosave then writes the merge: both changes on disk.
  await eventually(async () => {
    const saved = await store.getProject(cwd, project.id);
    const nodeA = saved.nodes.find((n) => n.id === a.id);
    const nodeB = saved.nodes.find((n) => n.id === b.id);
    return nodeA.x === 120 && nodeB.name === 'Card B v2';
  }, 'the merged version on disk');
  assert.deepEqual(errors, []);
  await page.close();
});

test('copying marks comments sent; the agent resolving them shows up', { skip }, async () => {
  const { page, project, a, errors } = await openCanvas({ comments: [{ id: 'c1', text: 'Bigger heading', createdAt: 1 }] });
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
  await select(page, a.id);
  await page.getByRole('button', { name: /^Copy 1 new for agent$/ }).click();
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  assert.match(clip, /1\. Bigger heading \[comment c1\]/);
  await eventually(async () => (await store.getProject(cwd, project.id)).nodes[0].comments[0].sentAt, 'sentAt on disk');

  await store.resolveComments(cwd, project.id, a.id, ['c1'], { note: 'Now text-2xl' });
  await page.getByText(/resolved 1 comment/).waitFor();
  await page.getByRole('button', { name: /^Show comments/ }).click();
  await page.getByRole('button', { name: /Resolved · 1/ }).click();
  await page.getByText('Now text-2xl').waitFor();
  assert.deepEqual(errors, []);
  await page.close();
});

test('each comment copies on its own, and Fit lives in the size panel', { skip }, async () => {
  const { page, project, a, errors } = await openCanvas({
    comments: [
      { id: 'c1', text: 'Bigger heading', createdAt: 1 },
      { id: 'c2', text: 'Less padding', createdAt: 2 },
    ],
  });
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
  await select(page, a.id);

  await page.getByRole('button', { name: /^Comment 2 on the whole sketch: Less padding/ }).click();
  await page.getByRole('button', { name: 'Copy comment 2 for the agent' }).click();
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  assert.match(clip, /Less padding \[comment c2\]/);
  assert.doesNotMatch(clip, /Bigger heading/, 'only that comment is copied');
  await eventually(async () => {
    const [c1, c2] = (await store.getProject(cwd, project.id)).nodes[0].comments;
    return c2.sentAt && !c1.sentAt;
  }, 'only c2 marked sent');
  await page.getByRole('button', { name: /^Copy 1 new for agent$/ }).waitFor();

  // The sketch's own tools come back once the comment is closed.
  await page.keyboard.press('Escape');
  // Fitting the frame is a sizing control now, not a toolbar action.
  await page.getByRole('group', { name: 'Frame size' }).waitFor();
  assert.equal(await page.getByRole('toolbar').getByRole('button', { name: 'Fit frame to preview' }).count(), 0);
  assert.equal(await page.getByRole('group', { name: 'Frame size' }).getByRole('button', { name: 'Fit frame to preview' }).count(), 1);
  assert.deepEqual(errors, []);
  await page.close();
});

test('delete undoes from the toast; zoom answers keys and a wheel over a preview', { skip }, async () => {
  const { page, a, b, errors } = await openCanvas();
  await select(page, b.id);
  await page.keyboard.press('Delete');
  assert.equal(await page.locator('[data-node-id]').count(), 1);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  assert.equal(await page.locator('[data-node-id]').count(), 2);

  const zoomLabel = () => page.getByRole('group', { name: 'Zoom' }).textContent();
  await page.keyboard.press('Escape');
  // The file opened fitted to the window; start from a known zoom.
  await page.keyboard.press('Control+0');
  await page.keyboard.press('Control+Equal');
  await eventually(async () => (await zoomLabel()).includes('125%'), 'zoom 125%');

  // A selected preview takes pointer events; ⌘/Ctrl + wheel over it must still zoom the canvas.
  await select(page, a.id);
  const frame = page.locator(`[data-node-id="${a.id}"] iframe`);
  await page.frameLocator(`[data-node-id="${a.id}"] iframe`).getByRole('button', { name: 'Go' }).waitFor();
  const box = await frame.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, 120);
  await page.keyboard.up('Control');
  await eventually(async () => !(await zoomLabel()).includes('125%'), 'zoom to change from a wheel over the preview');
  assert.deepEqual(errors, []);
  await page.close();
});

test('the next step is ink on yellow in both themes', { skip }, async () => {
  const { page, errors } = await openCanvas({ comments: [{ id: 'c1', text: 'Hi', createdAt: 1 }] });
  const copy = page.getByRole('button', { name: /^Copy 1 new for agent$/ });
  const look = () => copy.evaluate((el) => [getComputedStyle(el).color, getComputedStyle(el).backgroundColor].join(' on '));
  const light = await look();
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Switch to dark mode' }).click();
  await page.locator('html:not(.light)').waitFor({ state: 'attached' });
  await eventually(async () => (await look()) === light, 'the same button in the dark theme');
  assert.deepEqual(errors, []);
  await page.close();
});

test('with a key: triage labels comments, classify badges the frame, and the token check suggests a replacement', { skip }, async () => {
  // Its own server: this one has a (fake) Jev, and a repo with a colour token.
  const jevCwd = await mkdtemp(path.join(os.tmpdir(), 'klose-canvas-jev-'));
  const { writeFile, mkdir } = await import('node:fs/promises');
  await mkdir(path.join(jevCwd, 'src'), { recursive: true });
  await writeFile(path.join(jevCwd, 'src', 'globals.css'), '@theme { --color-brand-600: #1d4ed8; --color-brand-500: #2563eb; }', 'utf-8');
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    const answers = {};
    for (const [q, question] of Object.entries(body.questions)) {
      if (q === 'role') answers[q] = { choice: 'primitive', confidence: 0.9 };
      else if (q === 'kind') answers[q] = { choice: 'action', confidence: 0.8 };
      else if (q.endsWith('_kind')) answers[q] = { choice: 'visual', confidence: 0.9 };
      else if (q.endsWith('_effort')) answers[q] = { choice: 'quick', confidence: 0.75 };
      else {
        const first = Object.keys(question.criteria)[0];
        answers[q] = { probabilities: { [first]: 0.9, none: 0.1 } };
      }
    }
    return new Response(JSON.stringify({ model: 'jev-1.13.0', answers }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  const jevServer = createKloseServer({ cwd: jevCwd, publicDir, jev: { apiKey: 'k', fetchImpl } });
  await new Promise((resolve) => jevServer.listen(0, '127.0.0.1', resolve));
  const jevOrigin = `http://127.0.0.1:${jevServer.address().port}`;
  try {
    const project = await store.createProject(jevCwd, 'Jev');
    const a = await store.addNode(jevCwd, project.id, { name: 'Primary button', code: CARD, x: 100, y: 100, width: 420, height: 300, comments: [{ id: 'c1', text: 'Bigger', createdAt: 1 }] });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${jevOrigin}/canvas/${project.id}`);
    await page.locator(`[data-node-id="${a.id}"]`).waitFor();

    // Triage from the comment list: the comment gets its chip, the summary says "1 quick".
    await page.getByRole('button', { name: /^Show comments/ }).click();
    await page.getByRole('button', { name: 'Triage' }).click();
    await page.getByText('quick · visual').waitFor();
    await page.getByText('1 quick', { exact: true }).waitFor();
    await eventually(async () => (await store.getProject(jevCwd, project.id)).nodes[0].comments[0].triage?.effort === 'quick', 'triage on disk');

    // Classify from the toolbar: the frame's header shows the role and kind.
    await select(page, a.id);
    await page.getByRole('button', { name: 'More actions' }).click();
    await page.getByRole('menuitem', { name: 'Classify with Jev' }).click();
    await page.getByText('primitive · action').first().waitFor().catch(async (err) => {
      // Say what the page showed instead: a toast, an error, or nothing at all.
      const text = (await page.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 1500);
      const onDisk = JSON.stringify((await store.getProject(jevCwd, project.id)).nodes[0].classification || null);
      throw new Error(`${err.message}\npage errors: ${JSON.stringify(errors)}\non disk: ${onDisk}\npage text: ${text}`);
    });
    await eventually(async () => (await store.getProject(jevCwd, project.id)).nodes[0].classification?.role === 'primitive', 'classification on disk');

    // Check tokens: the stock blue gets a brand replacement.
    await page.getByRole('button', { name: 'More actions' }).click();
    await page.getByRole('menuitem', { name: 'Check it uses your tokens…' }).click();
    await page.getByRole('dialog', { name: 'Token check' }).getByText(/bg-blue-600 → bg-brand-/).waitFor();
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: jevOrigin });
    await page.getByRole('dialog', { name: 'Token check' }).getByRole('button', { name: 'Copy for agent' }).click();
    const clip = await page.evaluate(() => navigator.clipboard.readText());
    assert.match(clip, /Token check for the "Primary button" sketch/);
    assert.match(clip, /bg-blue-600 → bg-brand-\d+ \(--color-brand-\d+, 90%\)/);
    assert.deepEqual(errors, []);
    await page.close();
  } finally {
    // A step that failed leaves its page open, holding the update stream; without this the close never returns.
    jevServer.closeAllConnections?.();
    await new Promise((resolve) => jevServer.close(resolve));
    await rm(jevCwd, { recursive: true, force: true });
  }
});

test('a flow frame is approved from its header, and the agent changing it takes the approval back', { skip }, async () => {
  const project = await store.createProject(cwd, `Flow ${Date.now()}`);
  const frame = await store.addNode(cwd, project.id, { name: 'Enter email', step: 1, state: 'error', code: CARD, x: 100, y: 100, width: 520, height: 300 });
  const plain = await store.addNode(cwd, project.id, { name: 'Loose card', code: CARD, x: 700, y: 100, width: 420, height: 300 });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${origin}/canvas/${project.id}`);
  const card = page.locator(`[data-node-id="${frame.id}"]`);
  await card.waitFor();
  const approvalOnDisk = async () => (await store.getProject(cwd, project.id)).nodes.find((n) => n.id === frame.id).approval;

  // The step/state chip and the control are on flow frames only.
  await card.getByText('1 · error').waitFor();
  assert.equal(await page.locator(`[data-node-id="${plain.id}"]`).getByRole('button', { name: 'Approve' }).count(), 0);

  await card.getByRole('button', { name: 'Approve' }).click();
  await card.getByRole('button', { name: 'Approved' }).waitFor();
  await eventually(async () => (await approvalOnDisk())?.status === 'approved', 'the approval on disk');

  // Asking for changes replaces it; pressing it again clears it.
  await card.getByRole('button', { name: 'Changes' }).click();
  await eventually(async () => (await approvalOnDisk())?.status === 'changes', 'changes requested on disk');
  await card.getByRole('button', { name: 'Changes' }).click();
  await eventually(async () => !(await approvalOnDisk()), 'the verdict cleared on disk');

  // Approve again, then the agent rewrites the frame: the approval goes, on disk and on screen.
  await card.getByRole('button', { name: 'Approve' }).click();
  await eventually(async () => (await approvalOnDisk())?.status === 'approved', 'the second approval on disk');
  await store.updateNode(cwd, project.id, frame.id, { code: CARD.replace('Card</h1>', 'Card v2</h1>') });
  assert.equal(await approvalOnDisk(), undefined);
  await card.getByRole('button', { name: 'Approve', exact: true }).waitFor();
  assert.equal(await card.getByRole('button', { name: 'Approved' }).count(), 0);
  assert.deepEqual(errors, []);
  await page.close();
});

/** Holds the canvas's next save until `release` is called, before it reaches the server. */
async function holdNextSave(page) {
  let release;
  const released = new Promise((resolve) => { release = resolve; });
  let caught;
  const onItsWay = new Promise((resolve) => { caught = resolve; });
  await page.route('**/api/projects/*', async (route) => {
    if (route.request().method() !== 'PATCH') return route.continue();
    caught();
    await released;
    await route.continue();
  });
  return { onItsWay, release };
}

test("a save already on its way does not undo what the agent wrote meanwhile, even on the same sketch", { skip }, async () => {
  const { page, project, a, b, errors } = await openCanvas();
  const left = () => page.locator(`[data-node-id="${a.id}"]`).evaluate((el) => el.style.left);
  const { onItsWay, release } = await holdNextSave(page);
  await select(page, a.id);
  await page.keyboard.press('ArrowRight');
  await onItsWay;
  await store.updateNode(cwd, project.id, a.id, { code: CARD.replace('>Card<', '>Rewritten<') });
  await store.setNodeClassifications(cwd, project.id, { [b.id]: { role: 'primitive', kind: 'action', key: 'k' } });
  const c = await store.addNode(cwd, project.id, { name: 'Added meanwhile', code: CARD, x: 100, y: 500, width: 420, height: 300 });
  // And the user goes on working while it hangs.
  await page.keyboard.press('ArrowRight');
  release();

  await eventually(async () => (await store.getProject(cwd, project.id)).nodes[0].x === 140, 'both nudges on disk');
  const { nodes } = await store.getProject(cwd, project.id);
  assert.match(nodes[0].code, /Rewritten/);
  assert.equal(nodes[1].classification?.role, 'primitive');
  assert.equal(nodes[2]?.id, c.id);
  await page.frameLocator(`[data-node-id="${a.id}"] iframe`).getByText('Rewritten').waitFor();
  await page.locator(`[data-node-id="${c.id}"]`).waitFor();
  assert.equal(await left(), '140px');
  assert.deepEqual(errors, []);
  await page.close();
});

test('an ordinary save keeps the undo history', { skip }, async () => {
  const { page, project, a, errors } = await openCanvas();
  await select(page, a.id);
  await page.keyboard.press('ArrowRight');
  await eventually(async () => (await store.getProject(cwd, project.id)).nodes[0].x === 120, 'the nudge on disk');
  await page.getByRole('button', { name: 'All changes saved' }).waitFor();
  await page.waitForTimeout(500);
  await page.keyboard.press('Control+z');
  await eventually(async () => (await store.getProject(cwd, project.id)).nodes[0].x === 100, 'the undo on disk');
  assert.deepEqual(errors, []);
  await page.close();
});

test('edits a closed tab never saved come back without undoing what the agent wrote since', { skip }, async () => {
  const { page, project, a, errors } = await openCanvas();
  await page.route('**/api/projects/*', (route) => (route.request().method() === 'PATCH' ? route.abort() : route.continue()));
  await select(page, a.id);
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction((id) => localStorage.getItem(`project_wal_${id}`), project.id);
  await page.goto('about:blank');
  await store.updateNode(cwd, project.id, a.id, { name: 'Renamed by the agent' });
  await page.unroute('**/api/projects/*');
  await page.goto(`${origin}/canvas/${project.id}`);
  await page.getByText('Renamed by the agent').first().waitFor();
  await eventually(async () => (await store.getProject(cwd, project.id)).nodes[0].x === 120, 'the recovered nudge');
  assert.equal((await store.getProject(cwd, project.id)).nodes[0].name, 'Renamed by the agent');
  assert.deepEqual(errors, []);
  await page.close();
});
