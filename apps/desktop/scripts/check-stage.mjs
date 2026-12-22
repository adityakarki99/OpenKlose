#!/usr/bin/env node
// Starts a real Vite app on the stage with the Node and the klose package the
// desktop app ships, and reads a page and a module off it:
//
//   node scripts/check-stage.mjs <bundled node> <klose-package/bin/klose.js>
//
// A signed Mac app may refuse the native parts of the user's own Vite; that
// shows only here, with the signed Node and somebody else's packages.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const [node, cli] = process.argv.slice(2).map((p) => path.resolve(p));
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'klose-check-stage-')));
const app = path.join(dir, 'app');

const port = await new Promise((resolve) => {
  const server = createServer().listen(0, '127.0.0.1', () => {
    const { port } = server.address();
    server.close(() => resolve(port));
  });
});

cpSync(path.join(repo, 'test', 'fixtures', 'stage-app'), app, { recursive: true });
symlinkSync(path.join(repo, 'node_modules'), path.join(app, 'node_modules'), 'junction');
writeFileSync(path.join(app, 'klose.stage', 'stage.json'), JSON.stringify({ port }));

const klose = (...args) => {
  const { status, stdout, stderr } = spawnSync(node, [cli, ...args], { cwd: app, encoding: 'utf-8', timeout: 120_000, env: { ...process.env, KLOSE_HOME: path.join(dir, 'home') } });
  console.log(`klose ${args.join(' ')}\n${stdout}${stderr}`);
  return status;
};

try {
  assert.equal(klose('stage', 'up'), 0, 'the stage starts');
  const page = await fetch(`http://localhost:${port}/`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /__klose\/stage\.js/);
  const module = await fetch(`http://localhost:${port}/src/main.tsx`);
  assert.equal(module.status, 200);
  assert.match(await module.text(), /jsx/i, 'the app\'s own Vite compiled it');
  console.log('The app runs on the stage.');
} finally {
  klose('stage', 'down');
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
