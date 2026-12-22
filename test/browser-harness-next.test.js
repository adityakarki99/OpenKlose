import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createKloseServer } from '../server/http.js';
import { initHarness } from '../server/harness.js';
import * as store from '../server/store.js';

// The Next.js harness end to end: the pages Klose writes, served by a real
// `next dev`, framed by the built canvas. Needs Playwright, a built web/dist,
// and next (`npm install --no-save next@16.5.3`); without them it skips.

let playwright;
let nextBin;
try {
  playwright = await import('playwright');
  nextBin = createRequire(import.meta.url).resolve('next/dist/bin/next');
} catch {
  // Optional in local development.
}

process.env.KLOSE_HOME = await mkdtemp(path.join(os.tmpdir(), 'klose-home-'));
process.on('exit', () => rmSync(process.env.KLOSE_HOME, { recursive: true, force: true }));
delete process.env.KLOSE_SKETCHES;
delete process.env.KLOSE_HARNESS;

const here = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.resolve(here, '..', 'web', 'dist');
const executable = playwright?.chromium?.executablePath?.();
const canRun = !!nextBin && !!executable && existsSync(executable) && existsSync(path.join(publicDir, 'index.html'));
const skip = canRun ? false : 'Chromium, next or built web assets unavailable';

let browser;
let server;
let origin;
let cwd;
let next;
let app;

const freePort = () =>
  new Promise((resolve) => {
    const probe = createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

before(async () => {
  if (!canRun) return;
  // Inside the repo, so the fixture's imports resolve to this repo's node_modules.
  cwd = await mkdtemp(path.join(here, '.tmp-next-'));
  await cp(path.join(here, 'fixtures', 'next-app'), cwd, { recursive: true });
  const port = await freePort();
  app = `http://localhost:${port}`;
  next = spawn(process.execPath, [nextBin, 'dev', '-p', String(port)], { cwd, env: { ...process.env, NODE_ENV: 'development', NEXT_TELEMETRY_DISABLED: '1' }, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  let log = '';
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`next dev did not start:\n${log}`)), 30_000);
    const onData = (d) => {
      log += d;
      if (/Ready in/.test(log)) {
        clearTimeout(timer);
        resolve();
      }
    };
    next.stdout.on('data', onData);
    next.stderr.on('data', onData);
  });
  await initHarness(cwd, { devServer: app });
  server = createKloseServer({ cwd, publicDir });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await playwright.chromium.launch({ executablePath: executable, headless: true });
});

after(async () => {
  await browser?.close();
  if (server) await new Promise((resolve) => server.close(resolve));
  if (next) {
    const gone = new Promise((resolve) => next.once('exit', resolve));
    process.kill(-next.pid, 'SIGTERM'); // its own group: `next dev` runs the server in a child
    await gone;
  }
  if (cwd) await rm(cwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

async function open(node) {
  const project = await store.createProject(cwd, `Next harness ${Date.now()}`);
  const added = await store.addNode(cwd, project.id, { x: 100, y: 100, width: 420, height: 300, status: 'built', ...node });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(`${origin}/canvas/${project.id}`);
  const card = page.locator(`[data-node-id="${added.id}"]`);
  return { project, node: added, page, card, frame: page.frameLocator(`[data-node-id="${added.id}"] iframe[data-live-state]`) };
}

test('a built card renders the real component: root layout providers and styles, props, none of the app around it', { skip }, async () => {
  const { page, frame } = await open({ name: 'Card', builtFilePath: 'components/Card.tsx', exportName: 'Card', props: { title: 'Hello ✓', count: 3 } });
  const real = frame.locator('[data-real-card]');
  await real.waitFor();
  assert.equal(await real.locator('h2').innerText(), 'Real: Hello ✓');
  assert.equal(await real.locator('[data-count]').innerText(), '3');
  // --accent is set on the layout's <main>, whose box (200px wide, padded) is not kept.
  assert.equal(await real.evaluate((el) => getComputedStyle(el).color), 'rgb(1, 2, 3)');
  assert.deepEqual(await real.evaluate((el) => [el.getBoundingClientRect().left, el.getBoundingClientRect().width === document.body.clientWidth]), [0, true]);
  assert.equal(await frame.locator('[data-app-header]').isVisible(), false);
  assert.equal(await frame.locator('[data-app-nav]').isVisible(), false);
  // What the component itself adds to <body> still shows.
  // Clicked from inside: on the canvas an unselected card takes the pointer itself.
  await real.getByRole('button', { name: 'Details' }).evaluate((el) => el.click());
  await frame.locator('[data-dialog]').waitFor();
  await frame.locator('script[data-klose-bridge]').waitFor({ state: 'attached' });
  await page.close();
});

test('an async server component renders on the server, with its props', { skip }, async () => {
  const { page, frame } = await open({ name: 'Stats', builtFilePath: 'components/Stats.tsx', props: { label: 'Package' } });
  const real = frame.locator('[data-real-stats]');
  await real.waitFor();
  assert.equal(await real.innerText(), 'Package: next-fixture');
  await page.close();
});

const sketch = (body, imports = '') => `'use client';\nimport { Card } from '@/components/Card';\n${imports}\nexport default function Pricing() {\n  const [plan] = React.useState('Pro');\n  return <div data-sketch><Card title={plan} />${body}</div>;\n}`;

test('a sketch that would not compile is left out, says why, does not take the app down, and comes back when fixed', { skip }, async () => {
  const { project, node, page, card, frame } = await open({ name: 'Pricing', status: 'sketch', code: sketch('') });
  await frame.locator('[data-sketch] [data-real-card]').waitFor();

  for (const [code, why] of [
    [sketch('<Badge />', "import { Badge } from '@/components/Badge';"), /imports "@\/components\/Badge", which does not resolve/],
    [sketch('<Pill />', "import { Pill } from '@/components/Card';"), /"@\/components\/Card" does not export "Pill"/],
    [sketch('<b>'), /does not parse/],
    [sketch('<Stats />', "import Stats from '@/components/Stats';").replace("'use client';\n", ''), /only runs on the server/],
  ]) {
    await store.updateNode(cwd, project.id, node.id, { code });
    const notice = card.locator('[data-real-only="blocked"]');
    await notice.filter({ hasText: why }).waitFor();
    assert.equal((await fetch(app)).status, 200, `the app still works: ${why}`);
  }

  await store.updateNode(cwd, project.id, node.id, { code: sketch('<i data-fixed>ok</i>') });
  await frame.locator('[data-fixed]').waitFor();
  await page.close();
});
