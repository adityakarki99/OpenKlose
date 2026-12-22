// Records the demo: one continuous Chromium session (title card → hosted
// canvas → title card), paced to the narration's sentences. Writes
// .work/out/raw.webm and .work/out/marks.json (when each scene started) for
// assemble.py. Needs the hosted canvas built (npm run build:static) and the
// narration synthesized (run.sh does both).
import { chromium } from 'playwright';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { CURSOR_SHIM, Pointer, WORK, agentWrites, folderShim, seedFiles, serve } from './harness.mjs';
import { PROJECT_ID, RUN_SHEET, agentNode, project } from './sketches.mjs';

const OUT = path.join(WORK, 'out');
mkdirSync(OUT, { recursive: true });
const timing = JSON.parse(readFileSync(path.join(WORK, 'audio', 'timing.json'), 'utf8'));

const { server, origin } = await serve();
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({
  viewport: { width: 1920, height: 1080 },
  deviceScaleFactor: 1,
  recordVideo: { dir: OUT, size: { width: 1920, height: 1080 } },
  colorScheme: 'light',
  permissions: ['clipboard-read', 'clipboard-write'],
});
await context.addInitScript(folderShim(seedFiles(project())));
const t0 = Date.now();
await context.addInitScript(`window.__T0 = ${t0};`);
await context.addInitScript(CURSOR_SHIM);
const page = await context.newPage();
const marks = [];
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const p = new Pointer(page);
const wait = (ms) => page.waitForTimeout(ms);

// SNAPS=<dir> also saves a still at the end of each scene, to check the framing.
const snap = async (name) => { if (process.env.SNAPS) await page.screenshot({ path: path.join(process.env.SNAPS, `${name}.png`) }); };

/**
 * Starts a scene: records when, and paces actions against its narration, with `until(sec)`
 * from the scene's start or `sentence(n, sec)` from its nth sentence (the first is 0).
 */
function scene(key, pad = 600) {
  const { length, sentences } = timing[key];
  const start = Date.now();
  marks.push({ key, at: (start - t0) / 1000, duration: length });
  console.log(`scene ${key} at ${((start - t0) / 1000).toFixed(2)}s`);
  const until = async (sec) => { const left = start + sec * 1000 - Date.now(); if (left > 0) await wait(left); };
  const sentence = (n, sec = 0) => until(sentences[n] + sec);
  const log = (what) => console.log(`  ${key} +${((Date.now() - start) / 1000).toFixed(2)}s ${what}`);
  return { until, sentence, log, end: async () => { await until(length + pad / 1000); await snap(key); } };
}

// ---------------------------------------------------------------- intro
await page.goto(`${origin}/pages/intro.html`);
{ const s = scene('intro', 900); await s.end(); }

// ---------------------------------------------------------------- front door
await page.goto(`${origin}/#/`);
{
  const s = scene('door', 400);
  p.x = 1340; p.y = 820; await p.show();
  await s.until(1.6);
  await p.clickEl(page.getByTestId('choose-folder'), 900);
  await page.waitForURL(/#\/projects$/);
  await p.moveTo(1240, 640, 700);
  await s.end();
}

// ---------------------------------------------------------------- files
{
  const s = scene('files', 300);
  const row = page.getByText('OnCue · Plan & Run', { exact: true }).first();
  await s.until(1.2);
  await p.moveToEl(row, 700, 160);
  await s.until(4.2);
  await p.clickEl(row, 300);
  await page.waitForURL(/#\/canvas\//);
  await p.moveTo(1240, 800, 600);
  await s.end();
}

// Sketches by id, and what is inside their live previews.
const sketch = (id) => page.locator(`[data-node-id="${id}"]`);
const inside = (id) => sketch(id).frameLocator('iframe');
const lateButton = inside('run-sheet').getByRole('button', { name: 'Running late' });

// ---------------------------------------------------------------- canvas
{
  const s = scene('canvas', 300);
  await lateButton.waitFor();
  await s.until(2.0);
  await p.moveTo(1240, 640, 900);
  await s.sentence(2); // "The steel blue primary"
  await p.moveToEl(inside('venue-card').getByRole('button', { name: 'Open shortlist' }), 700);
  await s.sentence(3); // "Cue's gold"
  await p.moveToEl(inside('cue-suggests').getByRole('button', { name: 'Add' }).first(), 700);
  await s.sentence(4); // "the live green"
  await p.moveToEl(inside('run-sheet').getByText('RUNNING', { exact: true }), 700);
  await s.end();
}

// ---------------------------------------------------------------- the agent adds a sketch
{
  const s = scene('agent', 500);
  await p.moveTo(1240, 700, 800);
  await s.sentence(1, -1.2);
  await agentWrites(page, PROJECT_ID, `project.nodes.push(${JSON.stringify(agentNode())});`);
  await page.getByText('Event brief · Cue’s reading', { exact: true }).first().waitFor({ timeout: 10000 });
  await s.sentence(1, 1.2);
  await p.moveToEl(inside('brief-marks').getByText('14 Nov'), 900);
  await s.end();
}

// ---------------------------------------------------------------- a comment beside the element it is about
{
  const s = scene('comment', 400);
  await s.sentence(1, -0.4); // "Hit Comment"
  await p.clickEl(page.locator('[data-tool="comment"]'), 800);
  await s.sentence(1, 1.3);
  await p.clickEl(lateButton, 900);
  await page.getByRole('textbox', { name: /^Comment on Run sheet · Now & next/ }).waitFor();
  await s.sentence(3, -0.2); // "Type the note"
  await page.keyboard.type('Put the delay on this button: “10 min late”, in the warning tone.', { delay: 28 });
  await s.sentence(3, 1.9);
  await p.clickEl(page.getByRole('button', { name: 'Add comment', exact: true }), 500);
  await s.sentence(3, 2.7);
  await p.clickEl(page.getByRole('button', { name: /for agent/ }).last(), 800);
  await s.sentence(4, 2.5);
  await page.keyboard.press('Escape'); // done pointing
  await p.moveTo(1240, 760, 600);
  await s.end();
}

// ---------------------------------------------------------------- the agent resolves it and builds a sketch
{
  const s = scene('resolve', 1800);
  await s.until(0.6);
  const v2 = RUN_SHEET
    .replace("<Clock size={14} /> Running late", "<Clock size={14} /> 10 min late")
    .replace("border: `1px solid ${t('border')}`, background: t('card'), color: t('subtle'), display: 'inline-flex'", "border: `1px solid ${t('warning', 0.35)}`, background: t('warning-soft'), color: t('warning'), display: 'inline-flex'");
  await agentWrites(page, PROJECT_ID, `
    const n = project.nodes.find((x) => x.id === 'run-sheet');
    n.code = ${JSON.stringify(v2)};
    n.updatedAt = Date.now();
    for (const c of n.comments || []) { c.resolvedAt = Date.now(); c.resolution = 'Button now reads the live delay in the warning tone (RunSheet.tsx).'; }
    const v = project.nodes.find((x) => x.id === 'venue-card');
    v.status = 'built'; v.builtFilePath = 'components/cards/VenueCard.tsx'; v.updatedAt = Date.now();
  `);
  const changed = inside('run-sheet').getByRole('button', { name: '10 min late' });
  await changed.waitFor({ timeout: 10000 });
  await s.until(2.2);
  await p.moveToEl(changed, 700, 0, 34);
  await s.sentence(1, 0.6);
  await p.moveToEl(sketch('venue-card').getByText('VenueCard.tsx'), 800, 0, 12);
  await s.end();
}

// ---------------------------------------------------------------- outro
await p.hide();
await page.goto(`${origin}/pages/outro.html`);
{ const s = scene('outro', 1500); await s.end(); }

const video = page.video();
await context.close();
const file = await video.path();
await browser.close();
server.close();
renameSync(file, path.join(OUT, 'raw.webm'));
writeFileSync(path.join(OUT, 'marks.json'), JSON.stringify({ marks, total: (Date.now() - t0) / 1000 }, null, 2));
if (errors.length) { console.error('page errors:', errors); process.exit(1); }
console.log('recorded', path.join(OUT, 'raw.webm'));
