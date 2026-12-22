import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import * as store from '../server/store.js';
import { MAX_VARIANTS, builtVariant, chosenVariant, keepVariant, unkeepVariant, variantLetter, variantNode, variantsProblem, withVariants } from '../server/variants.js';
import { buildFeedbackText, commentsToSend, countNew, markSent } from '../lib/feedback.js';
import { mergeSketches } from '../lib/merge.js';
import { mergeShared } from '../server/shareCore.js';

const b = { id: 'b1', name: 'Denser', note: 'Fits ten rows', code: 'B', createdAt: 1 };
const c = { id: 'c1', code: 'C', exportName: 'Wide', createdAt: 2 };
const sketch = { id: 'n', name: 'Table', status: 'sketch', code: 'A', exportName: 'Table', snapshot: 'data:x', approval: { status: 'approved', at: 1 }, variants: [b, c] };

async function withProject(fn) {
  const cwd = await mkdtemp(path.join(os.tmpdir(), 'klose-variants-'));
  try {
    const project = await store.createProject(cwd, 'P');
    await fn(cwd, project.id);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

test('a version is drawn as a sketch of its own, with nothing of the original showing through', () => {
  const [original, first, second] = withVariants([sketch]);
  assert.equal(original, sketch);
  assert.deepEqual([first.id, first.code, first.exportName, first.snapshot, first.approval], ['n--b1', 'B', undefined, undefined, undefined]);
  assert.equal(second.exportName, 'Wide');
  assert.equal(first.name, 'Table (Denser)');
  assert.equal(second.name, 'Table (version C)');
  assert.deepEqual([null, 'b1', 'c1'].map((id) => variantLetter(sketch, id)), ['A', 'B', 'C']);
  const page = variantNode({ id: 'p', name: '/x', url: 'http://localhost:3000/x', status: 'built', builtFilePath: 'x.tsx' }, b);
  assert.deepEqual([page.url, page.status, page.builtFilePath], [undefined, 'sketch', undefined]);
});

test('keeping a version of a sketch makes it the sketch, and settles what was said about the others', () => {
  const comments = [
    { id: '1', text: 'on A', createdAt: 1 },
    { id: '2', text: 'on B', createdAt: 1, variant: 'b1' },
    { id: '3', text: 'on C', createdAt: 1, variant: 'c1' },
  ];
  const kept = keepVariant({ ...sketch, comments }, 'b1', 50);
  assert.equal(kept.code, 'B');
  assert.equal('exportName' in kept, false, "B's own default export, not the original's name");
  assert.equal(kept.variants, undefined);
  assert.deepEqual(kept.comments.map((x) => [x.id, !!x.resolvedAt, x.variant]), [['1', false, undefined], ['2', false, undefined], ['3', true, undefined]]);

  const original = keepVariant({ ...sketch, comments }, null, 50);
  assert.equal(original.code, 'A');
  assert.equal(original.exportName, 'Table');
  assert.deepEqual(original.comments.map((x) => !!x.resolvedAt), [false, true, true]);
  assert.equal(keepVariant(sketch, 'nope'), sketch);
});

test('a version of something real is chosen, handed over once, and gone when built', () => {
  const page = { id: 'p', name: '/x', route: '/x', url: 'http://localhost:3000/x', variants: [b, c] };
  let node = keepVariant(page, 'b1', 50);
  assert.equal(node.url, page.url);
  assert.equal(chosenVariant(node).id, 'b1');
  assert.equal(countNew([node]), 1);
  const { ids } = commentsToSend([node]);
  const text = buildFeedbackText({ projectId: 'pr', projectName: 'P', nodes: [node], commentIds: ids });
  assert.match(text, /Build version B "Denser" into the \/x page/);
  assert.match(text, /klose variant built/);
  [node] = markSent([node], ids, 60);
  assert.equal(countNew([node]), 0);
  // Changing their mind is news again.
  node = keepVariant(node, 'c1', 70);
  assert.equal(chosenVariant(node).id, 'c1');
  assert.equal(countNew([node]), 1);
  const done = builtVariant(node, 80);
  assert.equal(done.variants, undefined);
  assert.equal(done.url, page.url);
  // A built card keeps the sketch behind it in step with the file.
  const built = builtVariant(keepVariant({ id: 'x', status: 'built', code: 'A', exportName: 'X', builtFilePath: 'x.tsx', variants: [b] }, 'b1', 1), 2);
  assert.deepEqual([built.code, built.exportName, built.status], ['B', 'X', 'built']);
});

test('versions that could not be drawn are refused', () => {
  assert.equal(variantsProblem([b, c]), null);
  assert.match(variantsProblem([{ id: 'x', code: ' ' }]), /no code/);
  assert.match(variantsProblem([b, b]), /share the id/);
  assert.match(variantsProblem([{ ...b, id: '../../etc' }]), /id/);
  assert.match(variantsProblem(Array.from({ length: MAX_VARIANTS + 1 }, (_, i) => ({ id: `v${i}`, code: 'x' }))), /at most/);
});

test('versions added on one side and rewritten on the other are both kept', () => {
  const base = [{ id: 'n', name: 'N', code: 'A', variants: [b] }];
  const local = [{ ...base[0], variants: [{ ...b, code: 'B styled' }] }];
  const incoming = [{ ...base[0], variants: [b, c] }];
  const [node] = mergeSketches({ base, local, incoming }).nodes;
  assert.deepEqual(node.variants.map((v) => v.code), ['B styled', 'C']);
  // Kept here while the agent added nothing: they stay gone.
  const { variants: _gone, ...kept } = base[0];
  assert.equal(mergeSketches({ base, local: [{ ...kept, code: 'B' }], incoming: base }).nodes[0].variants, undefined);
});

test('the store adds, rewrites, keeps and removes versions', async () => {
  await withProject(async (cwd, id) => {
    const node = await store.addNode(cwd, id, { name: 'Card', code: 'export default () => null' });
    const added = await store.addVariants(cwd, id, node.id, [{ name: 'One', code: '1' }, { code: '2' }]);
    assert.equal(added.length, 2);
    assert.equal(added[0].by, 'agent');
    const comment = await store.addComment(cwd, id, node.id, { text: 'Shorter', variant: added[0].id });
    assert.equal(comment.variant, added[0].id);
    await assert.rejects(store.addComment(cwd, id, node.id, { text: 'x', variant: 'nope' }), { code: 'VARIANT_NOT_FOUND' });
    assert.equal((await store.updateVariant(cwd, id, node.id, added[0].id, { code: '1b', id: 'hacked' })).code, '1b');
    await assert.rejects(store.addVariants(cwd, id, node.id, Array.from({ length: MAX_VARIANTS }, () => ({ code: 'x' }))), { code: 'TOO_MANY_VARIANTS' });
    await assert.rejects(store.markVariantBuilt(cwd, id, node.id), { code: 'NOTHING_CHOSEN' });

    const kept = await store.chooseVariant(cwd, id, node.id, added[0].id);
    assert.equal(kept.code, '1b');
    assert.equal(kept.variants, undefined);

    const empty = await store.addNode(cwd, id, { name: 'Empty' });
    await assert.rejects(store.addVariants(cwd, id, empty.id, [{ code: 'x' }]), { code: 'NOTHING_TO_VARY' });

    const page = await store.addNode(cwd, id, { name: '/x', route: '/x', url: 'http://localhost:3000/x' });
    const [v] = await store.addVariants(cwd, id, page.id, [{ name: 'New', code: '1' }]);
    assert.deepEqual(await store.listChosen(cwd), []);
    await store.chooseVariant(cwd, id, page.id, v.id);
    assert.deepEqual((await store.listChosen(cwd)).map((x) => [x.route, x.variantId, x.status]), [['/x', v.id, 'new']]);
    assert.equal((await store.markVariantBuilt(cwd, id, page.id)).variants, undefined);
    assert.deepEqual(await store.listChosen(cwd), []);
  });
});

test('resolving everything on a card leaves what the agent asked and the user has not answered', async () => {
  await withProject(async (cwd, id) => {
    const node = await store.addNode(cwd, id, { name: 'Card', code: 'x', comments: [{ id: 'u', text: 'Bigger', createdAt: 1 }] });
    const asked = await store.addComment(cwd, id, node.id, { text: 'Which size?' });
    await store.resolveComments(cwd, id, node.id);
    let [first, second] = (await store.getProject(cwd, id)).nodes[0].comments;
    assert.ok(first.resolvedAt);
    assert.equal(second.resolvedAt, undefined);
    await store.replyToComment(cwd, id, node.id, asked.id, { text: 'Large', by: 'user' });
    assert.deepEqual((await store.listFeedback(cwd)).map((f) => f.commentId), [asked.id]);
    await assert.rejects(store.replyToComment(cwd, id, node.id, 'nope', { text: 'x' }), { code: 'COMMENT_NOT_FOUND' });
  });
});

test('the copy kept of a design both sides rewrote starts without the versions', () => {
  const at = (code) => ({ id: 'p', name: 'P', nodes: [{ ...sketch, code }] });
  const { nodes } = mergeShared({ base: at('A'), local: at('mine'), incoming: at('theirs') });
  assert.equal(nodes.length, 2);
  assert.equal(nodes[0].variants.length, 2);
  assert.equal(nodes[1].code, 'theirs');
  assert.equal(nodes[1].variants, undefined);
});

test('taking back a kept version leaves what was said and added since', () => {
  const said = (id, more = {}) => ({ id, text: id, createdAt: 1, ...more });
  const before = { id: 'n', name: 'Card', status: 'sketch', code: 'old', variants: [{ id: 'aa', code: 'a' }, { id: 'bb', code: 'b' }], comments: [said('c1', { variant: 'aa' }), said('c2', { variant: 'bb' }), said('c3')] };
  const kept = keepVariant(before, 'aa', 50);
  assert.equal(kept.comments[1].resolvedAt, 50);
  const later = { ...kept, comments: [...kept.comments.map((c) => (c.id === 'c3' ? { ...c, resolvedAt: 60 } : c.id === 'c1' ? { ...c, replies: [{ text: 'done' }] } : c)), said('c4')] };
  const back = unkeepVariant(later, before);
  assert.equal(back.code, 'old');
  assert.deepEqual(back.variants, before.variants);
  assert.deepEqual(back.comments, [said('c1', { variant: 'aa', replies: [{ text: 'done' }] }), said('c2', { variant: 'bb' }), said('c3', { resolvedAt: 60 }), said('c4')]);

  const real = { ...before, status: 'built' };
  const chosen = keepVariant(real, 'aa');
  const undone = unkeepVariant({ ...chosen, variants: [...chosen.variants, { id: 'cc', code: 'c' }] }, real);
  assert.deepEqual(undone.variants.map((v) => [v.id, !!v.chosen]), [['aa', false], ['bb', false], ['cc', false]]);
});
