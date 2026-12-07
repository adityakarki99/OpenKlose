import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { scanComponents } from '../server/scanner.js';
import { inspectComponentReuse } from '../lib/componentReuse.js';

const component = (name, file, isDefaultExport = false, isNamedExport = !isDefaultExport) => ({
  name, file, importPath: file.replace(/\.(?:tsx|jsx)$/, ''), isDefaultExport, isNamedExport, line: 3,
});
const index = [
  component('Button', 'src/ui/button.tsx'),
  component('Badge', 'src/ui/badge/index.tsx', true),
  component('Select', 'src/ui/select.tsx'),
  component('Checkbox', 'src/ui/checkbox.tsx'),
  component('Radio', 'src/ui/radio.tsx'),
];

test('verifies only direct JSX uses of indexed imports, including named aliases, defaults and namespaces', () => {
  const code = `
import { Button as Save, Unused } from './src/ui/button';
import Status from './src/ui/badge';
import * as Dropdown from './src/ui/select.tsx';
export default () => <><Save/><Save/><Status/><Dropdown.Select/></>;`;
  assert.deepEqual(inspectComponentReuse(code, index).map(({ kind, tag, file, count }) => ({ kind, tag, file, count })), [
    { kind: 'reused', tag: 'Save', file: 'src/ui/button.tsx', count: 2 },
    { kind: 'reused', tag: 'Status', file: 'src/ui/badge/index.tsx', count: 1 },
    { kind: 'reused', tag: 'Dropdown.Select', file: 'src/ui/select.tsx', count: 1 },
  ]);
});

test('distinguishes local definitions and native suggestions from shadowed imports', () => {
  const code = `
import { Button } from './src/ui/button';
const Custom = () => <span />;
function Outer({ Button }: { Button: React.ComponentType }) {
  return <><Button/><button/><Custom/><input type="radio"/><input type="checkbox"/></>;
}
export default () => <><Outer Button={Button}/><Button/></>;`;
  const byTag = inspectComponentReuse(code, index);
  assert.deepEqual(byTag.filter((row) => row.kind === 'review').map(({ tag, candidates }) => [tag, candidates.map(({ name }) => name)]),
    [['Button', ['Button']], ['button', ['Button']], ['input', ['Radio']], ['input', ['Checkbox']]]);
  assert.deepEqual(byTag.filter((row) => row.kind === 'local').map(({ tag }) => tag), ['Custom', 'Outer']);
  assert.deepEqual(byTag.filter((row) => row.kind === 'reused').map(({ tag }) => tag), ['Button']);
});

test('does not match imports by name alone, use comments or strings, or report unused imports', () => {
  const code = `
import { Button } from '@/src/ui/button';
import { Button as ThirdPartyButton } from 'elsewhere';
import { Button as Missing } from './other/path';
import { Button as Traversal } from './../src/ui/button';
import { Button as Unused } from './src/ui/button';
// <Unused/>
const documentation = "<Unused/>";
export default () => <section><Button/><ThirdPartyButton/><Missing/><Traversal/></section>;`;
  const report = inspectComponentReuse(code, index);
  assert.deepEqual(report.map((row) => row.tag), ['Button', 'ThirdPartyButton', 'Missing', 'Traversal']);
  assert.ok(report.every((row) => row.kind === 'unverified'));
});

test('ambiguous extensionless paths remain unverified', () => {
  const code = "import { Button } from './src/ui/button'; export default () => <Button/>;";
  assert.equal(inspectComponentReuse(code, [...index, component('Button', 'src/ui/button/index.tsx')])[0].kind, 'unverified');
});

test('invalid code fails rather than showing an empty report', () => {
  assert.throws(() => inspectComponentReuse('export default () => <Button', index));
  assert.deepEqual(inspectComponentReuse('export default () => <section>Hello</section>;', index), []);
});

test('only verifies exports the scanner actually found, including files with both exports', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'klose-component-reuse-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, 'src'));
  for (const [file, source] of Object.entries({
    'default.tsx': 'export default function Button() { return <button/>; }',
    'named.tsx': 'export function Button() { return <button/>; }',
    'both.tsx': 'export function Button() { return <button/>; }\nexport default Button;',
  })) await writeFile(path.join(root, 'src', file), source);
  const { components } = await scanComponents(root);

  const code = `
import OnlyDefault, { Button as WrongNamed } from './src/default';
import WrongDefault, { Button as OnlyNamed } from './src/named';
import BothDefault, { Button as BothNamed } from './src/both';
export default () => <><OnlyDefault/><WrongNamed/><WrongDefault/><OnlyNamed/><BothDefault/><BothNamed/></>;`;
  assert.deepEqual(inspectComponentReuse(code, components).map(({ tag, kind }) => [tag, kind]), [
    ['OnlyDefault', 'reused'], ['WrongNamed', 'unverified'],
    ['WrongDefault', 'unverified'], ['OnlyNamed', 'reused'],
    ['BothDefault', 'reused'], ['BothNamed', 'reused'],
  ]);
});

test('matches both explicit and extensionless imports of dotted JSX and TSX files', () => {
  const code = `
import { Button as Client } from './src/Button.client';
import { Button as ExplicitClient } from './src/Button.client.tsx';
import { Button as Native } from './src/Button.native';
import { Button as ExplicitNative } from './src/Button.native.jsx';
export default () => <><Client/><ExplicitClient/><Native/><ExplicitNative/></>;`;
  const components = [
    component('Button', 'src/Button.client.tsx'),
    component('Button', 'src/Button.native.jsx'),
  ];
  assert.deepEqual(inspectComponentReuse(code, components).map(({ kind, file }) => [kind, file]), [
    ['reused', 'src/Button.client.tsx'], ['reused', 'src/Button.client.tsx'],
    ['reused', 'src/Button.native.jsx'], ['reused', 'src/Button.native.jsx'],
  ]);
});

test('an export match never disambiguates a file from a directory index', () => {
  const code = `
import { Button } from './src/ui/control';
import { Button as Explicit } from './src/ui/control/index.tsx';
export default () => <><Button/><Explicit/></>;`;
  const components = [
    component('Icon', 'src/ui/control.tsx'),
    component('Button', 'src/ui/control/index.tsx'),
  ];
  assert.deepEqual(inspectComponentReuse(code, components).map(({ kind }) => kind), ['unverified', 'reused']);
});
