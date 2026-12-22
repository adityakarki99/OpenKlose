import assert from 'node:assert/strict';
import { test } from 'node:test';
import { arrowLine, arrowsFor } from '../lib/arrows.js';
import { MAX_RECORDED_STEPS, flowPlace, recordedNodes, recordedProblem, recordingsOf, screensOf, stepProblem, stepText, stepsBetween, tidySteps } from '../server/recording.js';
import { liveNodeProblem } from '../server/storeCore.js';

const element = (text, locator, tagName = 'button') => ({ tagName, text, classes: '', path: tagName, locator });
const click = (label, locator = '1') => ({ kind: 'click', element: element(label, locator), label });
const fill = (label, value, locator = '2') => ({ kind: 'fill', element: element('', locator, 'input'), label, value });

test('steps in words, and never a password', () => {
  assert.equal(stepText(click('New event')), 'pressed “New event”');
  assert.equal(stepText(fill('Name', 'Gala')), 'typed “Gala” in “Name”');
  assert.equal(stepText({ ...fill('Password'), secret: true }), 'filled in “Password”');
  assert.equal(stepText({ kind: 'choose', element: element('', '3', 'select'), label: 'City', value: 'Oslo' }), 'chose “Oslo” in “City”');
  assert.equal(stepText({ kind: 'key', element: element('', '3', 'input'), label: 'Search' }), 'pressed Enter in “Search”');
});

test('typing the same field again counts once', () => {
  const steps = [fill('Name', 'Ga'), fill('Name', 'Gala'), click('Save'), fill('Name', 'Ball')];
  assert.deepEqual(tidySteps(steps).map((s) => s.value ?? s.label), ['Gala', 'Save', 'Ball']);
});

test('a screen for each press, with what led there', () => {
  const events = [
    { step: click('New event'), path: '/events', heading: 'Events', picture: 'A' },
    { step: fill('Name', 'Gala'), path: '/events/new', heading: 'New event', picture: null },
    { step: click('Create'), path: '/events/new', heading: 'New event', picture: 'B' },
  ];
  const screens = screensOf(events, { path: '/events/1', heading: 'Gala', picture: 'C' });
  assert.deepEqual(screens.map((s) => [s.path, s.picture, s.steps.length, s.leaves]), [['/events', 'A', 0, 'New event'], ['/events/new', 'B', 2, 'Create'], ['/events/1', 'C', 3, undefined]]);
});

test('a press that changed nothing one can see is no screen, but is still played', () => {
  const events = [
    { step: click('Nothing'), path: '/a', heading: 'A', picture: 'A' },
    { step: click('Go'), path: '/a', heading: 'A', picture: 'A' },
  ];
  const screens = screensOf(events, { path: '/b', heading: 'B', picture: 'B' });
  assert.deepEqual(screens.map((s) => s.leaves), ['Go', undefined]);
  assert.equal(screens[1].steps.length, 2);
});

const source = { id: 'src', url: 'http://localhost:5173/events', route: '/events', name: '/events', x: 100, y: 100, width: 1280, height: 840 };
const recorded = () => {
  let n = 0;
  return recordedNodes({
    screens: screensOf([{ step: click('New event'), path: '/events', heading: 'Events', picture: 'data:image/png;base64,AA' }], { path: '/events/new?x=1#top', heading: '', picture: null }),
    source,
    name: 'Add an event',
    at: flowPlace([source], source),
    newId: () => `id${++n}`,
    routeOf: (p) => (p === '/events/new' ? '/events/new' : null),
    now: 1,
  });
};

test('the cards of a recording can be stored', () => {
  const nodes = recorded();
  assert.deepEqual(nodes.map((n) => [n.name, n.url, n.route, n.x, n.y]), [
    ['Events', 'http://localhost:5173/events', undefined, 100, 1500],
    ['/events/new', 'http://localhost:5173/events/new?x=1#top', '/events/new', 1540, 1500],
  ]);
  for (const n of nodes) assert.equal(liveNodeProblem(n), null);
  assert.deepEqual(recordingsOf(nodes).map((f) => [f.name, f.frames.length]), [['Add an event', 2]]);
  assert.equal(stepsBetween(nodes[0], nodes[1]).length, 1);
});

test('what does not belong in a recording is refused', () => {
  const [, good] = recorded();
  assert.match(recordedProblem({ ...good.recorded, start: 'https://example.com' }), /this machine/);
  assert.match(recordedProblem({ ...good.recorded, at: 0 }), /whole number/);
  assert.match(recordedProblem({ ...good.recorded, steps: [{ kind: 'eval', element: element('', '1') }] }), /must be one of/);
  assert.match(stepProblem({ kind: 'click' }), /element/);
  assert.match(stepProblem(fill('a', 'x'.repeat(501))), /at most/);
  assert.match(liveNodeProblem({ recorded: { flow: '' } }), /flow/);
});

test('arrows follow a recording, a designed flow, and the links of the selected page', () => {
  const nodes = recorded();
  assert.deepEqual(arrowsFor(nodes).map((a) => [a.from, a.to, a.label]), [[nodes[0].id, nodes[1].id, 'New event']]);
  const designed = [{ id: 'a', step: 1, x: 0, y: 0 }, { id: 'a2', step: 1, state: 'error', x: 0, y: -900 }, { id: 'a3', step: 1, state: 'Default', x: 0, y: 900 }, { id: 'b', step: 2, x: 0, y: 0 }];
  assert.deepEqual(arrowsFor(designed).map((a) => [a.from, a.to]), [['a', 'b']]);
  const page = (id, route) => ({ id, route, url: 'http://localhost:1/', x: 0, y: 0, width: 1, height: 1 });
  const pages = [page('home', '/'), page('list', '/list'), page('one', '/list/[id]')];
  const graph = { links: [{ from: '/', to: '/list', label: 'All', how: 'link' }, { from: '/list', to: '/list/[id]', label: 'Open', how: 'link' }, { from: '/list', to: '/', label: 'Home', how: 'link', menu: true }] };
  assert.deepEqual(arrowsFor(pages, { graph }), []);
  assert.deepEqual(arrowsFor(pages, { graph, selectedId: 'list' }).map((a) => [a.key, a.kind]), [['home>list', 'in'], ['list>one', 'out']]);
});

test('an arrow leaves and arrives on the sides that face each other', () => {
  const a = { x: 0, y: 0, width: 100, height: 100 };
  const right = arrowLine(a, { x: 200, y: 0, width: 100, height: 100 });
  assert.deepEqual([right.from, right.to], [{ x: 100, y: 50 }, { x: 200, y: 50 }]);
  const left = arrowLine({ x: 200, y: 0, width: 100, height: 100 }, a);
  assert.deepEqual([left.from.x, left.to.x], [200, 100]);
  const down = arrowLine(a, { x: 0, y: 300, width: 100, height: 100 });
  assert.deepEqual([down.from, down.to], [{ x: 50, y: 100 }, { x: 50, y: 300 }]);
});

test('a recording too long for a card is cut, not refused', () => {
  const events = Array.from({ length: 260 }, (_, i) => ({ step: click(`Row ${i}`), path: `/rows/${i}`, heading: `Row ${i}`, picture: `p${i}` }));
  const screens = screensOf(events, { path: '/end', heading: 'End', picture: 'end' });
  assert.ok(screens.length > 1);
  assert.ok(screens.every((s) => s.steps.length <= MAX_RECORDED_STEPS));
});
