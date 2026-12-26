import { test } from 'node:test';
import assert from 'node:assert/strict';
import { choicesFor, classFor, editClass, editsFor, locateElement, readTheme, replaceClass, styleRows } from '../lib/styleEdit.js';
import { readStyleTargets } from '../lib/targeting.js';

// What shadcn/ui's globals.css comes to, plus a few tokens of the repo's own.
const theme = readTheme(`:root { --radius: 10px; --primary: oklch(0.2 0 0); --brand: 222 47% 11%; --ink: 37 99 235; }
.dark { --primary: oklch(0.9 0 0); }
@theme inline {
  --color-primary: var(--primary);
  --color-gone: var(--nowhere);
  --radius-card: calc(var(--radius) + 2px);
  --text-title: 2rem;
  --text-title--line-height: 1.1;
  --spacing-gutter: 24px;
}`);

const target = (tagName, fullClasses, extra = {}) => ({ tagName, fullClasses, fullText: '', index: 0, count: 1, ...extra });
const at = (code, t) => {
  const place = locateElement(code, t);
  return 'start' in place ? code.slice(place.start, place.start + 200).split('>')[0] : place.reason;
};

test('classes read as decisions, variants kept apart, and other classes left alone', () => {
  const rows = styleRows('flex items-center text-center border bg-cover bg-indigo-600 hover:bg-primary/90 text-sm text-title font-bold uppercase rounded-t-card px-4 -mt-2 shadow-primary', theme);
  assert.deepEqual(rows.filter((r) => r.class).map((r) => [r.label, r.class, r.isToken]), [
    ['Background', 'bg-indigo-600', false],
    ['Background', 'hover:bg-primary/90', true],
    ['Text size', 'text-sm', false],
    ['Text size', 'text-title', true],
    ['Weight', 'font-bold', false],
    ['Align', 'text-center', false],
    ['Corners, top', 'rounded-t-card', true],
    ['Inside, sides', 'px-4', false],
  ]);
  assert.deepEqual(rows.filter((r) => !r.class).map((r) => r.label), ['Text colour', 'Outline', 'Shadow', 'Space between']);
});

test("choices are the repo's tokens; Tailwind's steps stand in only where it has none", () => {
  const color = choicesFor({ kind: 'color', property: 'bg' }, theme);
  assert.deepEqual(color, [
    { utility: 'bg-[hsl(var(--brand))]', label: 'brand', token: '--brand', swatch: 'hsl(222 47% 11%)' },
    { utility: 'bg-[rgb(var(--ink))]', label: 'ink', token: '--ink', swatch: 'rgb(37 99 235)' },
    { utility: 'bg-primary', label: 'primary', token: '--color-primary', swatch: 'oklch(0.2 0 0)' },
    { utility: 'bg-gone', label: 'gone', token: '--color-gone', swatch: null },
  ]);
  assert.deepEqual(choicesFor({ kind: 'radius', property: 'rounded-t' }, theme).map((c) => c.utility), ['rounded-t-card']);
  assert.deepEqual(choicesFor({ kind: 'text', property: 'text' }, theme).map((c) => c.utility), ['text-title']);
  assert.deepEqual(choicesFor({ kind: 'shadow', property: 'shadow' }, theme).map((c) => c.utility).slice(0, 2), ['shadow-none', 'shadow-sm']);
  assert.deepEqual(choicesFor({ kind: 'spacing', property: 'px' }, theme).map((c) => c.utility).slice(0, 3), ['px-gutter', 'px-0', 'px-1']);
  assert.deepEqual(choicesFor({ kind: 'color', property: 'bg' }, readTheme('')), []);
});

test('every choice reads back as the token it is', () => {
  for (const kind of ['color', 'radius', 'text', 'spacing']) {
    const property = { color: 'bg', radius: 'rounded', text: 'text', spacing: 'p' }[kind];
    for (const choice of choicesFor({ kind, property }, theme)) {
      const row = styleRows(choice.utility, theme).find((r) => r.class);
      assert.equal(row?.kind, kind, choice.utility);
      assert.equal(row.isToken, !!choice.token, choice.utility);
    }
  }
});

test('a choice keeps the variant, the ! and the opacity it replaces', () => {
  const [row] = styleRows('hover:!bg-indigo-600/50', theme);
  assert.equal(classFor(row, { utility: 'bg-primary' }), 'hover:!bg-primary/50');
  assert.equal(replaceClass('p-4 bg-a', 'bg-a', 'bg-b'), 'p-4 bg-b');
  assert.equal(replaceClass('p-4 bg-a', 'bg-a', null), 'p-4');
  assert.equal(replaceClass('p-4', null, 'bg-a'), 'p-4 bg-a');
});

test('what goes with a colour changes with it', () => {
  const pair = readTheme('@theme { --color-primary: #00f; --color-primary-foreground: #fff; --color-accent: #afa; --color-accent-foreground: #020; --color-line: #ccc; }');
  const edits = (classes, to) => {
    const rows = styleRows(classes, pair);
    return editsFor(rows, rows.find((r) => r.property === 'bg' && !r.when), to, pair);
  };
  const button = 'bg-primary hover:bg-primary/90 md:bg-primary text-primary-foreground';
  assert.deepEqual(edits(button, 'bg-accent'), [['bg-primary', 'bg-accent'], ['hover:bg-primary/90', 'hover:bg-accent/90'], ['text-primary-foreground', 'text-accent-foreground']]);
  assert.deepEqual(edits(button, 'bg-line'), [['bg-primary', 'bg-line'], ['hover:bg-primary/90', 'hover:bg-line/90']], 'the repo has no text for it');
  assert.deepEqual(edits('bg-primary hover:bg-line text-line', 'bg-accent'), [['bg-primary', 'bg-accent']], 'chosen on their own');
  assert.deepEqual(edits(button, null), [['bg-primary', null]]);
});

const CARD = `export default function Card({ on }) {
  return (
    <section className="p-4 bg-white">
      <button className="px-2">Save</button>
      <button className="px-2">Cancel</button>
      <p className={\`text-sm \${on ? 'text-red-500' : "text-slate-500"}\`}>Hi {on}</p>
      <p className={cn('mt-2', on && 'font-bold', { underline: on })}>There</p>
      <i /><i />
      <b className={tone}>x</b>
    </section>
  );
}`;

test('an element is found by its tag, classes and text', () => {
  assert.match(at(CARD, target('section', 'p-4 bg-white')), /^<section/);
  assert.match(at(CARD, target('button', 'px-2', { fullText: 'Cancel', index: 1, count: 2 })), /^<button className="px-2"/);
  assert.equal(locateElement(CARD, target('button', 'px-2', { fullText: 'Cancel' })).start, CARD.indexOf('<button', CARD.indexOf('Save')));
  assert.match(at(CARD, target('p', 'text-sm text-slate-500', { fullText: 'Hi' })), /text-sm/);
  assert.match(at(CARD, target('p', 'mt-2 underline', { fullText: 'There' })), /cn\('mt-2'/);
  assert.equal(at(CARD, target('p', 'mt-2 leading-7', { fullText: 'There' })), 'elsewhere');
  assert.equal(at(CARD, target('b', 'whatever', { fullText: 'x' })), 'elsewhere', 'nothing in the code says what is on it');
  assert.equal(at('<<', target('p', '')), 'unreadable');
});

test('identical elements go by their order only when the order is certain', () => {
  const second = locateElement(CARD, target('i', '', { index: 1, count: 2 }));
  assert.equal(second.start, CARD.lastIndexOf('<i'));
  assert.equal(at(CARD, target('i', '', { index: 1, count: 3 })), 'ambiguous');
  // One of two is not drawn and the other twice: the counts agree, the order does not.
  const varies = 'export default () => <ul>{a && <li className="p-1" />}{xs.map((x) => <li className="p-1" />)}</ul>';
  assert.equal(at(varies, target('li', 'p-1', { index: 1, count: 2 })), 'ambiguous');
  const apart = 'const A = () => <li className="p-1" />; export default () => <ul><li className="p-1" /><A /></ul>';
  assert.equal(at(apart, target('li', 'p-1', { index: 0, count: 2 })), 'ambiguous', 'the code order is not the drawing order');
  const held = 'export default () => { const last = <i />; return <p><i />{last}</p>; }';
  assert.equal(at(held, target('i', '', { index: 0, count: 2 })), 'ambiguous', 'held in a variable, drawn later');
  const prop = 'export default () => <Box end={<i />}><i /></Box>';
  assert.equal(at(prop, target('i', '', { index: 0, count: 2 })), 'ambiguous');
  const mapped = 'export default () => <ul>{xs.map((x) => <li className="p-1">{x}</li>)}</ul>';
  assert.match(at(mapped, target('li', 'p-1', { index: 2, count: 5, fullText: 'c' })), /^<li/, 'one line draws them all');
});

test("an element an imported component draws is not mistaken for the sketch's own look-alike", () => {
  const code = 'import { Bar } from "./Bar"; export default function A({ l }) { return <div><b className="p-1">{l}</b><Bar /></div>; }';
  assert.equal(at(code, target('b', 'p-1', { index: 1, count: 2, fullText: 'x' })), 'ambiguous');
  assert.match(at(code, target('b', 'p-1', { fullText: 'x' })), /^<b/);
  const own = 'const Row = ({ l }) => <b className="p-1">{l}</b>; export default () => <div><Row /><Row /></div>';
  assert.match(at(own, target('b', 'p-1', { index: 1, count: 2, fullText: 'x' })), /^<b/, 'a component of the sketch, used twice');
  const call = 'export default function A() { function row(l) { return <b className="p-1">{l}</b>; } return <div>{row(1)}{row(2)}</div>; }';
  assert.match(at(call, target('b', 'p-1', { count: 2, fullText: '1' })), /^<b/);
  assert.equal(at('export default ({ n }) => <b>Total {n}</b>', target('b', '', { fullText: 'Sum 3' })), 'elsewhere');
});

test('a class changes in place and nothing else does', () => {
  const start = (t) => locateElement(CARD, t).start;
  const section = start(target('section', 'p-4 bg-white'));
  assert.equal(editClass(CARD, section, 'bg-white', 'bg-primary'), CARD.replace('p-4 bg-white', 'p-4 bg-primary'));
  assert.equal(editClass(CARD, section, 'p-4', null), CARD.replace('p-4 bg-white', 'bg-white'));
  assert.equal(editClass(CARD, section, 'bg-white', null), CARD.replace('p-4 bg-white', 'p-4'));
  assert.equal(editClass(CARD, section, null, 'shadow-sm'), CARD.replace('p-4 bg-white', 'shadow-sm p-4 bg-white'));
  assert.equal(editClass(CARD, section, 'p-8', 'p-2'), null);

  const hi = start(target('p', 'text-sm text-slate-500', { fullText: 'Hi' }));
  assert.equal(editClass(CARD, hi, 'text-slate-500', 'text-primary'), CARD.replace('"text-slate-500"', '"text-primary"'));
  const there = start(target('p', 'mt-2 underline', { fullText: 'There' }));
  assert.equal(editClass(CARD, there, null, 'p-1'), CARD.replace("'mt-2'", "'p-1 mt-2'"));
  assert.equal(editClass(CARD, there, 'underline', 'p-1'), null, 'an object key is not a string');

  assert.equal(editClass('<i />', 0, null, 'p-1'), '<i className="p-1" />');
  assert.equal(editClass('<i {...rest} />', 0, null, 'p-1'), null, 'the spread may bring a className of its own');
  assert.equal(editClass('<b className={tone} />', 0, null, 'p-1'), null);
  assert.equal(editClass('<b className="" />', 0, null, 'p-1'), '<b className="p-1" />');
  const pieces = '<b className={`p-4 bg-${tone}-500`} />';
  assert.equal(editClass(pieces, 0, 'p-4', 'p-2'), pieces.replace('p-4', 'p-2'));
});

test('clicked elements from the preview are checked before they are used', () => {
  const good = { tagName: 'p', text: '', classes: '', path: 'p', locator: '1', fullClasses: 'a', fullText: '', index: 0, count: 1 };
  assert.deepEqual(readStyleTargets([{ ...good, extra: 1 }, { ...good, index: '0' }, null, 'x']), [good]);
  assert.deepEqual(readStyleTargets(undefined), []);
});
