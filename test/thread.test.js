import { test } from 'node:test';
import assert from 'node:assert/strict';
import { commentsProblem, isFeedback, isForUser, threadStatus, withReply } from '../server/thread.js';
import { buildFeedbackText, commentsToSend, countForAgent, countForUser, countNew, markSent } from '../lib/feedback.js';
import { diffSketches, summarizeChanges } from '../lib/changes.js';
import { mergeSketches } from '../lib/merge.js';
import { feedbackOf } from '../server/storeCore.js';

const user = { id: 'u', text: 'Bigger', createdAt: 10 };
const agent = { id: 'g', text: 'I moved the button. Is that right?', by: 'agent', createdAt: 10 };
const said = (by, createdAt, id = `${by}${createdAt}`) => ({ id, by, text: `${by} at ${createdAt}`, createdAt });

test('whose turn it is follows who spoke last', () => {
  assert.equal(threadStatus(user), 'new');
  assert.equal(threadStatus({ ...user, sentAt: 20 }), 'sent');
  assert.equal(threadStatus({ ...user, sentAt: 20, replies: [said('agent', 30)] }), 'agent');
  assert.equal(threadStatus({ ...user, sentAt: 20, replies: [said('agent', 30), said('user', 40)] }), 'new', 'the answer has not been handed over yet');
  assert.equal(threadStatus({ ...user, sentAt: 50, replies: [said('agent', 30), said('user', 40)] }), 'sent');
  assert.equal(threadStatus({ ...agent, resolvedAt: 20 }), 'resolved');
  assert.equal(threadStatus(agent), 'agent');
});

test("the agent's own comment is not feedback until the user answers it", () => {
  assert.equal(isFeedback(agent), false);
  assert.equal(isForUser(agent), true);
  const answered = withReply(agent, said('user', 30));
  assert.equal(isFeedback(answered), true);
  assert.equal(isForUser(answered), false);

  const project = (comments) => [{ id: 'p', name: 'P', nodes: [{ id: 'n', name: 'N', comments }] }];
  assert.deepEqual(feedbackOf(project([agent])), []);
  const [item] = feedbackOf(project([answered]));
  assert.equal(item.by, 'agent');
  assert.equal(item.status, 'new');
  assert.deepEqual(item.replies.map((r) => [r.by, r.text]), [['user', 'user at 30']]);
});

test('the user answering a resolved comment opens it again; the agent answering does not', () => {
  const resolved = { ...user, resolvedAt: 20, resolution: 'Done' };
  const reopened = withReply(resolved, said('user', 30));
  assert.equal(reopened.resolvedAt, undefined);
  assert.equal(reopened.resolution, undefined);
  assert.equal(withReply(resolved, said('agent', 30)).resolvedAt, 20);
});

test('what is copied for the agent has the whole conversation, and leaves out what only the agent said', () => {
  const nodes = [
    { id: 'n1', name: 'Card', comments: [{ ...agent, id: 'q', replies: [{ ...said('user', 30), text: 'Yes, keep it' }] }, { ...agent, id: 'unanswered', text: 'Just so you know' }] },
  ];
  assert.equal(countNew(nodes), 1);
  assert.equal(countForAgent(nodes), 1);
  assert.equal(countForUser(nodes), 1);
  const { ids } = commentsToSend(nodes);
  assert.deepEqual([...ids], ['q']);
  const text = buildFeedbackText({ projectId: 'p', projectName: 'P', nodes, commentIds: ids });
  assert.match(text, /You said: I moved the button/);
  assert.match(text, /the user replied: Yes, keep it/);
  assert.doesNotMatch(text, /Just so you know/);

  const sent = markSent(nodes, ids, 99);
  assert.equal(countNew(sent), 0);
  assert.equal(sent[0].comments[1].sentAt, undefined);
  // Answered again: it is new again, and can be handed over again.
  const again = [{ ...sent[0], comments: [withReply(sent[0].comments[0], said('user', 120)), sent[0].comments[1]] }];
  assert.equal(countNew(again), 1);
  assert.equal(countNew(markSent(again, commentsToSend(again).ids, 130)), 0);
});

test('two sides answering at once keep both answers, in order', () => {
  const base = [{ id: 'n', name: 'N', comments: [user] }];
  const local = [{ id: 'n', name: 'N', comments: [{ ...user, replies: [said('user', 40)] }] }];
  const incoming = [{ id: 'n', name: 'N', comments: [{ ...user, replies: [said('agent', 30)] }] }];
  const { nodes, kept } = mergeSketches({ base, local, incoming });
  assert.deepEqual(nodes[0].comments[0].replies.map((r) => r.id), ['agent30', 'user40']);
  assert.deepEqual(kept, []);
});

test('an answer the agent had not read keeps a comment open when the agent resolves it', () => {
  const base = [{ id: 'n', name: 'N', comments: [user] }];
  const answered = [{ id: 'n', name: 'N', comments: [{ ...user, replies: [said('user', 40)] }] }];
  const resolved = [{ id: 'n', name: 'N', comments: [{ ...user, resolvedAt: 35, resolution: 'Done' }] }];
  for (const [local, incoming] of [[answered, resolved], [resolved, answered]]) {
    const [c] = mergeSketches({ base, local, incoming }).nodes[0].comments;
    assert.equal(c.resolvedAt, undefined);
    assert.equal(c.replies.length, 1);
  }
});

test('what the agent said shows up in what it changed', () => {
  const before = [{ id: 'n', name: 'Card', code: 'a', comments: [user] }];
  const replied = [{ ...before[0], comments: [{ ...user, replies: [said('agent', 30)] }] }];
  const [change] = diffSketches(before, replied);
  assert.equal(change.kind, 'said');
  assert.match(summarizeChanges([change]), /Agent commented on "Card"/);
  assert.deepEqual(diffSketches(before, [{ ...before[0], comments: [{ ...user, replies: [said('user', 30)] }] }]), [], 'the user answering is no news to them');
});

test('comments that could not be read back are refused', () => {
  assert.equal(commentsProblem(undefined), null);
  assert.equal(commentsProblem([{ ...user, replies: [said('agent', 1)] }]), null);
  assert.match(commentsProblem([{ id: 'a' }]), /id and text/);
  assert.match(commentsProblem([{ ...user, by: 'boss' }]), /by/);
  assert.match(commentsProblem([{ ...user, replies: [{ id: 'x' }] }]), /reply/);
});
