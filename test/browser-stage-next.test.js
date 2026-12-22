import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stageRequests, startStage, stopStage } from '../server/stage.js';

// A real `next dev` on the stage: what its server asks for is answered by
// stand-ins, a module that talks to a database is swapped, and nothing else
// gets out. Needs next (`npm install --no-save next@16.5.3`); without it, it skips.

const here = path.dirname(fileURLToPath(import.meta.url));
let hasNext = false;
try {
  createRequire(import.meta.url).resolve('next/dist/bin/next');
  hasNext = existsSync(path.join(here, 'fixtures', 'next-app'));
} catch {
  // Optional in local development.
}
const skip = hasNext ? false : 'next is not installed';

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
  if (!hasNext) return;
  cwd = await mkdtemp(path.join(here, '.tmp-stage-next-'));
  await cp(path.join(here, 'fixtures', 'next-app'), cwd, { recursive: true });
  await mkdir(path.join(cwd, 'app', 'orders'), { recursive: true });
  await mkdir(path.join(cwd, 'klose.stage'), { recursive: true });
  await writeFile(path.join(cwd, 'app', 'orders', 'db.ts'), "export const who = async (): Promise<string> => { throw new Error('the real database was asked'); };\n");
  await writeFile(path.join(cwd, 'klose.stage', 'db.ts'), "export const who = async () => 'Priya, from the stand-in';\n");
  await writeFile(
    path.join(cwd, 'app', 'orders', 'page.tsx'),
    `import { cookies } from 'next/headers';
import { who } from './db';
export const dynamic = 'force-dynamic';
export default async function Orders() {
  const orders = await fetch('https://api.example.com/orders').then((r) => r.json());
  const other = await fetch('https://elsewhere.example.com/x').then((r) => r.status, () => 'blocked');
  return <main><h1>{orders[0].name}</h1><p>{await who()}</p><p>session {(await cookies()).get('session')?.value}</p><p>other {other}</p></main>;
}
`
  );
  await writeFile(
    path.join(cwd, 'klose.stage', 'stage.json'),
    JSON.stringify({
      port: await freePort(),
      modules: { 'app/orders/db.ts': 'klose.stage/db.ts' },
      requests: { 'GET https://api.example.com/orders': { body: [{ name: 'Order 42' }] } },
      cookies: { session: 'abc' },
    })
  );
  stage = await startStage(cwd);
});

after(async () => {
  if (!cwd) return;
  await stopStage(cwd);
  await rm(cwd, { recursive: true, force: true });
});

test('a page rendered on the server gets its stand-ins too, and nothing else gets out', { skip }, async () => {
  assert.equal(stage.phase, 'ready');
  const html = (await (await fetch(`${stage.url}/orders`)).text()).replace(/<!--.*?-->/g, '').match(/<h1>.*?<\/main>/s)?.[0] || 'no page';
  assert.match(html, /<h1>Order 42<\/h1>/);
  assert.match(html, /Priya, from the stand-in/);
  assert.match(html, /session abc/);
  assert.match(html, /other (501|blocked)/);
  // A reset, or a browser that has yet to run anything, gets the login as written; one that logged out stays out.
  const read = async (cookie) => (await (await fetch(`${stage.url}/orders`, { headers: { cookie } })).text()).replace(/<!--.*?-->/g, '').match(/session (\w*)/)[1];
  const epoch = /"epoch":"([^"]+)"/.exec(await (await fetch(`${stage.url}/__klose/stage.js`)).text())[1];
  assert.equal(await read('__klose=older; session=stale'), 'abc');
  assert.equal(await read(`__klose=${epoch}; session=mine`), 'mine');
  assert.equal(await read(`__klose=${epoch}`), '');
  const { requests } = await stageRequests(cwd);
  assert.ok(requests.some((r) => r.by === 'refused' && r.url.startsWith('https://elsewhere.example.com')), JSON.stringify(requests));
});
