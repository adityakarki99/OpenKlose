import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { scanComponents, filterComponents, readComponentSource } from '../server/scanner.js';

async function withTempRepo(files, fn) {
  const cwd = await mkdtemp(path.join(os.tmpdir(), 'klose-scanner-test-'));
  try {
    for (const [rel, content] of Object.entries(files)) {
      const full = path.join(cwd, rel);
      await mkdir(path.dirname(full), { recursive: true });
      await writeFile(full, content, 'utf-8');
    }
    await fn(cwd);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

const BUTTON_SOURCE = `import React from 'react';

interface ButtonProps {
  label: string;
  onClick?: () => void;
  variant?: 'primary' | 'secondary';
}

/** Primary action button. */
export function Button({ label, onClick, variant = 'primary' }: ButtonProps) {
  return <button className={\`btn btn-\${variant}\`} onClick={onClick}>{label}</button>;
}
`;

const PROP_CASES = [
  ['property names matching Object members', 'interface ButtonProps { constructor: string; toString?: string }', [
    { name: 'constructor', optional: false, type: 'string' }, { name: 'toString', optional: true, type: 'string' },
  ]],
  ['single-line interface', 'interface ButtonProps { label?: string; disabled?: boolean }', [
    { name: 'label', optional: true, type: 'string' }, { name: 'disabled', optional: true, type: 'boolean' },
  ]],
  ['single-line alias with comma separators', 'type ButtonProps = { label: string, disabled?: boolean };', [
    { name: 'label', optional: false, type: 'string' }, { name: 'disabled', optional: true, type: 'boolean' },
  ]],
  ['nested object, callback, tuple and generic', 'interface ButtonProps { options: { color: string; size: number }; onChange?: (a: string, b: number) => void; entries: Record<string, [number, boolean]>; disabled: boolean; }', [
    { name: 'options', optional: false, type: '{ color: string; size: number }' },
    { name: 'onChange', optional: true, type: '(a: string, b: number) => void' },
    { name: 'entries', optional: false, type: 'Record<string, [number, boolean]>' },
    { name: 'disabled', optional: false, type: 'boolean' },
  ]],
  ['comments and literal punctuation', 'interface ButtonProps { /* ignore }; fake: string */ label: "a;b,}"; // ignore fake: number\n readonly disabled?: boolean; }', [
    { name: 'label', optional: false, type: '"a;b,}"' }, { name: 'disabled', optional: true, type: 'boolean' },
  ]],
  ['semicolon-free members and multiline union', 'interface ButtonProps {\nlabel:\n  string\n  | number\ndisabled?: boolean\n}', [
    { name: 'label', optional: false, type: 'string | number' }, { name: 'disabled', optional: true, type: 'boolean' },
  ]],
  ['indented closing brace and inheritance', 'interface ButtonProps extends BaseProps {\n readonly label: string;\n  }', [
    { name: 'label', optional: false, type: 'string' },
  ]],
  ['declaration decoys in comments and strings', '// interface ButtonProps { wrong: boolean }\nconst text = "interface ButtonProps { fake: string }";\ninterface ButtonProps { label: string }', [
    { name: 'label', optional: false, type: 'string' },
  ]],
  ['adjacent unrelated declaration', 'interface ButtonProps { label: string }\ninterface OtherProps { wrong: boolean }', [
    { name: 'label', optional: false, type: 'string' },
  ]],
  ['escaped literal delimiters', String.raw`type ButtonProps = { label: 'it\'s;ok}'; disabled?: boolean }`, [
    { name: 'label', optional: false, type: String.raw`'it\'s;ok}'` }, { name: 'disabled', optional: true, type: 'boolean' },
  ]],
];

for (const [description, declaration, expected] of PROP_CASES) {
  test(`prop extraction: ${description}`, async () => {
    await withTempRepo({ 'Button.tsx': `${declaration}\nexport function Button() { return <button />; }` }, async (cwd) => {
      const { components } = await scanComponents(cwd, { force: true });
      assert.deepEqual(components[0].props, expected);
    });
  });
}

test('prop extraction remains capped at 16 direct props', async () => {
  const declaration = `type ButtonProps = { ${Array.from({ length: 20 }, (_, i) => `prop${i}: string;`).join(' ')} };`;
  await withTempRepo({ 'Button.tsx': `${declaration}\nexport function Button() { return <button />; }` }, async (cwd) => {
    const { components } = await scanComponents(cwd, { force: true });
    assert.equal(components[0].props.length, 16);
    assert.equal(components[0].props[15].name, 'prop15');
  });
});

test('scanComponents finds an exported function component with its doc comment and props', async () => {
  await withTempRepo({ 'src/components/Button.tsx': BUTTON_SOURCE }, async (cwd) => {
    const { components, repo } = await scanComponents(cwd, { force: true });
    assert.equal(repo.root, cwd);
    assert.equal(components.length, 1);

    const [button] = components;
    assert.equal(button.name, 'Button');
    assert.equal(button.file, path.join('src', 'components', 'Button.tsx'));
    assert.equal(button.description, 'Primary action button.');
    assert.equal(button.previewable, true);
    assert.deepEqual(
      button.props.map((p) => p.name),
      ['label', 'onClick', 'variant']
    );
  });
});

test('scanComponents ignores node_modules and non-component files', async () => {
  await withTempRepo(
    {
      'node_modules/some-lib/Fake.tsx': BUTTON_SOURCE,
      'src/utils.ts': 'export function add(a: number, b: number) { return a + b; }',
    },
    async (cwd) => {
      const { components } = await scanComponents(cwd, { force: true });
      assert.equal(components.length, 0);
    }
  );
});

test('scanComponents indexes a monorepo app folder named web, but not build output inside it', async () => {
  await withTempRepo(
    {
      'apps/web/src/components/Hero.tsx': "export function Hero() { return <section />; }\n",
      'web/components/Nav.tsx': "export function Nav() { return <nav />; }\n",
      'apps/web/dist/Bundled.jsx': "export function Bundled() { return <div />; }\n",
    },
    async (cwd) => {
      const data = await scanComponents(cwd, { force: true });
      assert.deepEqual(data.components.map((c) => c.name).sort(), ['Hero', 'Nav']);
    }
  );
});

test('filterComponents matches by name, file, or description (case-insensitive)', async () => {
  await withTempRepo({ 'src/components/Button.tsx': BUTTON_SOURCE }, async (cwd) => {
    const { components } = await scanComponents(cwd, { force: true });
    assert.equal(filterComponents(components, 'button').length, 1);
    assert.equal(filterComponents(components, 'BUTTON').length, 1);
    assert.equal(filterComponents(components, 'primary action').length, 1);
    assert.equal(filterComponents(components, 'nonexistent').length, 0);
  });
});

test('readComponentSource returns the file contents for a real in-repo file', async () => {
  await withTempRepo({ 'src/components/Button.tsx': BUTTON_SOURCE }, async (cwd) => {
    const result = await readComponentSource(cwd, 'src/components/Button.tsx');
    assert.equal(result.source, BUTTON_SOURCE);
  });
});

test('readComponentSource rejects a path that escapes the project root', async () => {
  await withTempRepo({ 'src/components/Button.tsx': BUTTON_SOURCE }, async (cwd) => {
    await assert.rejects(
      () => readComponentSource(cwd, '../../../../etc/passwd'),
      /escapes project root/
    );
  });
});

test('readComponentSource rejects non-source file extensions', async () => {
  await withTempRepo({ 'package.json': '{}' }, async (cwd) => {
    await assert.rejects(() => readComponentSource(cwd, 'package.json'), /Not a source file/);
  });
});

test('constants, contexts, stores and generated files are not components; what may render still is', async () => {
  const source = `import React, { createContext, forwardRef, memo } from 'react';
export const FILE_BAR_HEIGHT = 40;
export const DRAFT_PIN_ID = makeId();
export const Sizes: Record<string, () => number> = {
  sm: () => 1,
};
export const Tabs = ['a', 'b'];
export const Title = 'Hello';
export const Theme = createContext<string | null>(null);
export class StoreError extends Error {}
export const FAQ = () => <dl />;
export const Row: React.FC<{ onPick: (id: string) => void }> = ({ onPick }) => <li />;
export const Input = forwardRef<HTMLInputElement, { a: string }>((props, ref) => <input ref={ref} />);
export const Item =
  // memoised
  memo(function Item() { return <i />; });
export const Root = Dialog.Root;
export class Legacy extends React.Component<{ a: string }> { render() { return <b />; } }
export function QRCode() { return <svg />; }
`;
  const generated = '// generated by klose, do not edit (regenerate with `klose harness sync`)\nexport default function KlosePage() { return <p />; }\n';
  await withTempRepo({ 'src/all.tsx': source, 'klose.harness.tsx': generated }, async (cwd) => {
    const { components } = await scanComponents(cwd, { force: true });
    assert.deepEqual(components.map((c) => c.name).sort(), ['FAQ', 'Input', 'Item', 'Legacy', 'QRCode', 'Root', 'Row']);
  });
});

test('agent worktrees and nested repos are not part of the index', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'klose-scan-nested-'));
  try {
    const write = async (rel, name) => {
      await mkdir(path.dirname(path.join(root, rel)), { recursive: true });
      await writeFile(path.join(root, rel), `export function ${name}() {\n  return <div />;\n}\n`, 'utf-8');
    };
    await write('src/Button.tsx', 'Button');
    await write('.claude/worktrees/feature-x/src/Button.tsx', 'Button');
    await write('packages/other/src/Widget.tsx', 'Widget');
    await writeFile(path.join(root, 'packages', 'other', '.git'), 'gitdir: /elsewhere\n', 'utf-8');
    await write('packages/mine/src/Card.tsx', 'Card');
    const { components } = await scanComponents(root, { force: true });
    assert.deepEqual(components.map((c) => c.file).sort(), [path.join('packages', 'mine', 'src', 'Card.tsx'), path.join('src', 'Button.tsx')]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

// The shapes shadcn/ui's CLI writes today (function components) and wrote before (forwardRef).
const SHADCN_BUTTON = `import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

const buttonVariants = cva(
  "inline-flex items-center, justify-center [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary/90", // the usual one
        "outline-soft":
          "border bg-background",
      },
      size: { default: "h-9 px-4 has-[>svg]:px-3", sm: "h-8", 2: "h-10" },
      loading: { true: "opacity-50" },
    },
    defaultVariants: { variant: "default", size: "default" },
  }
)

/** Triggers an action. */
function Button({
  className,
  variant = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
  }) {
  const Comp = asChild ? Slot : "button"
  return <Comp className={cn(buttonVariants({ variant, className }))} {...props} />
}

export { Button, buttonVariants }
`;

test('shadcn/ui components, exported in a list at the end of the file, are indexed', async () => {
  await withTempRepo({
    'components/ui/button.tsx': SHADCN_BUTTON,
    'components/ui/dialog.tsx': `"use client"
import * as React from "react"
import * as DialogPrimitive from "@radix-ui/react-dialog"
const Dialog = DialogPrimitive.Root
const DialogContext = React.createContext(null)
const DEFAULT_WIDTH = 480
const DialogContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & { inset?: boolean; onClose?: (why: "esc" | "click") => void }
>(({ className, ...props }, ref) => <DialogPrimitive.Content ref={ref} {...props} />)
type DialogProps = { open: boolean }
export {
  Dialog,
  DialogContent, // the panel
  DialogContext,
  DEFAULT_WIDTH,
  DialogContent as DialogPanel,
  type DialogProps,
}
export type { DialogProps as Props }
`,
    'components/ui/badge.jsx': 'function Badge() { return <b /> }\nexport { Badge as default }\n',
    'components/ui/index.tsx': 'import { Button } from "./button"\nimport { Badge } from "./badge"\nexport { Dialog } from "./dialog"\nexport { Button, Badge }\nconst x = <i />\n',
  }, async (cwd) => {
    const { components } = await scanComponents(cwd, { force: true });
    assert.deepEqual(components.map((c) => c.id), [
      'components/ui/badge.jsx#Badge',
      'components/ui/button.tsx#Button',
      'components/ui/dialog.tsx#Dialog',
      'components/ui/dialog.tsx#DialogContent',
      'components/ui/dialog.tsx#DialogPanel',
    ]);
    const [badge, button, , content] = components;
    assert.deepEqual([badge.isDefaultExport, badge.isNamedExport], [true, false]);
    assert.deepEqual([button.isDefaultExport, button.isNamedExport], [false, true]);
    assert.equal(button.line, 24, 'where it is written, not where it is exported');
    assert.equal(button.description, 'Triggers an action.');
    assert.equal(button.previewable, false, '@/lib/utils does not resolve in the sandbox');
    assert.deepEqual(button.props, [
      { name: 'variant', optional: true, type: "'default' | 'outline-soft'" },
      { name: 'size', optional: true, type: "'default' | 'sm' | '2'" },
      { name: 'loading', optional: true, type: 'boolean' },
      { name: 'asChild', optional: true, type: 'boolean' },
    ]);
    assert.deepEqual(content.props, [
      { name: 'inset', optional: true, type: 'boolean' },
      { name: 'onClose', optional: true, type: '(why: "esc" | "click") => void' },
    ]);
  });
});

test('async server components are indexed', async () => {
  await withTempRepo({
    'app/Stats.tsx': 'export default async function Stats() { return <p /> }',
    'app/Feed.tsx': 'export async function Feed({ limit }: { limit?: number }) { return <p /> }',
  }, async (cwd) => {
    const { components } = await scanComponents(cwd, { force: true });
    assert.deepEqual(components.map((c) => [c.name, c.isDefaultExport, c.props.map((p) => p.name)]), [['Feed', false, ['limit']], ['Stats', true, []]]);
  });
});
