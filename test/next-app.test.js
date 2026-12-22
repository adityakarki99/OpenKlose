import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, rmSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createKloseServer } from '../server/http.js';
import { harnessAddress, pageSlug, validateHarnessConfig } from '../server/harnessCore.js';
import { detectFramework, initHarness, readRegistryKeys, sketchSource } from '../server/harness.js';
import { planModule } from '../server/nextApp.js';
import { discoverRoutes } from '../server/routes.js';
import * as store from '../server/store.js';

// The Next.js side of the component harness without Next.js: which files are
// written where, and the check that keeps a component which would not compile
// out of the app. browser-harness-next.test.js runs the result in `next dev`.

const here = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(here, 'fixtures', 'next-app');
const cli = path.join(here, '..', 'bin', 'klose.js');
delete process.env.KLOSE_HARNESS;
delete process.env.KLOSE_SKETCHES;
process.env.KLOSE_HOME = await mkdtemp(path.join(os.tmpdir(), 'klose-home-'));
process.on('exit', () => rmSync(process.env.KLOSE_HOME, { recursive: true, force: true }));

/** The fixture in a temp folder, with enough of a node_modules: the parser Next.js ships is Babel's, which this repo has. */
async function withNextRepo(fn, { files = {}, parser = true } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'klose-next-'));
  const write = async (rel, text) => {
    await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
    await writeFile(path.join(dir, rel), text);
  };
  try {
    await cp(FIXTURE, dir, { recursive: true });
    for (const name of ['react', 'react-dom']) await write(`node_modules/${name}/package.json`, '{}');
    await write('node_modules/next/package.json', '{}');
    if (parser) {
      await mkdir(path.join(dir, 'node_modules/next/dist/compiled/babel'), { recursive: true });
      await symlink(path.join(here, '..', 'node_modules', '@babel', 'parser', 'lib', 'index.js'), path.join(dir, 'node_modules/next/dist/compiled/babel/parser.js'));
    }
    for (const [rel, text] of Object.entries(files)) await write(rel, text);
    await fn(dir, write);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
const read = (dir, rel) => readFile(path.join(dir, rel), 'utf-8');
/** What the canvas does when a card is deleted: saves the project without it. */
const removeCard = async (dir, id, nodeId) => {
  const project = await store.getProject(dir, id);
  await store.putProject(dir, { ...project, nodes: project.nodes.filter((n) => n.id !== nodeId) });
};
const pageOf = (key) => `app/klose-harness/${pageSlug(key)}/page.js`;

test('a Next.js app is detected, and its port and basePath are read', async () => {
  await withNextRepo(async (dir, write) => {
    assert.deepEqual(await detectFramework(dir), { framework: 'next', router: true });
    await write('next.config.mjs', "export default { basePath: '/docs' };\n");
    const { config, files } = await initHarness(dir);
    assert.deepEqual(config, { framework: 'next', devServer: 'http://localhost:3199/docs', harnessPath: '/klose-harness' });
    assert.deepEqual(files.map((f) => f.file), ['klose.config.json', 'klose.harness.tsx', 'klose.registry.ts']);
    assert.ok((await initHarness(dir)).files.every((f) => f.result === 'unchanged'));
    await rm(path.join(dir, 'app'), { recursive: true });
    assert.equal(await detectFramework(dir), null, 'no app or pages folder');
  });
});

test('config: the default path is not a private folder, and a param or a group is refused', () => {
  const next = (harnessPath) => validateHarnessConfig({ framework: 'next', devServer: 'http://localhost:3000', harnessPath });
  assert.equal(next(undefined).config.harnessPath, '/klose-harness');
  for (const bad of ['/(group)/klose', '/[id]', '/@slot/x']) assert.match(next(bad).error, /Next\.js/);
});

test('each component gets its own page, on the side it renders on, which goes when the card does', async () => {
  await withNextRepo(async (dir) => {
    const p = await store.createProject(dir, 'P');
    const card = await store.addNode(dir, p.id, { name: 'Card', status: 'built', builtFilePath: 'components/Card.tsx', exportName: 'Card' });
    await store.addNode(dir, p.id, { name: 'Stats', status: 'built', builtFilePath: 'components/Stats.tsx' });
    assert.deepEqual(await readRegistryKeys(dir), ['components/Card.tsx#Card', 'components/Stats.tsx#default']);

    const client = await read(dir, pageOf('components/Card.tsx#Card'));
    assert.match(client, /^'use client';$/m);
    assert.match(client, /process\.env\.NODE_ENV === 'production' \? null : \(\) => import\("\.\.\/\.\.\/\.\.\/components\/Card\.tsx"\)/);
    assert.match(client, /if \(!load\) notFound\(\);/);
    const server = await read(dir, pageOf('components/Stats.tsx#default'));
    assert.doesNotMatch(server, /use client/);
    assert.match(server, /await searchParams/);
    // The app map lists the app's own pages only.
    assert.deepEqual((await discoverRoutes(dir, { harnessPath: '/klose-harness' })).filter((r) => r.kind === 'page').map((r) => r.path), ['/']);

    await removeCard(dir, p.id, card.id);
    assert.ok(!existsSync(path.join(dir, path.dirname(pageOf('components/Card.tsx#Card')))));
    assert.ok(existsSync(path.join(dir, pageOf('components/Stats.tsx#default'))));
  });
});

test('a page someone edited is neither rewritten nor removed', async () => {
  await withNextRepo(async (dir) => {
    const p = await store.createProject(dir, 'P');
    const card = await store.addNode(dir, p.id, { name: 'Card', status: 'built', builtFilePath: 'components/Card.tsx', exportName: 'Card' });
    const page = pageOf('components/Card.tsx#Card');
    await writeFile(path.join(dir, page), (await read(dir, page)) + '// mine\n');
    await removeCard(dir, p.id, card.id);
    assert.match(await read(dir, page), /\/\/ mine/);
  });
});

test('the address: a page per component, props in the query, or in the fragment when they are long', () => {
  const config = { framework: 'next', devServer: 'http://localhost:3000', harnessPath: '/klose-harness' };
  const node = { status: 'built', builtFilePath: 'components/Card.tsx', exportName: 'Card' };
  const key = 'components/Card.tsx#Card';
  const base = `http://localhost:3000/klose-harness/${pageSlug(key)}?c=components%2FCard.tsx`;
  assert.equal(harnessAddress(config, node, [key]), `${base}#Card`);
  const short = harnessAddress(config, { ...node, props: { a: 1 } }, [key]);
  assert.equal(short, `${base}&props=${encodeURIComponent(btoa('{"a":1}'))}#Card`);
  const long = harnessAddress(config, { ...node, props: { a: 'x'.repeat(9000) } }, [key]);
  assert.ok(long.startsWith(`${base}#Card&props=`));
  assert.notEqual(pageSlug('a/Card.tsx#Card'), pageSlug('a/card.tsx#card'));
});

test('the pages router, a repo without a root layout, and a harness path that starts with "_"', async () => {
  await withNextRepo(async (dir, write) => {
    await rm(path.join(dir, 'app'), { recursive: true });
    await write('pages/index.tsx', 'export default function Home() { return <p />; }\n');
    const p = await store.createProject(dir, 'P');
    await store.addNode(dir, p.id, { name: 'Card', status: 'built', builtFilePath: 'components/Card.tsx', exportName: 'Card' });
    await store.addNode(dir, p.id, { name: 'Stats', status: 'built', builtFilePath: 'components/Stats.tsx' });
    assert.deepEqual(await readdir(path.join(dir, 'pages/klose-harness')), [`${pageSlug('components/Card.tsx#Card')}.js`], 'no page for a server component');
    assert.match(await read(dir, `pages/klose-harness/${pageSlug('components/Card.tsx#Card')}.js`), /getStaticProps/);
  });
  await withNextRepo(async (dir) => {
    await mkdir(path.join(dir, 'app/[locale]'));
    await rename(path.join(dir, 'app/layout.tsx'), path.join(dir, 'app/[locale]/layout.tsx'));
    await writeFile(path.join(dir, 'app/[locale]/layout.tsx'), (await read(dir, 'app/[locale]/layout.tsx')).replace('./globals.css', '../globals.css'));
    await initHarness(dir, { harnessPath: '/__klose' });
    const p = await store.createProject(dir, 'P');
    await store.addNode(dir, p.id, { name: 'Card', status: 'built', builtFilePath: 'components/Card.tsx', exportName: 'Card' });
    assert.match(await read(dir, 'app/%5F%5Fklose/layout.js'), /import "\.\.\/globals\.css";[\s\S]*<html lang="en">/);
  });
});

test('planModule: what would not compile, and which side renders the rest', async () => {
  const files = {
    'node_modules/icons/package.json': '{"types":"./index.d.ts"}',
    'node_modules/icons/index.d.ts': 'export declare const Star: any;\nexport declare const Moon: any;\n',
    'node_modules/untyped/package.json': '{}',
    'lib/index.ts': "export * from './db';\nexport type Row = { id: string };\n",
    'lib/db.ts': "import { headers } from 'next/headers';\nexport const rows = async () => [await headers()];\n",
    'lib/actions.ts': "'use server';\nimport { rows } from './db';\nexport async function save() { return rows(); }\n",
    'components/logo.svg': '<svg />',
  };
  await withNextRepo(async (dir) => {
    const plan = (code) => planModule(dir, 'klose.sketches/x.tsx', code);
    for (const [code, problem] of [
      ["import { Gone } from '../components/Gone';", /"\.\.\/components\/Gone", which does not resolve/],
      ["import { Gone } from '@/components/Gone';", /"@\/components\/Gone", which does not resolve/],
      ["import x from 'not-installed';", /"not-installed", which does not resolve/],
      ["import { Nope } from '@/components/Card';", /"@\/components\/Card" does not export "Nope"/],
      ["import Card from '@/components/Card';", /no default export/],
      ["import { Sun } from 'icons';", /"icons" does not export "Sun"/],
      ["const later = () => import('./gone');", /"\.\/gone", which does not resolve/],
      ['export default () => <div>;', /does not parse/],
      ["import { useState } from 'react';\nimport Stats from '@/components/Stats';", /hooks, which need "use client", together with .+, which only runs on the server/],
    ]) assert.match((await plan(code)).problem || 'no problem', problem, code);

    for (const [code, mode] of [
      ["import { Star, Moon as Night } from 'icons';\nimport { anything } from 'untyped';", 'client'],
      ["import { Card } from '@/components/Card';\nimport logo from '../components/logo.svg';", 'client'],
      ["import { type Row, rows } from '@/lib';", 'server'],
      ["import type { Whatever } from '@/not/there';", 'client'],
      ["import { save } from '@/lib/actions';", 'client'], // a server action is called from the browser
      ["import Stats from '@/components/Stats';", 'server'],
      ['export default async function Page() { return <p />; }', 'server'],
      ["// import x from './gone'\nconst text = \"from './gone'\";", 'client'],
    ]) assert.deepEqual(await plan(code), { mode }, code);
    assert.match((await planModule(dir, 'components/Moved.tsx')).problem, /not in the repo/);
  }, { files });

  // Before `npm install` there is no parser, and an alias in next.config.* can't be followed: neither is a reason to refuse.
  await withNextRepo(async (dir) => {
    assert.deepEqual(await planModule(dir, 'x.tsx', "import { Nope } from '@/components/Card';"), { mode: 'client' });
    assert.match((await planModule(dir, 'x.tsx', "import a from './gone';")).problem, /does not resolve/);
  }, { parser: false });
  await withNextRepo(async (dir) => {
    assert.deepEqual(await planModule(dir, 'x.tsx', "import a from 'ui/thing';"), { mode: 'client' });
  }, { files: { 'next.config.js': "module.exports = { turbopack: { resolveAlias: { ui: './components' } } };\n" } });
});

test('a sketch that would not compile gets no file and no page, and the CLI and the API say why', async () => {
  await withNextRepo(async (dir) => {
    await initHarness(dir);
    const p = await store.createProject(dir, 'P');
    const code = "import { Badge } from '@/components/Badge';\nexport default function S() { return <Badge />; }";
    const run = (...args) => spawnSync(process.execPath, [cli, ...args], { cwd: dir, encoding: 'utf-8', env: process.env });
    const added = run('project', 'add-node', p.id, JSON.stringify({ name: 'Plans', code }));
    assert.equal(added.status, 0, added.stderr);
    assert.match(added.stderr, /"Plans" \(.+\) is not drawn by your dev server: it imports "@\/components\/Badge", which does not resolve/);
    const [node] = (await store.getProject(dir, p.id)).nodes;
    assert.ok(!existsSync(path.join(dir, 'klose.sketches')) && !existsSync(path.join(dir, 'app/klose-harness')));

    const server = createKloseServer({ cwd: dir, publicDir: dir });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const info = await (await fetch(`http://127.0.0.1:${server.address().port}/api/harness`)).json();
      assert.deepEqual(info.registry, []);
      assert.match(info.blockedCards[node.id], /does not resolve/);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
    const fixed = run('project', 'update-node', p.id, node.id, JSON.stringify({ code: code.replaceAll('Badge', 'Card') }));
    assert.doesNotMatch(fixed.stderr, /not drawn/);
    assert.equal((await readRegistryKeys(dir)).length, 1);
  });
});

test('a sketch keeps "use client" on its first line when React is added to it', () => {
  const source = (code) => sketchSource({ id: 'a', name: 'A', code }, {}).split('\n').filter((l) => l && !/^(\/\/|\/\*)/.test(l));
  assert.deepEqual(source(`"use client"\n\nexport default () => null;`), ['"use client"', "import React from 'react';", 'export default () => null;']);
  assert.deepEqual(source('export default () => null;'), ["import React from 'react';", 'export default () => null;']);
});
