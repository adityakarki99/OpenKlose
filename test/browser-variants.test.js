import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, rmSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createKloseServer } from '../server/http.js';
import * as store from '../server/store.js';

// What the agent says and proposes, on the canvas: its comments and the user's
// answers, versions of a sketch as tabs, and keeping one.

let playwright;
try {
  playwright = await import('playwright');
} catch {
  // Optional in local development.
}

process.env.KLOSE_HOME = await mkdtemp(path.join(os.tmpdir(), 'klose-home-'));
process.on('exit', () => rmSync(process.env.KLOSE_HOME, { recursive: true, force: true }));

const publicDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'web', 'dist');
const executable = playwright?.chromium?.executablePath?.();
const canRun = !!executable && existsSync(executable) && existsSync(path.join(publicDir, 'index.html'));
const skip = canRun ? false : 'Chromium or built web assets unavailable';

const sketch = (word) => `export default function Card() {
  return <div className="p-6"><h1 className="text-xl">${word}</h1><button className="mt-4 rounded px-3 py-1">Go</button></div>;
}`;

let browser;
let server;
let origin;
let cwd;

before(async () => {
  if (!canRun) return;
  cwd = await mkdtemp(path.join(os.tmpdir(), 'klose-variants-'));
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

async function open(node = {}, variants = []) {
  const project = await store.createProject(cwd, 'Versions');
  const added = await store.addNode(cwd, project.id, { name: 'Venue card', code: sketch('First'), x: 100, y: 200, width: 480, height: 320, ...node });
  if (variants.length) await store.addVariants(cwd, project.id, added.id, variants);
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(8000);
  await page.goto(`${origin}/canvas/${project.id}`);
  const card = page.locator(`[data-node-id="${added.id}"]`);
  await card.waitFor();
  const saved = async () => (await store.getProject(cwd, project.id)).nodes[0];
  const until = async (done) => {
    for (let i = 0; i < 60; i++) {
      if (done(await saved())) return saved();
      await page.waitForTimeout(100);
    }
    return saved();
  };
  return { page, card, node: added, until, app: card.locator('iframe:visible').contentFrame() };
}
const VERSIONS = [{ name: 'Quiet', note: 'Less colour.', code: sketch('Second') }, { name: 'Loud', code: sketch('Third') }];

test('the agent’s comment is answered in place, and the answer is feedback', { skip }, async () => {
  const { page, card, until } = await open({ comments: [{ id: 'c1', text: 'Should the button say Email?', by: 'agent', createdAt: 1 }] });
  await card.focus();
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: /Agent’s comment 1/ }).click();
  await page.getByRole('textbox', { name: 'Reply to comment 1' }).fill('Yes, Email venue.');
  await page.keyboard.press('Enter');
  const node = await until((n) => n.comments[0].replies?.length);
  assert.equal(node.comments[0].replies[0].text, 'Yes, Email venue.');
  const feedback = await store.listFeedback(cwd);
  assert.deepEqual(feedback.filter((f) => f.nodeId === node.id).map((f) => f.commentId), ['c1']);
  await page.close();
});

test('versions are tabs: flip through them, keep one, undo it', { skip }, async () => {
  const { page, card, app, until } = await open({}, VERSIONS);
  await app.getByRole('heading', { name: 'First' }).waitFor();
  const tabs = card.getByRole('tab');
  assert.equal(await tabs.count(), 3);
  await tabs.nth(1).click();
  await app.getByRole('heading', { name: 'Second' }).waitFor();
  await card.getByText('Less colour.').waitFor();
  await page.keyboard.press('ArrowRight');
  await app.getByRole('heading', { name: 'Third' }).waitFor();
  await card.getByRole('button', { name: 'Keep this one' }).click();
  let node = await until((n) => !n.variants?.length);
  assert.equal(node.code, sketch('Third'));
  assert.equal(await tabs.count(), 0);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  node = await until((n) => n.variants?.length === 2);
  assert.equal(node.code, sketch('First'));
  assert.equal(await tabs.count(), 3);
  await page.close();
});

test('a version of what is built already is chosen, handed over, and gone once built', { skip }, async () => {
  const { page, card, node, until } = await open({ status: 'built', builtFilePath: 'src/VenueCard.tsx' }, VERSIONS);
  await card.getByRole('tab').nth(1).click();
  await card.getByRole('button', { name: 'Build this one' }).click();
  const chosen = await until((n) => n.variants?.some((v) => v.chosen));
  assert.equal(chosen.code, sketch('First'), 'the built file is still what it was');
  assert.equal(chosen.variants.find((v) => v.chosen).name, 'Quiet');
  await card.getByRole('button', { name: 'Chosen' }).waitFor();
  const project = (await store.listChosen(cwd)).find((c) => c.nodeId === node.id);
  assert.ok(project);
  await store.markVariantBuilt(cwd, project.projectId, node.id);
  await page.waitForFunction((id) => !document.querySelector(`[data-node-id="${id}"] [role="tab"]`), node.id);
  await page.close();
});
