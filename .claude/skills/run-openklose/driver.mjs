#!/usr/bin/env node
// Runs this checkout's klose in a throwaway repo and drives its canvas in
// headless Chromium. See SKILL.md next to this file.
//
//   driver.mjs up [--fresh] [--port=N]   make the scratch repo (if needed), init, serve
//   driver.mjs cli <args...>    any klose command, inside the scratch repo
//   driver.mjs drive [route]    open the canvas (or route), run commands from stdin
//   driver.mjs down [--purge]   stop the server; --purge deletes the scratch repo
//
// Everything lives under KLOSE_RUN_DIR (default /tmp/klose-run): repo/, home/, shots/.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const checkout = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const base = path.resolve(process.env.KLOSE_RUN_DIR || '/tmp/klose-run');
const repo = path.join(base, 'repo');
const home = path.join(base, 'home');
const shots = path.join(base, 'shots');
const marker = path.join(base, '.klose-run');

// klose reads ~/.claude and writes ~/.klose: keep both away from the real home.
const env = { ...process.env, HOME: home, USERPROFILE: home };
for (const key of ['KLOSE_HOME', 'CLAUDE_CONFIG_DIR', 'KLOSE_PORT']) delete env[key];

function die(message) {
  console.error(`driver: ${message}`);
  process.exit(1);
}

function klose(args, options = {}) {
  return spawnSync(process.execPath, [path.join(checkout, 'bin/klose.js'), ...args], { cwd: repo, env, encoding: 'utf-8', ...options });
}

function mustKlose(args) {
  const result = klose(args);
  if (result.status !== 0) die(`klose ${args.join(' ')} exited ${result.status}\n${result.stdout}${result.stderr}`);
  return result.stdout;
}

function origin() {
  try {
    return `http://127.0.0.1:${JSON.parse(readFileSync(path.join(repo, '.klose/server.json'), 'utf-8')).port}`;
  } catch {
    return die('no server running: run "up" first');
  }
}

const FILES = {
  'package.json': '{ "name": "scratch-app", "private": true }\n',
  'src/index.css': ':root {\n  --color-primary: #0f766e;\n  --color-surface: #f8fafc;\n  --radius-md: 10px;\n}\n',
  'components/ui/Button.tsx':
    'export function Button({ label, onClick }: { label: string; onClick?: () => void }) {\n' +
    '  return <button onClick={onClick} className="rounded-md bg-primary px-4 py-2 text-white">{label}</button>;\n}\n',
};

function purge() {
  if (!existsSync(base)) return;
  if (!existsSync(marker)) die(`${base} was not made by this driver, so it is not deleted`);
  rmSync(base, { recursive: true, force: true });
}

function up(fresh, port) {
  if (!existsSync(path.join(checkout, 'web/dist/index.html'))) die('web/dist is missing: run "npm run build" first');
  if (existsSync(repo)) klose(['stop']);
  if (fresh) purge();
  if (!existsSync(marker)) {
    if (existsSync(base)) die(`${base} exists and was not made by this driver: set KLOSE_RUN_DIR`);
    for (const dir of [home, shots, path.join(repo, '.git')]) mkdirSync(dir, { recursive: true });
    writeFileSync(marker, '');
    for (const [file, text] of Object.entries(FILES)) {
      mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
      writeFileSync(path.join(repo, file), text);
    }
    mustKlose(['init']);
  }
  mustKlose(['serve', '--detach', `--port=${port}`]);
  console.log(`repo   ${repo}\nshots  ${shots}\nurl    ${origin()}`);
  for (const p of JSON.parse(mustKlose(['project', 'list']))) console.log(`project ${p.id}  ${p.name} (${p.nodes.length} sketches)`);
}

async function drive(route) {
  // KLOSE_URL: another front end for the same server, such as the Vite dev server.
  const url = process.env.KLOSE_URL || origin();
  // require, not import: a global Playwright is found through NODE_PATH, which ESM ignores.
  let chromium;
  try {
    ({ chromium } = createRequire(import.meta.url)('playwright'));
  } catch {
    die('Playwright not found: npm install --no-save playwright@1.56.1 && npx playwright install chromium');
  }
  if (!route) {
    const projects = await (await fetch(`${url}/api/projects`)).json();
    route = projects[0] ? `/canvas/${projects[0].id}` : '/projects';
  }
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(`uncaught: ${e.message}`));

  const card = (name) => page.locator('[data-node-id]').filter({ has: page.getByText(name, { exact: true }) }).first();
  // "Card name > selector" reaches into that card's preview iframe.
  const target = (arg) => {
    const [name, inner] = arg.split(/ > (.*)/s);
    return inner ? card(name).frameLocator('iframe').locator(inner).first() : page.locator(arg).first();
  };
  const commands = {
    nav: async (to) => void (await page.goto(new URL(to, url).href)),
    'wait-for': (sel) => target(sel).waitFor(),
    cards: async () => {
      for (const el of await page.locator('[data-node-id]').all()) console.log(`  ${await el.getAttribute('data-node-id')}  ${await el.getAttribute('aria-label')}`);
    },
    // The header strip: a press lower down lands in the preview.
    select: (name) => card(name).click({ position: { x: 60, y: 16 } }),
    click: (sel) => target(sel).click(),
    // Waits for the field first; typing straight after a click loses the first keys.
    fill: (rest) => {
      const [sel, text] = rest.split(/ :: (.*)/s);
      if (text === undefined) throw new Error('usage: fill <selector> :: <text>');
      return target(sel).fill(text);
    },
    // The canvas saves after a pause; until then the CLI reads the old file.
    saved: () => page.locator('button[aria-label="All changes saved"]').waitFor(),
    type: (text) => page.keyboard.type(text),
    press: (key) => page.keyboard.press(key),
    text: async (sel) => console.log((await target(sel || 'body').innerText()).replace(/^/gm, '  ')),
    clipboard: async () => console.log((await page.evaluate(() => navigator.clipboard.readText())).replace(/^/gm, '  ')),
    // The agent's side, with the canvas still open. Split on spaces: pass JSON as @file.
    cli: (line) => console.log(mustKlose(line.split(/\s+/)).trimEnd().replace(/^/gm, '  ')),
    eval: async (js) => console.log(' ', JSON.stringify(await page.evaluate(js))),
    ss: async (name) => {
      const file = path.join(shots, `${name || 'shot'}.png`);
      await page.screenshot({ path: file });
      console.log(`  ${file}`);
    },
    errors: () => console.log(errors.length ? errors.map((e) => `  ${e}`).join('\n') : '  none'),
  };

  let failed = false;
  try {
    await page.goto(url + route);
    for await (const raw of createInterface({ input: process.stdin })) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const [, name, arg] = line.match(/^(\S+)\s*(.*)$/s);
      console.log(`> ${line}`);
      if (!commands[name]) throw new Error(`unknown command "${name}" (have: ${Object.keys(commands).join(', ')})`);
      await commands[name](arg);
    }
  } catch (error) {
    failed = true;
    console.error(`driver: ${error.message}`);
    await commands.ss('failure').catch(() => {});
    commands.errors();
  }
  await browser.close();
  process.exitCode = failed ? 1 : 0;
}

const [command, ...args] = process.argv.slice(2);
if (command === 'up') up(args.includes('--fresh'), args.find((a) => a.startsWith('--port='))?.slice(7) || '0');
else if (command === 'cli') {
  if (!existsSync(repo)) die('no scratch repo: run "up" first');
  process.exitCode = klose(args, { stdio: 'inherit' }).status ?? 1;
} else if (command === 'drive') await drive(args[0]);
else if (command === 'down') {
  if (existsSync(repo)) console.log(klose(['stop']).stdout.trim());
  if (args.includes('--purge')) purge();
} else die('usage: driver.mjs up [--fresh] [--port=N] | cli <args...> | drive [route] | down [--purge]');
