import { parse } from '@babel/parser';
import babelTraverse from '@babel/traverse';

const traverse = babelTraverse.default ?? babelTraverse;

const nativeAlternatives = new Map([
  ['button', ['Button', 'IconButton']],
  ['textarea', ['Textarea', 'TextArea']],
  ['select', ['Select']],
  ['a', ['Link']],
  ['dialog', ['Dialog', 'Modal']],
]);

function indexedPaths(component) {
  const base = component.importPath.replaceAll('\\', '/');
  return base.endsWith('/index') ? [base, base.slice(0, -6)] : [base];
}

function confirmedImport(specifier, exported, components) {
  // Klose sketch paths starting with ./ are interpreted from the repo root by
  // the harness. Don't infer app-specific aliases or chase re-exports.
  if (!specifier.startsWith('./')) return null;
  const parts = [];
  for (const part of specifier.slice(2).split('/')) {
    if (part === '.' || part === '') continue;
    if (part === '..') {
      if (!parts.length) return null;
      parts.pop();
    } else parts.push(part);
  }
  const path = parts.join('/');
  // A dotted basename (Button.client) isn't an explicit JSX/TSX extension.
  const explicitExtension = /\.(?:tsx|jsx)$/.test(path);
  const fileOf = (component) => component.file.replaceAll('\\', '/');
  const atPath = components.filter((component) => (
    explicitExtension ? fileOf(component) === path : indexedPaths(component).includes(path)
  ));
  // Resolve the module before matching the export. An export name can't tell
  // us which module wins when both a file and directory index match the path.
  if (new Set(atPath.map(fileOf)).size !== 1) return null;
  const matches = atPath.filter((component) => (
    exported === 'default' ? component.isDefaultExport : component.name === exported && component.isNamedExport === true
  ));
  return matches.length === 1 ? matches[0] : null;
}

/** Direct JSX uses in the saved sketch. No execution, runtime, or visual inference. */
export function inspectComponentReuse(code, components) {
  const ast = parse(code, { sourceType: 'module', plugins: ['jsx', 'typescript', 'decorators-legacy'] });
  const rows = new Map();
  const add = (entry) => {
    const key = JSON.stringify([entry.kind, entry.tag, entry.source, entry.file, entry.candidates?.map(({ file, name }) => [file, name])]);
    const previous = rows.get(key);
    if (previous) previous.count++;
    else rows.set(key, { ...entry, count: 1 });
  };
  traverse(ast, {
    JSXOpeningElement(path) {
      const { name, loc } = path.node;
      if (name.type !== 'JSXIdentifier' && name.type !== 'JSXMemberExpression') return;
      if (name.type === 'JSXMemberExpression' && name.object.type !== 'JSXIdentifier') return;
      const local = name.type === 'JSXIdentifier' ? name.name : name.object.name;
      const member = name.type === 'JSXMemberExpression' ? name.property.name : null;
      const tag = member ? local + '.' + member : local;
      const line = loc?.start.line;
      if (!member && /^[a-z]/.test(local)) {
        const names = local === 'input'
          ? (() => {
              const value = path.node.attributes.find((attr) => attr.type === 'JSXAttribute' && attr.name.name === 'type')?.value;
              return value?.type === 'StringLiteral' && value.value === 'checkbox' ? ['Checkbox']
                : value?.type === 'StringLiteral' && value.value === 'radio' ? ['Radio', 'RadioGroup']
                : ['Input', 'TextInput', 'TextField'];
            })()
          : nativeAlternatives.get(local) ?? [];
        const candidates = matchingNames(names, components);
        if (candidates.length) add({ kind: 'review', tag, line, source: 'Inline HTML', candidates });
        return;
      }

      const binding = path.scope.getBinding(local)?.path;
      const alias = binding?.node;
      const declaration = binding?.parentPath?.node;
      if (declaration?.type === 'ImportDeclaration'
        && declaration.importKind !== 'type' && alias.importKind !== 'type') {
        const exported = alias.type === 'ImportDefaultSpecifier' && !member ? 'default'
          : alias.type === 'ImportSpecifier' && !member ? alias.imported.name ?? alias.imported.value
          : alias.type === 'ImportNamespaceSpecifier' ? member : null;
        const source = declaration.source.value;
        const matched = exported ? confirmedImport(source, exported, components) : null;
        if (matched) add({ kind: 'reused', tag, line, source, name: matched.name, file: matched.file, sourceLine: matched.line });
        else add({ kind: 'unverified', tag, line, source });
        return;
      }

      const candidates = matchingNames([member ?? local], components);
      if (binding) {
        add({ kind: candidates.length ? 'review' : 'local', tag, line, source: 'Defined in the sketch', candidates });
      } else {
        add({ kind: 'unverified', tag, line, source: 'No direct import found' });
      }
    },
  });
  return [...rows.values()];
}

function matchingNames(names, components) {
  const lowered = new Set(names.map((name) => name.toLowerCase()));
  return components.filter(({ name }) => lowered.has(name.toLowerCase()))
    .map(({ name, file, line }) => ({ name, file, line }));
}
