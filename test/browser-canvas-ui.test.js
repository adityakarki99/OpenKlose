// How the canvas behaves in the hand, in a real browser: nothing hides what
// you are working on, nothing you typed is lost, and it works from the
// keyboard. Needs built web assets and Chromium, else it skips.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createKloseServer } from '../server/http.js';
import * as store from '../server/store.js';

let playwright;
try {
  playwright = await import('playwright');
} catch {
  // Not installed: the tests below skip.
}
const chromium = playwright?.chromium ?? playwright?.default?.chromium;
const publicDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'web', 'dist');
const executable = chromium?.executablePath?.();
const canRun = !!executable && existsSync(executable) && existsSync(path.join(publicDir, 'index.html'));
const skip = canRun ? false : 'Chromium or built web assets unavailable';

const CODE = `export default function Card() {
  return <div className="p-6"><h1 className="text-xl">Card</h1><button className="mt-4 rounded px-3 py-1">Go</button></div>;
}`;

let browser, server, origin, cwd;
before(async () => {
  if (!canRun) return;
  cwd = await mkdtemp(path.join(os.tmpdir(), 'klose-canvas-ui-'));
  server = createKloseServer({ cwd, publicDir });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ executablePath: executable, headless: true });
});
after(async () => {
  await browser?.close();
  if (server) await new Promise((resolve) => server.close(resolve));
  if (cwd) await rm(cwd, { recursive: true, force: true });
});

/** Three sketches in a row, wider together than the window. */
async function open({ viewport = { width: 1440, height: 900 }, comments = [], colorScheme = 'light', size = { width: 420, height: 300 } } = {}) {
  const project = await store.createProject(cwd, 'UI');
  const nodes = [];
  for (const [i, name] of ['Left', 'Middle', 'Right'].entries()) {
    nodes.push(await store.addNode(cwd, project.id, { name, code: CODE, x: 100 + i * (size.width + 80), y: 100, ...size, comments: i === 0 ? comments : [] }));
  }
  const page = await browser.newPage({ viewport, colorScheme });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${origin}/canvas/${project.id}`);
  const frame = (i) => page.locator(`[data-node-id="${nodes[i].id}"]`);
  const preview = (i) => page.frameLocator(`[data-node-id="${nodes[i].id}"] iframe`);
  await preview(2).getByRole('button', { name: 'Go' }).waitFor();
  const pick = (i) => frame(i).click({ position: { x: 90, y: 10 } });
  /**
   * Picks the button in a preview with the mouse. Playwright leaves the
   * canvas's zoom out when it places something inside a sandboxed frame, so
   * the point is worked out from the frame's size on screen.
   */
  const point = async (i, picked, target = (p) => p.getByRole('button', { name: 'Go' })) => {
    const inFrame = frame(i).locator('iframe');
    await page.waitForFunction((el) => getComputedStyle(el).pointerEvents === 'auto', await inFrame.elementHandle());
    await preview(i).locator('body.sb-inspecting').waitFor({ state: 'attached' });
    const box = await inFrame.boundingBox();
    const at = await target(preview(i)).evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { x: (r.left + r.width / 2) / innerWidth, y: (r.top + r.height / 2) / innerHeight };
    });
    await page.mouse.click(box.x + box.width * at.x, box.y + box.height * at.y);
    await picked.waitFor({ timeout: 5000 });
  };
  const stored = () => store.getProject(cwd, project.id);
  const done = async () => {
    assert.deepEqual(errors, []);
    await page.close();
  };
  return { page, nodes, frame, preview, pick, point, stored, done };
}

async function eventually(fn, what, timeout = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.fail(`timed out waiting for ${what}`);
}

const overlap = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** Opens the ⋯ menu and picks an item. */
async function fromMenu(page, name) {
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitem', { name }).click();
}

for (const viewport of [{ width: 1440, height: 900 }, { width: 1024, height: 768 }]) {
  test(`a file opens with every sketch in view, clear of the bars, and a comment opens beside its sketch (${viewport.width}px)`, { skip }, async () => {
    const { page, frame, pick, done } = await open({ viewport });
    const bar = await page.getByRole('toolbar', { name: 'Canvas tools' }).boundingBox();
    const header = await page.locator('header').first().boundingBox();
    const zoom = await page.getByRole('group', { name: 'Zoom' }).boundingBox();
    assert.ok(!overlap(bar, zoom), 'the bar runs into the zoom control');
    for (const i of [0, 1, 2]) {
      const box = await frame(i).boundingBox();
      for (const [what, other] of Object.entries({ bar, header, zoom })) assert.ok(!overlap(box, other), `sketch ${i} is under the ${what}`);
      assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= viewport.width && box.y + box.height <= viewport.height);
    }
    // Styling the sketch furthest right: the panel stays in the window, clear of that sketch, and can be closed.
    await pick(2);
    await page.keyboard.press('s');
    const panel = await page.getByRole('dialog', { name: 'Style' }).boundingBox();
    assert.ok(!overlap(await frame(2).boundingBox(), panel), 'the Style panel covers the sketch it is about');
    assert.ok(!overlap(panel, bar) && panel.x >= 0 && panel.x + panel.width <= viewport.width, 'the Style panel is out of view');
    await page.getByRole('button', { name: 'Close style' }).click({ timeout: 2000 });
    assert.equal(await page.getByRole('button', { name: 'Style', exact: true }).evaluate((el) => el === document.activeElement), true, 'focus returns');
    await done();
  });
}

const FAR_OUT = { width: 1400, height: 1000 };
const zoomOf = async (page) => Number.parseInt(await page.getByRole('button', { name: /^Zoom \d+%/ }).innerText(), 10);

test('a wide board opens in the middle, with names that can be read and no panel over the next sketch', { skip }, async () => {
  const { page, frame, pick, done } = await open({ size: FAR_OUT });
  assert.ok((await zoomOf(page)) < 50);
  const [left, right] = [await frame(0).boundingBox(), await frame(2).boundingBox()];
  const [before, after] = [left.x, 1440 - right.x - right.width];
  // The size controls' room on the left is all the two sides may differ by.
  assert.ok(Math.abs(before - after) <= 106, `${before}px on the left, ${after}px on the right`);
  const name = await frame(1).getByText('Middle', { exact: true }).evaluate((el) => (Number.parseFloat(getComputedStyle(el).fontSize) * el.getBoundingClientRect().width) / el.offsetWidth);
  assert.ok(name >= 12.5, `the name is ${name}px on screen`);
  await pick(1);
  await page.getByRole('toolbar', { name: 'Middle actions' }).waitFor();
  const panel = page.getByRole('group', { name: 'Frame size' });
  if (await panel.count()) assert.ok((await panel.boundingBox()).height <= (await frame(1).boundingBox()).height + 2, 'the size panel is taller than its sketch');
  await done();
});

test('a new sketch lands clear of the others, close enough to write in', { skip }, async () => {
  const { page, frame, stored, done } = await open({ size: FAR_OUT });
  await page.keyboard.press('n');
  const field = page.getByRole('textbox', { name: 'What should this sketch be?' });
  await field.waitFor();
  await eventually(() => field.evaluate((el) => el === document.activeElement), 'the field to have the keyboard');
  await page.keyboard.type('A pricing table');
  assert.ok((await zoomOf(page)) >= 50);
  const added = await page.locator('[data-node-id]').last().boundingBox();
  for (const i of [0, 1, 2]) assert.ok(!overlap(added, await frame(i).boundingBox()), `it lies on sketch ${i}`);
  await page.keyboard.press('Tab');
  await eventually(async () => (await stored()).nodes.at(-1).description === 'A pricing table', 'the description on disk');
  await done();
});

test('going to a sketch from far out brings it close: from the list of sketches, and by its name bar', { skip }, async () => {
  const { page, frame, done } = await open({ size: FAR_OUT });
  const far = await zoomOf(page);
  await page.getByRole('button', { name: /jump to one/ }).click();
  await page.getByRole('menuitem', { name: 'Right' }).click();
  await eventually(async () => (await zoomOf(page)) > far, 'a closer view');
  await page.keyboard.press('Shift+Digit1');
  await eventually(async () => (await zoomOf(page)) === far, 'all of them again');
  await frame(0).dblclick({ position: { x: 60, y: 8 } });
  await eventually(async () => (await zoomOf(page)) > far, 'a closer view of the first');
  await done();
});

test('the minimap steps back while a comment is open, and comes back after', { skip }, async () => {
  const { page, frame, done } = await open({ size: FAR_OUT, comments: [{ id: 'c1', text: 'Tighter', by: 'agent', createdAt: 1 }] });
  const map = page.getByRole('img', { name: /^Map of/ });
  await frame(0).dblclick({ position: { x: 60, y: 8 } });
  await map.waitFor({ timeout: 5000 });
  await page.getByRole('button', { name: /^Show comments/ }).click({ timeout: 5000 });
  await page.getByRole('button', { name: /^Show comment 1 on/ }).click({ timeout: 5000 });
  await page.getByRole('button', { name: 'Mark comment 1 resolved' }).first().waitFor({ timeout: 5000 });
  await eventually(async () => (await map.count()) === 0, 'the minimap to step back');
  await page.keyboard.press('Escape');
  await map.waitFor({ timeout: 5000 });
  await done();
});

test('a board can be dragged past where the canvas starts', { skip }, async () => {
  const { page, frame, stored, done } = await open();
  const box = await frame(0).boundingBox();
  await page.mouse.move(box.x + 90, box.y + 8);
  await page.mouse.down();
  await page.mouse.move(box.x - 90, box.y + 8, { steps: 6 });
  await page.mouse.up();
  await eventually(async () => (await stored()).nodes[0].x < 0, 'a place left of the start on disk');
  await done();
});

for (const width of [360, 390, 430]) {
  test(`on a ${width}px phone the bar and a sketch's menu stay inside the window`, { skip }, async () => {
    const { page, pick, done } = await open({ viewport: { width, height: 844 }, comments: [{ id: 'c1', text: 'Hi', createdAt: 1 }, { id: 'c2', text: 'And?', by: 'agent', createdAt: 2 }] });
    const bar = await page.getByRole('toolbar', { name: 'Canvas tools' }).boundingBox();
    const copy = await page.getByRole('button', { name: 'Copy 1 new for agent', exact: true }).boundingBox();
    assert.ok(copy.x + copy.width <= bar.x + bar.width - 4, 'the copy button runs out of its bar');
    await pick(0);
    await page.getByRole('button', { name: 'More actions' }).click();
    const menu = await page.getByRole('menu', { name: 'More actions' }).boundingBox();
    assert.ok(menu.x >= 0 && menu.x + menu.width <= width, `the menu is at ${menu.x}`);
    await done();
  });
}

test('at phone width everything in the bars can be reached', { skip }, async () => {
  const { page, done } = await open({ viewport: { width: 390, height: 844 } });
  for (const name of ['Back to all Klose files', 'New sketch', 'Comment', 'More']) {
    // Fails when something else would take the click.
    await page.getByRole('button', { name, exact: true }).click({ trial: true, timeout: 2000 });
  }
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.getByRole('button', { name: /^Show comments/ }).click();
  await page.getByRole('button', { name: 'Close comments' }).click({ timeout: 2000 });
  await done();
});

test('one comment after another: point, type, Enter, with the tool still on', { skip }, async () => {
  const { page, frame, point, stored, done } = await open();
  await page.getByRole('button', { name: 'Comment', exact: true }).click();
  await page.getByText('Click what should change, in any sketch').waitFor();
  const box = page.locator('#feedback-composer');
  for (const [i, text] of [[0, 'Make it wider'], [1, 'Make it green']]) {
    // The first click in a sketch selects it; the next one points into it.
    await frame(i).click({ position: { x: 90, y: 10 } });
    await point(i, page.getByRole('button', { name: 'Detach the element' }));
    assert.ok(!overlap(await page.getByRole('img', { name: 'Element for the next comment' }).boundingBox(), await page.getByRole('dialog', { name: 'New comment' }).boundingBox()), 'the box covers what it is about');
    await eventually(() => box.evaluate((el) => el === document.activeElement), 'the comment box to have the keyboard');
    await page.keyboard.type(text);
    await page.keyboard.press('Enter');
    await box.waitFor({ state: 'detached' });
  }
  assert.equal(await page.getByRole('button', { name: 'Comment', exact: true }).getAttribute('aria-pressed'), 'true');
  await page.getByRole('button', { name: /^Copy 2 new for agent$/ }).waitFor();
  await eventually(async () => (await stored()).nodes.filter((n) => n.comments?.[0]?.element?.tagName === 'button').length === 2, 'both comments on disk');
  await done();
});

test('a sketch can be styled with the comment list open', { skip }, async () => {
  const { page, pick, point, done } = await open();
  await page.getByRole('button', { name: /^Show comments/ }).click();
  await pick(1);
  await page.getByRole('button', { name: 'Style', exact: true }).click();
  const row = page.getByRole('dialog', { name: 'Style' }).getByRole('group', { name: 'Background', exact: true }).getByRole('button', { name: 'None', exact: true });
  await point(1, row);
  await row.click({ timeout: 2000 });
  await done();
});

test('a half-written comment survives looking at another sketch, and Escape', { skip }, async () => {
  const { page, frame, pick, point, done } = await open();
  await pick(0);
  await page.getByRole('button', { name: 'Comment', exact: true }).click();
  await point(0, page.getByRole('button', { name: 'Detach the element' }));
  const box = page.locator('#feedback-composer');
  await eventually(() => box.evaluate((el) => el === document.activeElement), 'the comment box to have the keyboard');
  await page.keyboard.type('Make it wider');
  // What it is about stays in view while typing, and can be let go of.
  await page.getByRole('button', { name: 'Detach the element' }).waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await page.getByRole('button', { name: 'Detach the element' }).count(), 0);
  await page.keyboard.press('Escape');
  assert.equal(await box.count(), 0);
  assert.match(await frame(0).getAttribute('aria-label'), /selected/, 'the sketch is still selected');
  await pick(1);
  assert.equal(await box.inputValue(), '');
  await pick(0);
  assert.equal(await box.inputValue(), 'Make it wider');
  await done();
});

test('a comment names other elements, in this sketch and another, and they are real references', { skip }, async () => {
  const { page, nodes, pick, point, stored, done } = await open();
  await pick(0);
  await page.getByRole('button', { name: 'Comment', exact: true }).click();
  await point(0, page.getByRole('button', { name: 'Detach the element' }));
  const box = page.locator('#feedback-composer');
  const ready = () => eventually(() => box.evaluate((el) => el === document.activeElement), 'the comment box to have the keyboard');
  const heading = (p) => p.getByRole('heading', { name: 'Card' });
  await ready();
  await page.keyboard.type('Move this into @');
  await page.getByText('Click the element you mean').waitFor();
  await point(0, page.getByRole('img', { name: '@h1 in the comment' }), heading);
  await ready();
  // The comment is still about the button, and the words go on where they were.
  assert.match(await page.getByRole('dialog', { name: 'New comment' }).innerText(), /Button “Go”/);
  assert.equal(await box.inputValue(), 'Move this into @h1 ');
  // The box around the heading is what was meant: it can't be clicked itself.
  const path = page.getByRole('navigation', { name: 'What @h1 is' });
  await path.getByRole('button', { name: 'div' }).hover();
  await page.getByTestId('considered').waitFor({ state: 'attached' });
  await path.getByRole('button', { name: 'div' }).click();
  await page.getByTestId('considered').waitFor({ state: 'detached' });
  await page.getByRole('img', { name: '@div in the comment' }).waitFor();
  assert.equal(await box.inputValue(), 'Move this into @div ');
  // It is marked in the field, right behind its word, and the line is still about it.
  assert.equal(await page.getByTestId('name-mark').innerText(), '@div');
  await page.getByRole('navigation', { name: 'What @div is' }).waitFor();
  await box.press('End');
  await page.keyboard.type('like ');
  // Off the name, the line is about the comment's own element again.
  await page.getByRole('navigation', { name: 'Element', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Point at another element' }).click();
  await point(1, page.locator(`[data-node-id="${nodes[1].id}"]`).getByRole('img', { name: '@h1 in the comment' }), heading);
  await ready();
  await page.getByText('in Middle').waitFor();
  const named = page.getByRole('img', { name: /^@\w+ in the comment$/ });
  await eventually(async () => {
    const slip = await page.getByRole('dialog', { name: 'New comment' }).boundingBox();
    return (await Promise.all((await named.all()).map((el) => el.boundingBox()))).every((r) => !overlap(r, slip));
  }, 'the box to keep clear of what the comment names');
  assert.match(await page.locator(`[data-node-id="${nodes[0].id}"]`).getAttribute('aria-label'), /selected/, 'the comment stays where it is');
  await page.keyboard.press('Enter');
  await box.waitFor({ state: 'detached' });
  const saved = async () => (await stored()).nodes[0].comments?.[0];
  await eventually(saved, 'the comment on disk');
  const comment = await saved();
  assert.equal(comment.text, 'Move this into @div like @h1');
  assert.equal(comment.element.tagName, 'button');
  assert.deepEqual(comment.refs.map((r) => [r.name, r.element.tagName, r.element.classes, r.nodeId]), [['div', 'div', 'p-6', undefined], ['h1', 'h1', 'text-xl', nodes[1].id]]);
  assert.ok(comment.refs.every((r) => r.element.locator && !('around' in r)));
  // Reading it points at them again; the answer can name one too.
  await page.getByRole('button', { name: /^Comment 1: Move/ }).click();
  await page.getByRole('img', { name: '@div in the comment', includeHidden: true }).waitFor();
  // A name leads to its element, wherever the canvas is.
  const other = page.locator(`[data-node-id="${nodes[1].id}"]`).getByRole('img', { name: '@h1 in the comment' });
  const x = async () => (await other.boundingBox()).x;
  const centred = await x();
  await other.evaluate((el) => el.closest('.overflow-auto').scrollBy(120, 0));
  await eventually(async () => (await x()) < centred - 100, 'the canvas to be elsewhere');
  await page.getByRole('button', { name: 'Show @h1 on the canvas' }).click();
  await eventually(async () => Math.abs((await x()) - centred) < 2, 'the canvas to go to it');
  const reply = page.getByRole('textbox', { name: 'Reply to comment 1' });
  await reply.focus();
  await page.keyboard.type('Or @');
  await point(0, page.getByRole('navigation', { name: 'What @button is' }));
  await eventually(() => reply.evaluate((el) => el === document.activeElement), 'the reply to have the keyboard');
  await page.keyboard.press('Enter');
  await eventually(async () => (await saved()).replies?.[0]?.refs?.[0]?.name === 'button', 'the reply on disk');
  await done();
});

test('Escape stops pointing before it lets go of anything, and the element of a comment can be stepped out of', { skip }, async () => {
  const { page, pick, point, stored, done } = await open();
  await pick(0);
  await page.getByRole('button', { name: 'Comment', exact: true }).click();
  const detach = page.getByRole('button', { name: 'Detach the element' });
  await point(0, detach);
  const box = page.locator('#feedback-composer');
  await eventually(() => box.evaluate((el) => el === document.activeElement), 'the comment box to have the keyboard');
  await page.keyboard.type('Less room @');
  const pointing = page.getByRole('button', { name: 'Point at another element' });
  assert.equal(await pointing.getAttribute('aria-pressed'), 'true');
  await page.keyboard.press('Escape');
  assert.equal(await pointing.getAttribute('aria-pressed'), 'false');
  assert.equal(await detach.count(), 1);
  await page.keyboard.press('Backspace');
  await page.getByRole('navigation', { name: 'Element', exact: true }).getByRole('button', { name: 'Box' }).click();
  await eventually(() => box.evaluate((el) => el === document.activeElement), 'the comment box to have the keyboard');
  await page.keyboard.press('Enter');
  await eventually(async () => (await stored()).nodes[0].comments?.[0]?.element?.classes === 'p-6', 'the comment on the box around the button');
  assert.equal((await stored()).nodes[0].comments[0].refs, undefined);
  await done();
});

test('a click leaves nothing to undo; Comment is a switch; Escape steps back one thing at a time', { skip }, async () => {
  const { page, frame, pick, done } = await open();
  await pick(0);
  await pick(1);
  assert.equal(await page.getByRole('button', { name: /^Undo/ }).isDisabled(), true);
  const comment = page.getByRole('button', { name: 'Comment', exact: true });
  await comment.click();
  assert.equal(await comment.getAttribute('aria-pressed'), 'true');
  await comment.click();
  assert.equal(await comment.getAttribute('aria-pressed'), 'false');
  await page.keyboard.press('c');
  const box = page.locator('#feedback-composer');
  await eventually(() => box.evaluate((el) => el === document.activeElement), 'the comment box to have the keyboard');
  await page.keyboard.press('Escape');
  await box.waitFor({ state: 'detached' });
  assert.equal(await comment.getAttribute('aria-pressed'), 'true');
  await page.keyboard.press('Escape');
  assert.equal(await comment.getAttribute('aria-pressed'), 'false');
  assert.match(await frame(1).getAttribute('aria-label'), /selected/);
  await page.keyboard.press('Escape');
  assert.doesNotMatch(await frame(1).getAttribute('aria-label'), /selected/);
  await done();
});

test('a sketch and its menu work from the keyboard', { skip }, async () => {
  const { page, frame, done } = await open();
  await frame(1).focus();
  await page.keyboard.press('Enter');
  await page.getByRole('toolbar', { name: 'Middle actions' }).waitFor();
  const more = page.getByRole('button', { name: 'More actions' });
  await more.focus();
  await page.keyboard.press('Enter');
  const focused = () => page.evaluate(() => document.activeElement?.textContent?.trim());
  assert.match(await focused(), /^Name and notes/);
  await page.keyboard.press('End');
  assert.match(await focused(), /^Delete/);
  await page.keyboard.press('ArrowDown');
  assert.match(await focused(), /^Name and notes/, 'it wraps around');
  await page.keyboard.press('Escape');
  assert.equal(await more.evaluate((el) => el === document.activeElement), true);
  assert.match(await frame(1).getAttribute('aria-label'), /selected/);
  // The shortcuts dialog keeps the keyboard until it closes.
  await page.keyboard.press('?');
  const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await dialog.waitFor();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  assert.equal(await dialog.evaluate((el) => el.contains(document.activeElement)), true);
  await page.keyboard.press('Escape');
  await done();
});

test('a deleted comment comes back from the toast', { skip }, async () => {
  const { page, pick, stored, done } = await open({ comments: [{ id: 'c1', text: 'First', createdAt: 1 }, { id: 'c2', text: 'Second', createdAt: 2 }] });
  await pick(0);
  await page.getByRole('button', { name: /^Comment 1 on the whole sketch: First/ }).click();
  await page.getByRole('button', { name: 'Delete comment 1' }).click();
  await page.getByText('Deleted the comment.').waitFor();
  await page.getByRole('status').getByRole('button', { name: 'Undo' }).click();
  await page.getByRole('button', { name: /^Comment 2 on the whole sketch: Second/ }).waitFor();
  await page.getByRole('button', { name: 'All changes saved' }).waitFor();
  assert.deepEqual((await stored()).nodes[0].comments.map((c) => c.id), ['c1', 'c2']);
  await done();
});

test('a comment on the whole sketch is joined to it, and the tools step back while it is read', { skip }, async () => {
  const { page, pick, done } = await open({ comments: [{ id: 'c1', text: 'First', createdAt: 1 }, { id: 'c2', text: 'Second', createdAt: 2 }] });
  await pick(0);
  await page.getByRole('group', { name: 'Frame size' }).waitFor();
  const pin = page.getByRole('button', { name: /^Comment 2 on the whole sketch/ });
  await pin.click();
  const slip = page.getByRole('dialog', { name: 'Comment 2' });
  const line = page.getByTestId('slip-line').locator('polyline');
  await line.waitFor({ state: 'attached' });
  const [pinBox, slipBox, lineBox] = [await pin.boundingBox(), await slip.boundingBox(), await line.boundingBox()];
  const near = (a, b) => Math.abs(a - b) <= 3;
  assert.ok(near(lineBox.x, pinBox.x + pinBox.width) && near(lineBox.x + lineBox.width, slipBox.x), 'from the pin to the box');
  assert.ok(near(lineBox.y, pinBox.y + pinBox.height / 2), 'level with the pin');
  assert.equal(await page.getByRole('group', { name: 'Frame size' }).count(), 0);
  assert.equal(await page.getByRole('toolbar', { name: / actions$/ }).count(), 0);
  await page.keyboard.press('Escape');
  await slip.waitFor({ state: 'detached' });
  await page.getByRole('group', { name: 'Frame size' }).waitFor();
  await done();
});

test('project context is saved as it is typed, and Escape closes it', { skip }, async () => {
  const { page, stored, done } = await open();
  await fromMenu(page, 'Notes for your agent');
  await page.keyboard.type('For accountants');
  await page.keyboard.press('Escape');
  assert.equal(await page.getByRole('dialog', { name: 'Notes for your agent' }).count(), 0);
  await eventually(async () => (await stored()).projectContext?.projectDescription === 'For accountants', 'the context on disk');
  await done();
});

test('an undrawn sketch is described where it will appear', { skip }, async () => {
  const { page, stored, done } = await open();
  await page.keyboard.press('n');
  await page.getByRole('textbox', { name: 'What should this sketch be?' }).fill('An invoice table');
  await page.keyboard.press('Tab');
  await eventually(async () => (await stored()).nodes.at(-1).description === 'An invoice table', 'the description on disk');
  await done();
});

test('a failed save says so, stays up, and clears once it works', { skip }, async () => {
  const { page, pick, stored, done } = await open();
  await page.route('**/api/projects/*', (route) => (route.request().method() === 'PATCH' ? route.fulfill({ status: 500, json: { error: 'disk full' } }) : route.continue()));
  await pick(0);
  await page.keyboard.press('ArrowRight');
  const toast = page.getByText("Couldn't save. Your changes are still in this tab.");
  await toast.waitFor();
  await page.unroute('**/api/projects/*');
  await page.getByRole('status').getByRole('button', { name: 'Try again' }).click();
  await eventually(async () => (await stored()).nodes[0].x === 120, 'the retried save');
  await toast.waitFor({ state: 'detached' });
  await done();
});

test('the theme follows the system until one is picked, and switching repaints the previews', { skip }, async () => {
  const { page, preview, done } = await open({ colorScheme: 'dark' });
  const surface = () => preview(0).locator('body').evaluate(() => [document.documentElement, document.body].map((el) => getComputedStyle(el).backgroundColor).find((c) => c !== 'rgba(0, 0, 0, 0)'));
  const dark = await surface();
  assert.notEqual(dark, 'rgb(255, 255, 255)');
  await fromMenu(page, 'Switch to light mode');
  await eventually(async () => (await surface()) === 'rgb(255, 255, 255)', 'white previews');
  await fromMenu(page, 'Switch to dark mode');
  await eventually(async () => (await surface()) === dark, 'dark previews again');
  await done();
});

test('a file that will not open says why and offers another try', { skip }, async () => {
  const page = await browser.newPage();
  await page.goto(`${origin}/canvas/11111111-1111-4111-8111-111111111111`);
  await page.getByRole('heading', { name: "This file didn't open" }).waitFor();
  assert.notEqual((await page.getByRole('alert').innerText()).trim(), '');
  await page.getByRole('button', { name: 'Try again' }).waitFor();
  await page.getByRole('button', { name: 'All files' }).click();
  await page.waitForURL('**/projects');
  await page.close();
});

test('exporting to the repo is named apart from saving, and says when it is done', { skip }, async () => {
  const { page, stored, done } = await open();
  await page.getByRole('button', { name: 'All changes saved' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Use MCP' }).count(), 0, 'no button for what is not built');
  await page.getByRole('button', { name: /^Export to repo/ }).click();
  await page.getByText(/^Exported · \d+ files$/).waitFor();
  const { dir } = (await stored()).savedToRepo;
  assert.ok(existsSync(path.join(cwd, dir, 'README.md')));
  await done();
});

test('the first step is said until a first comment is made, and a copy says what to do with it', { skip }, async () => {
  const { page, pick, point, done } = await open();
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
  const first = page.getByText('Press Comment, then click what should change');
  await first.waitFor();
  await pick(0);
  await page.keyboard.press('c');
  await point(0, page.getByRole('button', { name: 'Detach the element' }));
  await page.getByRole('textbox', { name: /about Button “Go”$/ }).fill('Bigger');
  await page.keyboard.press('Enter');
  const copy = page.getByRole('button', { name: 'Copy 1 new for agent', exact: true });
  const fill = () => page.getByRole('button', { name: /for agent$/ }).evaluate((el) => getComputedStyle(el).backgroundColor);
  await copy.waitFor();
  const yellow = await fill();
  await copy.click();
  await page.getByText('Now paste it into the chat with your agent').waitFor();
  // The agent still gets the element exactly as it is in the code.
  assert.match(await page.evaluate(() => navigator.clipboard.readText()), /targets element: <button>, text "Go"/);
  // It has everything now, so this is no longer the next step.
  await page.getByRole('button', { name: 'Copy 1 again for agent', exact: true }).waitFor();
  await page.mouse.move(5, 400);
  await eventually(async () => (await fill()) !== yellow, 'the copy button to calm down');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  assert.equal(await first.count(), 0);
  await done();
});

test('a new sketch is described and handed over from its own card, even with the comment tool on', { skip }, async () => {
  const { page, stored, done } = await open();
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
  await page.getByRole('button', { name: 'Comment', exact: true }).click();
  await page.getByRole('button', { name: 'New sketch', exact: true }).click();
  const box = page.getByRole('textbox', { name: 'What should this sketch be?' });
  await box.waitFor();
  assert.equal(await page.getByRole('dialog', { name: 'New comment' }).count(), 0, 'one box to type in');
  const hand = page.getByRole('button', { name: 'Copy for agent to draw' });
  assert.equal(await hand.isDisabled(), true);
  await box.fill('A pricing card');
  await hand.click();
  await page.getByText('Paste it into the chat with your agent').waitFor();
  assert.match(await page.evaluate(() => navigator.clipboard.readText()), /^Draw the "New sketch" sketch[^]*A pricing card/);
  await eventually(async () => (await stored()).nodes.some((n) => n.description === 'A pricing card'), 'the description to be saved');
  await done();
});

test('sizes go by name, and a sketch can be copied as a picture from the menu', { skip }, async () => {
  const { page, pick, stored, done } = await open();
  await pick(1);
  const sizes = page.getByRole('group', { name: 'Frame size' });
  for (const name of ['Phone', 'Tablet', 'Desktop', 'Card', 'Fit']) await sizes.getByText(name, { exact: true }).waitFor();
  await sizes.getByRole('button', { name: /^Card/ }).click();
  await eventually(async () => (await stored()).nodes[1].width === 400, 'the card size');
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Copy as a picture' }).waitFor();
  await done();
});

test('a theme can be given back to the computer, and follows it from then on', { skip }, async () => {
  const page = await browser.newPage({ colorScheme: 'dark' });
  await page.goto(`${origin}/settings`);
  const theme = () => page.evaluate(() => document.documentElement.dataset.theme);
  const pick = (name) => page.getByRole('button', { name, exact: true }).click();
  await page.getByRole('button', { name: 'Match this computer', pressed: true }).waitFor();
  assert.equal(await theme(), 'dark');
  await pick('Light');
  await page.reload();
  assert.equal(await theme(), 'light');
  await pick('Match this computer');
  assert.equal(await theme(), 'dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await eventually(async () => (await theme()) === 'light', 'the theme to follow the computer');
  await page.reload();
  assert.equal(await theme(), 'light');
  await page.close();
});

test('a file renamed to nothing keeps its name', { skip }, async () => {
  const project = await store.createProject(cwd, 'Keep me');
  const page = await browser.newPage();
  await page.goto(`${origin}/projects`);
  await page.getByRole('button', { name: 'More for Keep me' }).click();
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  const field = page.getByRole('textbox', { name: 'New name for Keep me' });
  await field.fill('   ');
  await field.press('Enter');
  await page.getByRole('button', { name: 'Keep me', exact: true }).waitFor();
  assert.equal((await store.getProject(cwd, project.id)).name, 'Keep me');
  await page.close();
});
