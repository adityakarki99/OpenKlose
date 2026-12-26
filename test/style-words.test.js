import { test } from 'node:test';
import assert from 'node:assert/strict';
import { choicesFor, readTheme, styleRows } from '../lib/styleEdit.js';
import { colorName, elementName, elementWords, firstColors, isMain, scaleFor, toPx, whenName } from '../lib/styleWords.js';

const none = readTheme('');
const rowOf = (classes, kind, theme = none) => styleRows(classes, theme).find((r) => r.kind === kind);
const scale = (classes, kind, theme = none, measured) => {
  const row = rowOf(classes, kind, theme);
  const { stops, at } = scaleFor(row, choicesFor(row, theme), theme, measured);
  return { names: stops.map((s) => s.name), to: stops.map((s) => s.to), at };
};

test('elements have the names people use', () => {
  const name = (tagName, fullClasses = '') => elementName({ tagName, fullClasses });
  assert.deepEqual(['h2', 'a', 'span', 'section', 'div', 'custom-thing'].map((t) => name(t)), ['Heading', 'Link', 'Text', 'Section', 'Box', 'Box']);
  assert.deepEqual([name('div', 'flex p-2'), name('div', 'flex flex-col'), name('div', 'grid')], ['Row', 'Column', 'Grid']);
  assert.equal(elementWords({ tagName: 'button', fullText: ' Save \n it ' }), 'Save it');
  assert.equal(elementWords({ tagName: 'p', fullText: 'x'.repeat(40) }).length, 24);
  assert.equal(elementWords({ tagName: 'div', fullText: 'Everything inside' }), '');
});

test('what is shown first depends on the element, and always holds what it has', () => {
  const main = (tag, classes) => styleRows(classes, none).filter((r) => isMain(r, tag)).map((r) => r.label);
  assert.deepEqual(main('p', 'mt-2'), ['Text colour', 'Text size', 'Weight', 'Align', 'Space above']);
  assert.deepEqual(main('div', 'flex'), ['Background', 'Corners', 'Shadow', 'Space inside', 'Space between']);
  assert.deepEqual(main('button', 'hover:p-1'), ['Background', 'Text colour', 'Text size', 'Weight', 'Corners', 'Shadow', 'Space inside']);
  assert.equal(whenName('md:hover:'), 'On screens from 768 px, under the pointer');
});

test('colours: the ones made for the job first, each once, the current one always', () => {
  const theme = readTheme('@theme { --color-foreground: #111; --color-card: #fff; --color-page: #fff; --color-brand: #00f; --color-brand-foreground: #eee; --color-border: #ccc; --color-last: #0f0; }');
  const first = (classes, property, limit) => {
    const row = styleRows(classes, theme).find((r) => r.kind === 'color' && r.property === property);
    return firstColors(row, choicesFor(row, theme), limit).map((c) => c.label);
  };
  assert.deepEqual(first('', 'bg'), ['card', 'brand', 'last', 'foreground', 'brand-foreground', 'border']);
  assert.deepEqual(first('', 'text', 2), ['foreground', 'brand-foreground']);
  assert.deepEqual(first('bg-border', 'bg', 2), ['card', 'border']);
  assert.ok(first('bg-page', 'bg').includes('page') && !first('bg-page', 'bg').includes('card'));
  assert.deepEqual(['muted-foreground', 'foreground', 'brand-500'].map(colorName), ['Muted text', 'Text', 'Brand 500']);
});

test('sizes go from less to more, and what the element has is one of them', () => {
  assert.deepEqual(scale('p-7', 'spacing').names, ['0 px', '4 px', '8 px', '12 px', '16 px', '20 px', '24 px', '28 px', '32 px', '40 px', '48 px', '64 px']);
  assert.equal(scale('p-7', 'spacing').at, 7);
  assert.deepEqual(scale('', 'radius').names, ['Square', '4 px', '6 px', '8 px', '12 px', '16 px', 'Round']);
  assert.deepEqual(scale('', 'shadow').names, ['None', 'Small', 'Medium', 'Large', 'Larger']);
  // Text without a size of its own stands where it comes out.
  assert.deepEqual([scale('', 'text', none, '18px').at, scale('', 'text', none, '18px').to[3]], [3, null]);
  assert.equal(scale('', 'text').names[0], 'As is');
});

test("the repo's own sizes are measured, sums and variables included", () => {
  const theme = readTheme('@theme { --radius: 10px; --radius-lg: var(--radius); --radius-sm: calc(var(--radius) - 4px); --radius-card: 1rem; --spacing-gutter: 24px; --spacing: 0.5rem; }');
  assert.deepEqual(scale('rounded-lg', 'radius', theme), { names: ['Square', '6 px', '10 px', 'Card'], to: [null, 'rounded-sm', 'rounded-lg', 'rounded-card'], at: 2 });
  const inside = scale('p-1', 'spacing', theme);
  assert.deepEqual(inside.names.slice(0, 4), ['0 px', '8 px', '16 px', 'Gutter']);
  assert.equal(inside.at, 1);
  assert.deepEqual([toPx('calc(1rem * 0.5)'), toPx('clamp(1rem, 2vw, 3rem)'), toPx('0'), toPx('1.5')], [8, null, 0, null]);
  // One that can't be measured: the repo's order is kept.
  const odd = readTheme('@theme { --text-hero: clamp(1rem, 2vw, 3rem); --text-body: 1rem; }');
  assert.deepEqual(scale('text-body', 'text', odd).names, ['Hero', 'Body']);
});
