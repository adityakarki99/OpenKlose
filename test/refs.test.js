import { test } from 'node:test';
import assert from 'node:assert/strict';
import { insertRef, refAt, refsProblem, savedRefs, splitRefs, startsRef, stepRef, threadRefs, usedRefs } from '../server/refs.js';
import { commentsProblem } from '../server/thread.js';
import { buildFeedbackText } from '../lib/feedback.js';
import { feedbackOf } from '../server/storeCore.js';
import { mergeSketches } from '../lib/merge.js';

const el = (tagName, locator, text = '') => ({ tagName, text, classes: 'p-2', path: `div > ${tagName}`, locator });
const h1 = [el('h1', '0/0', 'Card'), el('div', '0', 'Card\n\nGo')];
const EMPTY = { text: '', refs: [] };

test('an element goes in where the "@" was typed, or at the caret with room around it', () => {
  const typed = insertRef({ text: 'Move this into @, please', refs: [], at: 15, typed: true }, { around: [h1[1]] });
  assert.equal(typed.text, 'Move this into @div, please');
  assert.equal(typed.text.slice(0, typed.caret), 'Move this into @div');
  const pressed = insertRef({ text: 'Move into', refs: [], at: 9, typed: false }, { around: [h1[1]] });
  assert.deepEqual([pressed.text, pressed.caret], ['Move into @div ', 15]);
});

test('a second div gets a name of its own, and the same one keeps its name', () => {
  const one = insertRef({ ...EMPTY, at: 0, typed: false }, { around: [h1[1]] });
  const again = insertRef({ ...one, at: one.caret, typed: false }, { around: [h1[1]] });
  assert.equal(again.text, '@div @div ');
  assert.equal(again.refs.length, 1);
  const other = insertRef({ ...one, at: one.caret, typed: false }, { around: [h1[1]], nodeId: 'n2' });
  assert.equal(other.text, '@div @div-2 ');
  assert.deepEqual(savedRefs(other.text, other.refs), [{ name: 'div', element: h1[1] }, { name: 'div-2', element: h1[1], nodeId: 'n2' }]);
  // An answer goes on with the names of the conversation, and carries what it names itself.
  const known = [{ name: 'div', element: h1[1] }];
  assert.equal(insertRef({ ...EMPTY, known, at: 0, typed: false }, { around: [el('div', '0/3')] }).text, '@div-2 ');
  const reused = insertRef({ ...EMPTY, known, at: 0, typed: false }, { around: [h1[1]] });
  assert.deepEqual([reused.text, savedRefs(reused.text, reused.refs)], ['@div ', known]);
});

test('stepping out to what is around it renames it in the text', () => {
  const draft = insertRef({ text: 'Into @', refs: [], at: 5, typed: true }, { around: h1 });
  const out = stepRef(draft, 'h1', 1);
  assert.equal(out.text, 'Into @div ');
  assert.equal(usedRefs(out.text, out.refs)[0].element, h1[1]);
  assert.equal(stepRef(out, 'div', 0).text, 'Into @h1 ');
});

test('the caret is on a name in it, at its ends, and just past the space after it', () => {
  const refs = [{ name: 'div', element: h1[1] }];
  const on = (caret) => refAt('Into @div now', refs, caret)?.end ?? null;
  assert.deepEqual([4, 5, 7, 9, 10, 11].map(on), [null, 9, 9, 9, 9, null]);
  assert.equal(refAt('@div', refs, -1), null);
});

test('only whole names count, and deleting the word deletes the reference', () => {
  const refs = [{ name: 'div', element: h1[1] }];
  for (const text of ['me@div.com', '@div-2', '@divider', 'the div', '@@div']) assert.deepEqual(usedRefs(text, refs), [], text);
  assert.deepEqual(splitRefs('(@div).', refs).map((p) => p.text), ['(', '@div', ').']);
  assert.deepEqual(splitRefs('', refs), []);
  assert.equal(startsRef('a ', 'a @', 3), true);
  assert.equal(startsRef('a', 'a@', 2), false);
  assert.equal(startsRef('', 'pasted @', 8), false);
});

const project = {
  id: 'p', name: 'P', nodes: [
    { id: 'n1', name: 'Card', variants: [{ id: 'v1', code: 'x' }], comments: [{
      id: 'c', text: 'Move this into @div, like @div-2', createdAt: 1, element: el('h1', '0/0', 'Card'),
      refs: [{ name: 'div', element: h1[1] }, { name: 'div-2', element: el('div', '1'), nodeId: 'n2' }],
      replies: [{ id: 'r', by: 'user', text: 'Or @p', createdAt: 2, refs: [{ name: 'p', element: el('p', '0/1'), variant: 'v1' }] }],
    }] },
    { id: 'n2', name: 'Settings', comments: [] },
  ],
};

test('the agent is told what each name is, and where', () => {
  const text = buildFeedbackText({ projectId: 'p', projectName: 'P', nodes: [project.nodes[0]], sketches: project.nodes });
  assert.match(text, /↳ @div is: <div>, text "Card Go", path div > div, classes "p-2"\n/);
  assert.match(text, /↳ @div-2 is: .*, in the "Settings" sketch \(node n2\)\n/);
  assert.match(text, /replied: Or @p\n {3}↳ @p is: .*, in version B \(variant v1\)/);
  const [item] = feedbackOf([project]);
  assert.deepEqual(item.refs.map((r) => [r.name, r.element.locator, r.nodeName]), [['div', '0', undefined], ['div-2', '1', 'Settings']]);
  assert.equal(item.replies[0].refs[0].name, 'p');
  assert.equal(threadRefs(project.nodes[0].comments[0]).length, 3);
});

test('a reference is checked before it is stored, and survives a merge', () => {
  assert.equal(commentsProblem(project.nodes[0].comments), null);
  assert.equal(refsProblem(undefined), null);
  assert.match(commentsProblem([{ id: 'c', text: 'x', refs: [{ name: 'div' }] }]), /refs/);
  assert.match(commentsProblem([{ id: 'c', text: 'x', replies: [{ id: 'r', text: 'y', refs: 'div' }] }]), /refs/);
  const [before] = project.nodes;
  const { nodes } = mergeSketches({ base: [before], local: [before], incoming: [{ ...before, comments: [{ ...before.comments[0], sentAt: 5 }] }] });
  assert.equal(nodes[0].comments[0].refs.length, 2);
});
