import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, hostAllowed, hostOfWorld, matchPath, parseRequestKey, readAnswers, routeParams, scenarioOf, stageAddress, validateStage, worldName, worldOfHost } from '../server/stageCore.js';
import { checkFlow, matchRoute } from '../server/links.js';
import { planMap } from '../server/routes.js';

const EVENTS = [{ id: '1', name: 'Launch' }, { id: '2', name: 'Dinner' }];
const configOf = (raw) => {
  const { config, error } = validateStage({ port: 4310, ...raw });
  assert.equal(error, undefined);
  return config;
};
const json = (reply) => JSON.parse(reply.body);

test('stage.json is checked, and what is wrong with it is said', () => {
  assert.equal(configOf({}).port, 4310);
  const problem = (raw) => validateStage({ port: 4310, ...raw }).error;
  assert.match(validateStage([]).error, /must be a JSON object/);
  assert.match(problem({ port: 80 }), /port/);
  assert.match(problem({ prot: 1 }), /"prot"/);
  assert.match(problem({ command: 'npm run dev' }), /\{port\}/);
  assert.match(problem({ modules: { '@/db': '../db.ts' } }), /inside the repo/);
  assert.match(problem({ requests: { '/api/events': { body: [] } } }), /GET \/api\/events/);
  assert.match(problem({ requests: { 'GET /x': { bdoy: 1 } } }), /"bdoy"/);
  assert.match(problem({ states: { 'No Data': {} } }), /lower-case/);
  assert.match(problem({ states: { empty: { modules: {} } } }), /states\.empty/);
  assert.match(problem({ allow: ['https://x.com'] }), /host names/);
});

test('a list of records is answered the way a small API would', async () => {
  const world = createWorld(scenarioOf(configOf({ data: { '/api/events': EVENTS } })));
  assert.deepEqual(json(await world.answer({ method: 'GET', url: '/api/events' })), EVENTS);
  assert.equal(json(await world.answer({ method: 'GET', url: '/api/events?name=Dinner' })).length, 1);
  assert.equal(json(await world.answer({ method: 'GET', url: '/api/events/2' })).name, 'Dinner');
  const made = await world.answer({ method: 'POST', url: '/api/events', body: { name: 'Party' } });
  assert.equal(made.status, 201);
  assert.equal(json(await world.answer({ method: 'GET', url: `/api/events/${json(made).id}` })).name, 'Party');
  assert.equal(json(await world.answer({ method: 'PATCH', url: '/api/events/1', body: { name: 'Late launch' } })).name, 'Late launch');
  assert.equal((await world.answer({ method: 'DELETE', url: '/api/events/1' })).status, 204);
  assert.equal((await world.answer({ method: 'GET', url: '/api/events/1' })).status, 404);
  assert.equal(await world.answer({ method: 'GET', url: '/api/venues' }), null);
  assert.equal(await world.answer({ method: 'GET', url: 'https://api.example.com/api/events' }), null, 'another host is not the app');
  assert.equal(EVENTS[0].name, 'Launch', 'the stand-in data itself stays as written');
});

test('worlds do not see what happened in each other', async () => {
  const scenario = scenarioOf(configOf({ data: { '/api/events': EVENTS } }));
  const [a, b] = [createWorld(scenario), createWorld(scenario)];
  await a.answer({ method: 'POST', url: '/api/events', body: { name: 'Party' } });
  assert.equal(json(await a.answer({ method: 'GET', url: '/api/events' })).length, 3);
  assert.equal(json(await b.answer({ method: 'GET', url: '/api/events' })).length, 2);
});

test('the closest request wins, and an answer can change once something was done', async () => {
  const config = configOf({
    requests: {
      'GET /api/events/:id': { body: 'any' },
      'GET /api/events/new': { body: 'new' },
      'GET https://maps.example.com/*': { body: 'map' },
      'GET /api/order': [{ body: { paid: false } }, { after: 'POST /api/pay', body: { paid: true } }],
      'POST /api/pay': { status: 204 },
    },
  });
  const world = createWorld(scenarioOf(config));
  assert.equal((await world.answer({ method: 'GET', url: '/api/events/new' })).body, 'new');
  assert.equal((await world.answer({ method: 'GET', url: '/api/events/9' })).body, 'any');
  assert.equal((await world.answer({ method: 'GET', url: 'https://maps.example.com/a/b' })).body, 'map');
  assert.equal(json(await world.answer({ method: 'GET', url: '/api/order' })).paid, false);
  await world.answer({ method: 'POST', url: '/api/pay' });
  assert.equal(json(await world.answer({ method: 'GET', url: '/api/order' })).paid, true);
});

test('an answers function sees the data of its world, and what it returns is checked', async () => {
  const { handlers } = readAnswers({
    'POST /api/plan': ({ body, data }) => {
      data['/api/events'].push({ id: '3', name: body.name });
      return { body: { ok: true } };
    },
    'GET /api/bad': () => ({ text: 'x' }),
  });
  const world = createWorld(scenarioOf(configOf({ data: { '/api/events': EVENTS } })), handlers);
  assert.deepEqual(json(await world.answer({ method: 'POST', url: '/api/plan', body: { name: 'Planned' } })), { ok: true });
  assert.equal(json(await world.answer({ method: 'GET', url: '/api/events/3' })).name, 'Planned');
  await assert.rejects(world.answer({ method: 'GET', url: '/api/bad' }), /"text"/);
  assert.match(readAnswers({ 'GET /x': 1 }).error, /function/);
});

test('a state lies over the stage, and null takes something away', () => {
  const config = configOf({ data: { '/api/events': EVENTS }, localStorage: { user: 'Priya', seen: '1' }, states: { empty: { data: { '/api/events': [] }, localStorage: { seen: null } } } });
  const empty = scenarioOf(config, 'empty');
  assert.deepEqual(empty.data['/api/events'], []);
  assert.deepEqual(empty.localStorage, { user: 'Priya' });
  assert.equal(scenarioOf(config).data['/api/events'].length, 2);
});

test('a world and a state are read back out of the address they are put in', () => {
  const host = hostOfWorld({ world: worldName('Card_9 A'), state: 'empty' });
  assert.deepEqual(worldOfHost(`${host}:4310`), { world: 'card-9-a', state: 'empty' });
  assert.equal(worldOfHost('evil.example.com'), null);
  assert.equal(worldOfHost('x.localhost'), null);
  const at = new URL(stageAddress('http://localhost:3000/events?a=1', { phase: 'ready', port: 4310, url: 'http://localhost:4310', devServer: 'http://localhost:3000', states: ['empty'] }, { state: 'empty', world: 'c1' }));
  assert.equal(at.port, '4310');
  assert.equal(at.pathname + at.search, '/events?a=1');
  assert.deepEqual(worldOfHost(at.host), { world: 'c1', state: 'empty' });
});

test('only the hosts named may be reached', () => {
  assert.equal(hostAllowed('fonts.gstatic.com', []), true);
  assert.equal(hostAllowed('api.example.com', []), false);
  assert.equal(hostAllowed('img.example.com', ['*.example.com']), true);
  assert.equal(hostAllowed('badexample.com', ['*.example.com']), false);
  assert.equal(hostAllowed('localhost:9000', ['localhost:9001']), false);
});

test('a route gets its parameters from the stand-in data', () => {
  const config = configOf({ data: { '/api/events': EVENTS, '/api/venues': [{ slug: 'boathouse' }] }, params: { cardId: 7 } });
  assert.deepEqual(routeParams('/events/[eventId]/cards/[cardId]', config), { eventId: '1', cardId: '7' });
  assert.deepEqual(routeParams('/events/[id]', config), { id: '1' });
  assert.deepEqual(routeParams('/venues/[slug]', config), { slug: 'boathouse' });
  assert.deepEqual(routeParams('/people/[id]', config), {});
  assert.equal(matchPath('/a/:b', '/a/b/c'), null);
  assert.equal(parseRequestKey('get /x').error !== undefined, true);
});

const page = (path) => ({ path, file: 'App.tsx', params: [...path.matchAll(/\[(\w+)\]/g)].map((m) => m[1]), framework: 'react-router', kind: 'page' });
const GRAPH = {
  routes: ['/', '/events', '/events/[id]', '/help'],
  links: [
    { from: '/', to: '/events', label: 'Events', file: 'Home.tsx', line: 3, how: 'link' },
    { from: '/events', to: '/events/[id]', label: 'Open', file: 'Events.tsx', line: 8, how: 'link' },
  ],
  unread: [],
};

test('a new map stands in the order one gets to the pages; a page nothing leads to is below', () => {
  const routes = [...GRAPH.routes.map(page), { ...page('/[...splat]') }];
  const { add, needParams } = planMap({ routes, devServer: 'http://localhost:5173', graph: GRAPH, paramsFor: (r) => (r === '/events/[id]' ? { id: '1' } : {}) });
  const at = Object.fromEntries(add.map((n) => [n.route, n]));
  assert.deepEqual(Object.keys(at).sort(), ['/', '/events', '/events/[id]', '/help']);
  assert.ok(at['/'].x < at['/events'].x && at['/events'].x < at['/events/[id]'].x);
  assert.equal(at['/'].y, at['/events/[id]'].y);
  assert.ok(at['/help'].y > at['/'].y);
  assert.equal(at['/events/[id]'].url, 'http://localhost:5173/events/1');
  assert.deepEqual(needParams, []);
  const again = planMap({ routes, nodes: add.slice(0, 3).map((n, i) => ({ ...n, id: String(i) })), devServer: 'http://localhost:5173', graph: GRAPH });
  assert.equal(again.add.length, 1, 'only the one missing, and below what is there');
  assert.ok(again.add[0].y > at['/'].y + 300);
});

test('a flow is held against how the pages lead to each other', () => {
  assert.equal(matchRoute('/events/42', GRAPH.routes), '/events/[id]');
  const frame = (step, route) => ({ id: String(step), name: `Step ${step}`, step, state: 'default', ...(route ? { route } : {}) });
  const { steps, moves } = checkFlow({ nodes: [frame(1, '/'), frame(2, '/events'), frame(3, '/help'), frame(4, '/pay'), frame(5)] }, GRAPH);
  assert.deepEqual(steps.map((s) => s.exists), [true, true, true, false, null]);
  assert.deepEqual(moves.map((m) => m.found), ['link', 'none', 'new', 'unknown']);
  assert.equal(moves[0].link.file, 'Home.tsx');
});
