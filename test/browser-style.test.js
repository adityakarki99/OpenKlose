import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createKloseServer } from '../server/http.js';
import * as store from '../server/store.js';

// Restyling an element of a sketch by hand (components/Canvas/StylePanel.tsx),
// in headless Chromium against a real server. Skips without Playwright and a
// built web/dist, like the other browser tests.

let playwright;
try {
  playwright = await import('playwright');
} catch {
  // Optional in local development.
}

const publicDir = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), 'web', 'dist');
const executable = playwright?.chromium?.executablePath?.();
const canRun = !!executable && existsSync(executable) && existsSync(path.join(publicDir, 'index.html'));
const skip = canRun ? false : 'Chromium or built web assets unavailable';

const CODE = `const Tag = (props) => <em {...props} />;
export default function Panel() {
  return (
    <div className="bg-white p-6">
      <h1 className="text-xl">Title</h1>
      <button className="rounded bg-blue-600 px-3 py-1 text-white">Go</button>
      <Tag style={{ display: 'block' }}>Drawn by a component</Tag>
    </div>
  );
}`;

let browser;
let server;
let origin;
let cwd;

before(async () => {
  if (!canRun) return;
  cwd = await mkdtemp(path.join(os.tmpdir(), 'klose-style-test-'));
  await mkdir(path.join(cwd, 'src'));
  await writeFile(path.join(cwd, 'src', 'globals.css'), ':root { --primary: rgb(1 128 64); } @theme inline { --color-primary: var(--primary); --radius-card: 14px; }');
  server = createKloseServer({ cwd, publicDir });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await playwright.chromium.launch({ executablePath: executable, headless: true });
});

after(async () => {
  await browser?.close();
  server?.closeAllConnections?.();
  if (server) await new Promise((resolve) => server.close(resolve));
  if (cwd) await rm(cwd, { recursive: true, force: true });
});

async function eventually(fn, what, timeout = 8000) {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeout) {
    last = await fn();
    if (last) return last;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.fail(`timed out waiting for ${what}`);
}

async function open(extra = {}) {
  const project = await store.createProject(cwd, `Style ${Date.now()}`);
  const node = await store.addNode(cwd, project.id, { name: 'Panel', code: CODE, x: 100, y: 120, width: 420, height: 300, ...extra });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${origin}/canvas/${project.id}`);
  await page.locator(`[data-node-id="${node.id}"]`).click({ position: { x: 200, y: 16 } });
  const frame = page.frameLocator(`[data-node-id="${node.id}"] iframe`);
  const code = async () => (await store.getProject(cwd, project.id)).nodes[0].code;
  return { page, node, project, frame, code, errors, panel: page.getByRole('dialog', { name: 'Style' }) };
}

test("a clicked element takes the repo's tokens, in the preview and in the sketch's code, and undo puts it back", { skip }, async () => {
  const { page, frame, code, panel, errors } = await open();
  const button = frame.getByRole('button', { name: 'Go' });
  const background = () => button.evaluate((el) => getComputedStyle(el).backgroundColor);
  await page.getByRole('button', { name: 'Style', exact: true }).click();
  await panel.getByText('Click an element in the preview').waitFor();
  await button.click();

  await panel.getByRole('button', { name: /^Background/ }).click();
  await panel.getByRole('button', { name: 'primary', exact: true }).click();
  await eventually(async () => (await background()) === 'rgb(1, 128, 64)', 'the token in the preview');
  await eventually(async () => (await code()) === CODE.replace('bg-blue-600', 'bg-primary'), 'only that class changed on disk');

  await panel.getByRole('button', { name: /^Corner radius/ }).click();
  await panel.getByRole('button', { name: 'card', exact: true }).click();
  await eventually(async () => (await code()).includes('rounded-card bg-primary px-3'), 'the second change on top of the first');

  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await eventually(async () => (await background()) !== 'rgb(1, 128, 64)', 'undo in the preview');
  await panel.getByRole('button', { name: /^Background.*blue-600/ }).waitFor();
  await eventually(async () => (await code()) === CODE, 'undo on disk');

  // Up to the element around it, which has the padding.
  await panel.getByRole('navigation', { name: 'Element' }).getByRole('button', { name: 'div' }).last().click();
  await panel.getByRole('button', { name: /^Padding/ }).click();
  await panel.getByRole('group', { name: 'Padding choices' }).getByRole('button', { name: '2', exact: true }).click();
  await eventually(async () => (await code()).includes('className="bg-white p-2"'), 'the parent restyled');

  // Escape closes the panel and nothing else.
  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'detached' });
  assert.equal(await page.getByRole('toolbar', { name: 'Panel actions' }).count(), 1);
  assert.deepEqual(errors, []);
  await page.close();
});

test('an element the sketch does not write itself is not guessed at: it becomes a comment', { skip }, async () => {
  const { page, frame, code, panel, errors } = await open();
  await page.getByRole('button', { name: 'Style', exact: true }).click();
  await frame.getByText('Drawn by a component').click();
  await panel.getByRole('alert').getByText(/Klose can't|a component it uses|isn't written/).waitFor();
  assert.equal(await panel.getByRole('listitem').count(), 0);
  await panel.getByRole('button', { name: 'Ask the agent in a comment' }).click();
  await panel.waitFor({ state: 'detached' });
  await page.getByRole('textbox', { name: /^Comment on .+, about <em> "Drawn by a component"/ }).waitFor();
  assert.equal(await code(), CODE);
  assert.deepEqual(errors, []);
  await page.close();
});

test("the agent rewriting the sketch drops the pick instead of editing code that moved", { skip }, async () => {
  const { page, project, node, frame, panel, errors } = await open();
  await page.getByRole('button', { name: 'Style', exact: true }).click();
  await frame.getByRole('button', { name: 'Go' }).click();
  await panel.getByRole('button', { name: /^Background/ }).waitFor();
  await store.updateNode(cwd, project.id, node.id, { code: CODE.replace('<h1', '<hr />\n<h1') });
  await panel.getByText('Click an element in the preview').waitFor();
  assert.deepEqual(errors, []);
  await page.close();
});

test("a built card can't be styled: it shows the real file", { skip }, async () => {
  const { page, errors } = await open({ status: 'built', builtFilePath: 'src/Panel.tsx' });
  await page.getByRole('toolbar', { name: 'Panel actions' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Comment', exact: true }).isEnabled(), true);
  assert.equal(await page.getByRole('button', { name: 'Style', exact: true }).isDisabled(), true);
  assert.deepEqual(errors, []);
  await page.close();
});
