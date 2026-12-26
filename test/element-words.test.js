import { test } from 'node:test';
import assert from 'node:assert/strict';
import { elementLabel } from '../lib/elementWords.js';

test('an element is called what a person would call it', () => {
  assert.equal(elementLabel({ tagName: 'button', classes: '', text: 'Save' }), 'Button “Save”');
  assert.equal(elementLabel({ tagName: 'h2', classes: '', text: 'This month at a glance, all of it' }), 'Heading “This month at a glance,…”');
  assert.equal(elementLabel({ tagName: 'button', classes: '', text: '' }), 'Button');
});

test('one that holds others is told apart by the first thing in it', () => {
  assert.equal(elementLabel({ tagName: 'div', classes: 'flex gap-2', text: 'Total due\n$40' }), 'Row with “Total due”');
  assert.equal(elementLabel({ tagName: 'div', classes: 'flex flex-col', text: '' }), 'Column');
});

test('a comment saved without a tag still says something', () => {
  assert.equal(elementLabel({ tagName: '', classes: '', text: 'Pro' }), '“Pro”');
  assert.equal(elementLabel({}), 'Element');
});
