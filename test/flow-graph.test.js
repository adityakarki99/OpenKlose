import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { readFlowGraph } from '../server/flowGraph.js';
import { checkFlow, depths, matchRoute, pathBetween } from '../server/links.js';

const made = [];
after(() => Promise.all(made.map((dir) => rm(dir, { recursive: true, force: true }))));

async function app(files) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'klose-flow-graph-'));
  made.push(root);
  for (const [file, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), typeof text === 'string' ? text : JSON.stringify(text));
  }
  return root;
}
const brief = (links) => links.map((l) => `${l.from} > ${l.to}: ${l.label}`).sort();

test('React Router: links, navigate calls and redirects, through imported components', async () => {
  const root = await app({
    'package.json': { dependencies: { react: '19', 'react-router-dom': '7', vite: '6' } },
    'src/App.tsx': `
      import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
      import Events from './pages/Events';
      import EventPage from './pages/EventPage';
      import NewEvent from './pages/NewEvent';
      export default function App() {
        return <BrowserRouter><Routes>
          <Route path="/" element={<Navigate to="/events" replace />} />
          <Route path="/events" element={<Events />} />
          <Route path="/events/new" element={<NewEvent />} />
          <Route path="/events/:id" element={<EventPage />} />
        </Routes></BrowserRouter>;
      }`,
    'src/pages/Events.tsx': `
      import { Link } from 'react-router-dom';
      import { Card } from '../components/Card';
      export default function Events() { return <main><h1>Don't panic</h1><Link to="/events/new">New event</Link><Card id="1" /></main>; }`,
    'src/components/Card.tsx': `
      import { Link } from 'react-router-dom';
      export const Card = ({ id }) => <Link to={\`/events/\${id}\`}>Open event</Link>;`,
    'src/pages/NewEvent.tsx': `
      import { useNavigate } from 'react-router-dom';
      export default function NewEvent() {
        const navigate = useNavigate();
        // navigate('/events/ghost') is what it used to do
        const save = async () => { const e = await create(); navigate(\`/events/\${e.id}\`); };
        return <button onClick={save}>Create event</button>;
      }`,
    'src/pages/EventPage.tsx': `
      import { Link } from 'react-router-dom';
      export default function EventPage() { return <><Link to="..">All events</Link><a href="https://example.com/events">Help</a></>; }`,
  });
  const graph = await readFlowGraph(root);
  assert.deepEqual([...graph.routes].sort(), ['/', '/events', '/events/[id]', '/events/new']);
  const links = brief(graph.links);
  assert.ok(links.includes('/events > /events/new: New event'), links.join('\n'));
  assert.ok(links.includes('/events > /events/[id]: Open event'), links.join('\n'));
  assert.ok(links.some((l) => l.startsWith('/events/new > /events/[id]')), links.join('\n'));
  assert.equal(graph.links.find((l) => l.from === '/').how, 'redirect');
  assert.ok(!graph.links.some((l) => l.from === '/events/[id]' && l.label === 'Help'), 'another site is not a page of the app');
  assert.deepEqual(graph.unread, []);
});

test('Next.js: pages, their layout, and links with an alias', async () => {
  const root = await app({
    'package.json': { dependencies: { next: '16', react: '19' } },
    'tsconfig.json': { compilerOptions: { paths: { '@/*': ['./*'] } } },
    'app/layout.tsx': `import Nav from '@/components/Nav'; export default function L({ children }) { return <html><body><Nav />{children}</body></html>; }`,
    'components/Nav.tsx': `import Link from 'next/link'; export default function Nav() { return <nav><Link href="/">Home</Link></nav>; }`,
    'app/page.tsx': `import Link from 'next/link'; export default function P() { return <Link href="/people/ada">Ada</Link>; }`,
    'app/people/[id]/page.tsx': `import Link from 'next/link'; export default function P() { return <Link href={{ pathname: '/settings' }}>Settings</Link>; }`,
    'app/settings/page.tsx': `export default function P() { return <p>Settings</p>; }`,
  });
  const links = brief((await readFlowGraph(root)).links);
  assert.ok(links.includes('/ > /people/[id]: Ada'), links.join('\n'));
  assert.ok(links.some((l) => l.startsWith('/settings > /: Home')), links.join('\n'));
});

test('an address finds the page that says it best', () => {
  const routes = ['/events', '/events/new', '/events/[id]', '/shop/[...slug]'];
  assert.equal(matchRoute('/events/new', routes), '/events/new');
  assert.equal(matchRoute('/events/42', routes), '/events/[id]');
  assert.equal(matchRoute('/shop/a/b', routes), '/shop/[...slug]');
  assert.equal(matchRoute('/nowhere/at/all', routes), null);
});

const graph = {
  routes: ['/', '/events', '/events/[id]', '/admin'],
  links: [
    { from: '/', to: '/events', label: 'Events', how: 'link', file: 'a' },
    { from: '/events', to: '/events/[id]', label: 'Open', how: 'link', file: 'b' },
  ],
  unread: [],
};

test('the way between two pages, and how far each is from the start', () => {
  assert.deepEqual(pathBetween(graph, '/', '/events/[id]').map((l) => l.to), ['/events', '/events/[id]']);
  assert.equal(pathBetween(graph, '/events/[id]', '/'), null);
  const far = depths(graph);
  const at = (route) => (far instanceof Map ? far.get(route) : far[route]);
  assert.equal(at('/'), 0);
  assert.equal(at('/events/[id]'), 2);
});

test('a designed flow is held against what the code does', () => {
  const step = (n, route, more = {}) => ({ id: `n${n}`, name: `Step ${n}`, step: n, ...(route ? { route } : {}), ...more });
  const { steps, moves } = checkFlow({ nodes: [step(1, '/'), step(2, '/events'), step(3, '/events/42'), step(4, '/events/:id'), step(5, '/venues'), step(6, '/admin'), step(7, '/events'), step(8), { id: 'x', name: 'not a frame' }] }, graph);
  assert.deepEqual(steps.map((s) => s.exists), [true, true, true, true, false, true, true, null]);
  assert.equal(steps[2].route, '/events/[id]');
  assert.deepEqual(moves.map((m) => m.found), ['link', 'link', 'same', 'new', 'new', 'none', 'unknown']);
  assert.equal(moves[0].link.label, 'Events');
  assert.equal(checkFlow({ nodes: [step(1, '/'), step(2, '/events/1')] }, graph).moves[0].found, 'around');
});

test('a line of many parts in a template is read in no time', async () => {
  const root = await app({
    'package.json': { dependencies: { 'react-router-dom': '7' } },
    'src/App.tsx': "import { Route, Link } from 'react-router-dom';\nexport const A = () => <><Route path=\"/\" element={<A />} /><Link to={`" + '${a}'.repeat(60) + "\n ${ {` } /></>;\n",
  });
  const start = performance.now();
  await readFlowGraph(root);
  assert.ok(performance.now() - start < 1500);
});
