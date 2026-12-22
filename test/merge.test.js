import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applySave, locallyChanged, mergeSketches, same, saveDelta } from '../lib/merge.js';

const a = { id: 'a', name: 'A', code: 'v1', x: 0 };
const b = { id: 'b', name: 'B', code: 'v1', x: 500 };

test('with no local edits, the incoming version wins wholesale', () => {
  const incoming = [{ ...a, code: 'v2' }, b];
  assert.deepEqual(mergeSketches({ base: [a, b], local: [a, b], incoming }), { nodes: incoming, kept: [] });
});

test('a field edited here keeps the local value; everything else takes the incoming one', () => {
  const local = [{ ...a, x: 40 }, b];
  const incoming = [{ ...a, code: 'v2' }, { ...b, code: 'v2' }];
  const { nodes, kept } = mergeSketches({ base: [a, b], local, incoming });
  assert.deepEqual(nodes, [{ ...a, code: 'v2', x: 40 }, { ...b, code: 'v2' }]);
  assert.deepEqual(kept, [], 'nobody lost anything');
});

test('a sketch added here and not saved yet survives', () => {
  const c = { id: 'c', name: 'C' };
  const { nodes } = mergeSketches({ base: [a], local: [a, c], incoming: [{ ...a, code: 'v2' }] });
  assert.deepEqual(nodes.map((n) => n.id), ['a', 'c']);
  assert.equal(nodes[0].code, 'v2');
});

test('a sketch deleted here stays deleted even if the agent touched it', () => {
  const { nodes } = mergeSketches({ base: [a, b], local: [b], incoming: [{ ...a, code: 'v2' }, b] });
  assert.deepEqual(nodes.map((n) => n.id), ['b']);
});

test('sketches the agent added appear; ones it deleted go, unless edited here', () => {
  const c = { id: 'c', name: 'C' };
  const untouched = mergeSketches({ base: [a, b], local: [a, b], incoming: [b, c] });
  assert.deepEqual(untouched.nodes.map((n) => n.id), ['b', 'c']);
  const edited = mergeSketches({ base: [a, b], local: [{ ...a, name: 'A!' }, b], incoming: [b, c] });
  assert.deepEqual(edited.nodes.map((n) => n.id), ['b', 'c', 'a']);
  assert.deepEqual(edited.kept, ['a']);
});

test('locallyChanged spots edits, additions and deletions', () => {
  assert.deepEqual([...locallyChanged([a, b], [{ ...a, x: 1 }, { id: 'c' }])].sort(), ['a', 'b', 'c']);
  assert.equal(locallyChanged([a], [a]).size, 0);
});

test('the same field changed on both sides keeps the local value and says so', () => {
  const { nodes, kept } = mergeSketches({ base: [a], local: [{ ...a, code: 'mine', updatedAt: 5 }], incoming: [{ ...a, code: 'theirs', notes: 'n', updatedAt: 9 }] });
  assert.deepEqual(nodes, [{ ...a, code: 'mine', notes: 'n', updatedAt: 9 }]);
  assert.deepEqual(kept, ['a']);
});

test('comments merge one by one: added on both sides, resolved while another is written, deleted here', () => {
  const c = (id, extra = {}) => ({ id, text: id, createdAt: Number(id.slice(1)), ...extra });
  const base = [{ ...a, comments: [c('c1'), c('c2')] }];
  const local = [{ ...a, comments: [c('c1', { sentAt: 5 }), c('c4')] }];
  const incoming = [{ ...a, comments: [c('c1', { resolvedAt: 9 }), c('c2', { triage: 'quick' }), c('c3')] }];
  const { nodes, kept } = mergeSketches({ base, local, incoming });
  assert.deepEqual(nodes[0].comments, [c('c1', { resolvedAt: 9, sentAt: 5 }), c('c3'), c('c4')]);
  assert.deepEqual(kept, []);
});

test('an approval given here does not carry over to code the other side wrote meanwhile', () => {
  const approval = { status: 'approved', at: 1 };
  const [node] = mergeSketches({ base: [a], local: [{ ...a, approval }], incoming: [{ ...a, code: 'v2' }] }).nodes;
  assert.deepEqual(node, { ...a, code: 'v2' });
  assert.deepEqual(mergeSketches({ base: [a], local: [{ ...a, approval }], incoming: [{ ...a, x: 9 }] }).nodes[0].approval, approval);
});

test('a save sends only what changed, and lands on what is on disk by then', () => {
  const base = { name: 'P', designSystemPrompt: '', nodes: [a, b] };
  assert.equal(saveDelta(base, { ...base, nodes: [{ x: 0, code: 'v1', name: 'A', id: 'a' }, b] }), null, 'key order is not a change');
  const delta = saveDelta(base, { ...base, designSystemPrompt: 'dark', nodes: [{ ...a, x: 7 }] });
  assert.deepEqual(delta, { designSystemPrompt: 'dark', nodes: [{ ...a, x: 7 }], baseNodes: [a, b] });
  const added = { id: 'c' };
  const { updates, kept } = applySave({ name: 'Renamed', nodes: [{ ...a, classification: 1 }, b, added] }, delta);
  assert.deepEqual(updates, { designSystemPrompt: 'dark', nodes: [{ ...a, classification: 1, x: 7 }, added] });
  assert.deepEqual(kept, []);
  assert.deepEqual(applySave({ nodes: [a, b] }, { nodes: [a] }).updates, { nodes: [a] }, 'a plain list still replaces');
});

test('same compares values, not key order', () => {
  assert.ok(same({ a: 1, b: [1, { c: 2 }], d: undefined }, { b: [1, { c: 2 }], a: 1 }));
  assert.ok(!same({ a: 1 }, { a: 1, b: 0 }));
  assert.ok(!same([1, 2], [1]));
  assert.ok(!same([], {}));
});
