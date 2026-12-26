import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createKloseServer } from '../server/http.js';
import * as store from '../server/store.js';

// `npm run dev`: the canvas served by Vite from source, with /api proxied to
// the Klose server. Needs Playwright, but no built web/dist.

let playwright;
try {
  playwright = await import('playwright');
} catch {
  // Optional in local development.
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const executable = playwright?.chromium?.executablePath?.();
const skip = executable && existsSync(executable) ? false : 'Chromium unavailable';

test('under the Vite dev server a sketch renders in its sandbox, and other sites still get nothing', { skip }, async () => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), 'klose-dev-test-'));
  const api = createKloseServer({ cwd, publicDir: path.join(cwd, 'none') });
  let vite;
  let browser;
  try {
    await new Promise((resolve) => api.listen(0, '127.0.0.1', resolve));
    const { createServer } = await import('vite');
    vite = await createServer({
      root,
      configFile: path.join(root, 'vite.config.ts'),
      logLevel: 'silent',
      // Its own cache, so a dev server already running here is left alone.
      cacheDir: path.join(cwd, 'vite'),
      server: { host: '127.0.0.1', port: 0, hmr: false, proxy: { '/api': `http://127.0.0.1:${api.address().port}` } },
    });
    await vite.listen();
    const origin = `http://127.0.0.1:${vite.httpServer.address().port}`;

    const project = await store.createProject(cwd, 'Dev');
    const node = await store.addNode(cwd, project.id, {
      name: 'Dev sketch', x: 100, y: 100, width: 420, height: 300,
      code: 'export default function C() { return <button>Drawn from source</button>; }',
    });
    browser = await playwright.chromium.launch({ executablePath: executable, headless: true });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(`${origin}/canvas/${project.id}`);
    await page.frameLocator(`[data-node-id="${node.id}"] iframe`).getByRole('button', { name: 'Drawn from source' }).waitFor();

    const allowed = async (from) => (await fetch(`${origin}/preview-runtime.tsx`, { headers: { Origin: from } })).headers.get('access-control-allow-origin');
    assert.equal(await allowed('null'), 'null');
    assert.equal(await allowed('https://evil.example'), null);
    // Any site can make a `null` origin, so the project data must stay closed to it.
    const refused = await fetch(`${origin}/api/projects`, { headers: { Origin: 'null' } });
    assert.equal(refused.status, 403);
    assert.equal((await refused.json()).code, 'FORBIDDEN_ORIGIN');
  } finally {
    await browser?.close();
    await vite?.close();
    if (api.listening) await new Promise((resolve) => api.close(resolve));
    await rm(cwd, { recursive: true, force: true });
  }
});
