import { posix as path } from 'node:path';
import ts from 'typescript';
import { memberName, parseSource } from '../generation/edit';
import { REGISTRIES, type RegistrySlot, type RegistrySpec } from '../layout/layout';
import type { MigrationIssue } from './model';
import { moduleResolver } from './rewrite';

type Resolve = ReturnType<typeof moduleResolver>;
type Warn = (node: ts.Node, reason: string) => void;
interface Edit {
  start: number;
  end: number;
  value: string;
}
interface Binding {
  node: ts.ImportSpecifier;
  specifier: string;
  target?: string;
  imported: string;
}
interface Item {
  node: ts.Expression;
  refs: Binding[];
}
interface Plan {
  updates: Map<string, string>;
  issues: MigrationIssue[];
}

const roles = Object.values(REGISTRIES);
const legacyNames = new Map<string, string>([
  [REGISTRIES.queryHandlers.folder, 'Queries'],
  [REGISTRIES.domainServices.folder, 'Services'],
  [REGISTRIES.repositories.folder, 'Repositories'],
]);

function parse(file: string, text: string): ts.SourceFile | undefined {
  try {
    return parseSource(text, file);
  } catch (error) {
    // Do not echo compiler diagnostics containing arbitrary project source.
    if (error instanceof Error && error.message.startsWith('Cannot edit invalid TypeScript'))
      return undefined;
    throw error;
  }
}

function replace(node: ts.Node, value: string): Edit {
  return { start: node.getStart(), end: node.end, value };
}

function apply(text: string, edits: Edit[]): string {
  for (const { start, end, value } of edits.sort((a, b) => b.start - a.start || b.end - a.end)) {
    text = text.slice(0, start) + value + text.slice(end);
  }
  return text;
}

function imports(source: ts.SourceFile, resolve: Resolve): Map<string, Binding> {
  const result = new Map<string, Binding>();
  for (const statement of source.statements) {
    if (
      !ts.isImportDeclaration(statement) ||
      !ts.isStringLiteral(statement.moduleSpecifier) ||
      statement.importClause?.isTypeOnly === true ||
      statement.attributes !== undefined
    )
      continue;
    const list = statement.importClause?.namedBindings;
    if (list === undefined || !ts.isNamedImports(list)) continue;
    const specifier = statement.moduleSpecifier.text;
    const target = resolve(source.fileName, specifier);
    for (const node of list.elements) {
      if (!node.isTypeOnly)
        result.set(node.name.text, {
          node,
          specifier,
          target,
          imported: (node.propertyName ?? node.name).text,
        });
    }
  }
  return result;
}

/** Count conservatively: a reference outside the extracted expressions keeps its import. */
function identifiers(source: ts.SourceFile): Map<string, ts.Identifier[]> {
  const uses = new Map<string, ts.Identifier[]>();
  function visit(node: ts.Node): void {
    if (ts.isIdentifier(node)) {
      const list = uses.get(node.text) ?? [];
      list.push(node);
      uses.set(node.text, list);
    } else ts.forEachChild(node, visit);
  }
  visit(source);
  return uses;
}

function fromPackage(
  expr: ts.Expression,
  bindings: Map<string, Binding>,
  pkg: string,
  name: string,
): boolean {
  if (!ts.isIdentifier(expr)) return false;
  const binding = bindings.get(expr.text);
  return binding?.specifier === pkg && binding.imported === name;
}

function nestModules(
  source: ts.SourceFile,
  bindings: Map<string, Binding>,
): { name: string; call: ts.CallExpression }[] {
  const found: { name: string; call: ts.CallExpression }[] = [];
  for (const node of source.statements) {
    if (!ts.isClassDeclaration(node) || node.name === undefined) continue;
    const flags = ts.getCombinedModifierFlags(node);
    if ((flags & ts.ModifierFlags.Export) === 0 || (flags & ts.ModifierFlags.Default) !== 0)
      continue;
    for (const decorator of ts.getDecorators(node) ?? []) {
      const call = decorator.expression;
      if (
        ts.isCallExpression(call) &&
        fromPackage(call.expression, bindings, '@nestjs/common', 'Module')
      ) {
        found.push({ name: node.name.text, call });
      }
    }
  }
  return found;
}

function registrationArrays(
  call: ts.CallExpression,
  bindings: Map<string, Binding>,
  warn: Warn,
): [RegistrySlot, ts.ArrayLiteralExpression][] {
  const metadata = call.arguments[0];
  if (metadata === undefined || !ts.isObjectLiteralExpression(metadata)) {
    warn(call, 'Dynamic module metadata kept in place. Check its role registries.');
    return [];
  }
  const result: [RegistrySlot, ts.ArrayLiteralExpression][] = [];
  const keys = metadata.properties.map(memberName);
  for (const [index, member] of metadata.properties.entries()) {
    const key = keys[index];
    if (key === undefined) {
      warn(member, 'Dynamic module member kept in place. Check its registrations.');
      continue;
    }
    if (key !== 'controllers' && key !== 'providers' && key !== 'imports') continue;
    // A later spread can disable a whole array. Only the final, unambiguous
    // definition of each metadata field is evidence of its actual contents.
    if (keys.lastIndexOf(undefined) > index || keys.indexOf(key) !== keys.lastIndexOf(key)) {
      warn(
        member,
        'Possibly overridden module array kept in place. Check the effective registrations.',
      );
      continue;
    }
    if (!ts.isPropertyAssignment(member) || !ts.isArrayLiteralExpression(member.initializer)) {
      warn(member, 'Custom module array kept in place. Check its registrations.');
      continue;
    }
    if (key !== 'imports') {
      result.push([key, member.initializer]);
      continue;
    }
    for (const entry of member.initializer.elements) {
      if (
        !ts.isCallExpression(entry) ||
        !ts.isPropertyAccessExpression(entry.expression) ||
        entry.expression.name.text !== 'forFeature' ||
        !fromPackage(entry.expression.expression, bindings, '@nestjs/typeorm', 'TypeOrmModule')
      )
        continue;
      const entities = entry.arguments[0];
      if (entities !== undefined && ts.isArrayLiteralExpression(entities))
        result.push(['orm-entities', entities]);
      else warn(entry, 'Custom TypeORM entity list kept in place. Check its registry.');
    }
  }
  return result;
}

/** Only immutable-looking class references and simple token pairs can cross the file boundary.
 * A factory, a scoped binding, or a local token may depend on the original lexical context. */
function references(
  node: ts.Expression,
  slot: RegistrySlot,
  bindings: Map<string, Binding>,
): Binding[] {
  if (ts.isIdentifier(node)) {
    const binding = bindings.get(node.text);
    return binding === undefined ? [] : [binding];
  }
  if (slot !== 'providers' || !ts.isObjectLiteralExpression(node) || node.properties.length !== 2)
    return [];
  let token: ts.Expression | undefined;
  let implementation: Binding | undefined;
  for (const prop of node.properties) {
    if (!ts.isPropertyAssignment(prop) || !ts.isIdentifier(prop.name)) return [];
    if (prop.name.text === 'provide') token = prop.initializer;
    if (
      (prop.name.text === 'useClass' || prop.name.text === 'useExisting') &&
      ts.isIdentifier(prop.initializer)
    ) {
      implementation = bindings.get(prop.initializer.text);
    }
  }
  if (implementation === undefined || token === undefined) return [];
  if (ts.isStringLiteral(token)) return [implementation];
  const port = ts.isIdentifier(token) ? bindings.get(token.text) : undefined;
  return port === undefined ? [] : [implementation, port];
}

/** Keep old named imports working, including callers outside the migration's source tree. */
function renameLegacyIndex(
  text: string,
  file: string,
  old: string,
  name: string,
): string | undefined {
  const source = parse(file, text);
  if (source === undefined) return undefined;
  const names = identifiers(source);
  if (names.has(name) || names.get(old)?.length !== 1) return undefined;
  for (const statement of source.statements) {
    if (
      !ts.isVariableStatement(statement) ||
      (statement.declarationList.flags & ts.NodeFlags.Const) === 0 ||
      !statement.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword)
    )
      continue;
    for (const decl of statement.declarationList.declarations) {
      if (
        ts.isIdentifier(decl.name) &&
        decl.name.text === old &&
        decl.initializer !== undefined &&
        ts.isArrayLiteralExpression(decl.initializer)
      ) {
        const newline = text.includes('\r\n') ? '\r\n' : '\n';
        const updated = apply(text, [replace(decl.name, name)]).trimEnd();
        return `${updated}${newline}export { ${name} as ${old} };${newline}`;
      }
    }
  }
  return undefined;
}

function registryText(
  items: Item[],
  index: string,
  role: RegistrySpec,
  source: ts.SourceFile,
  resolve: Resolve,
): string | undefined {
  const specs = new Map<string, string[]>();
  const refs = [...new Set(items.flatMap((item) => item.refs))].sort(
    (a, b) => a.node.pos - b.node.pos,
  );
  const firstImport = refs[0]?.node;
  const lastImport = refs[refs.length - 1]?.node;
  if (!firstImport || !lastImport) return undefined;
  // Moving a value across a side-effect-only import or executable statement can
  // run its decorators before application setup.
  if (
    source.statements.some(
      (stmt) =>
        stmt.pos > firstImport.pos &&
        stmt.end < lastImport.end &&
        (!ts.isImportDeclaration(stmt) || stmt.importClause === undefined),
    )
  )
    return undefined;
  for (const ref of refs) {
    const declaration = ref.node.parent.parent.parent;
    if (
      /\/\/|\/\*/.test(declaration.getText()) ||
      ref.node.name.text === role.arrayName ||
      ref.target === index ||
      ref.target === source.fileName ||
      ref.target === path.join(path.dirname(source.fileName), 'index.ts')
    )
      return undefined;
    let spec = ref.specifier;
    if (spec.startsWith('.')) {
      const local = path.relative(
        path.dirname(index),
        path.join(path.dirname(source.fileName), spec),
      );
      spec = local.startsWith('../') ? local : './' + local;
    }
    if ((ref.target === undefined && spec.startsWith('.')) || resolve(index, spec) !== ref.target)
      return undefined;
    const members = specs.get(spec) ?? [];
    members.push(ref.node.getText());
    specs.set(spec, members);
  }
  const imports = [...specs].map(
    ([spec, members]) => `import { ${members.join(', ')} } from ${JSON.stringify(spec)};`,
  );
  const first = items[0];
  const last = items[items.length - 1];
  if (first === undefined || last === undefined) return undefined;
  const original = source.text.slice(first.node.getStart(), last.node.end);
  const newline = source.text.includes('\r\n') ? '\r\n' : '\n';
  const body = /\/\/|\/\*/.test(original)
    ? original
    : items.map((item) => item.node.getText()).join(',' + newline + '  ');
  return [...imports, '', `export const ${role.arrayName} = [`, `  ${body},`, '];', ''].join(
    newline,
  );
}

function pruneImports(
  moved: Set<Binding>,
  names: Map<string, ts.Identifier[]>,
  edits: Edit[],
): void {
  const toRemove = new Set<ts.ImportSpecifier>();
  const lists = new Set<ts.NamedImports>();
  for (const { node } of moved) {
    const refs = names.get(node.name.text) ?? [];
    if (
      refs.every(
        (ref) =>
          ref === node.name ||
          edits.some((edit) => edit.start <= ref.getStart() && edit.end >= ref.end),
      )
    ) {
      toRemove.add(node);
      lists.add(node.parent);
    }
  }
  for (const list of lists) {
    const first = list.elements[0];
    const kept = list.elements.find((node) => !toRemove.has(node));
    if (first !== undefined && kept !== undefined) {
      // Delete only the removed spans. Other members may be renamed in the same plan.
      if (first !== kept) edits.push({ start: first.getStart(), end: kept.getStart(), value: '' });
      let previous = kept;
      for (const member of list.elements) {
        if (member.end <= kept.end) continue;
        if (toRemove.has(member)) edits.push({ start: previous.end, end: member.end, value: '' });
        previous = member;
      }
    } else if (list.parent.name !== undefined) {
      edits.push(replace(list.parent, list.parent.name.getText()));
    } else {
      const statement = list.parent.parent;
      const trailing = /^[ \t]*\r?\n/.exec(statement.getSourceFile().text.slice(statement.end));
      edits.push({
        start: statement.getStart(),
        end: statement.end + (trailing?.[0].length ?? 0),
        value: '',
      });
    }
  }
}

function wire(
  source: ts.SourceFile,
  call: ts.CallExpression,
  bindings: Map<string, Binding>,
  files: ReadonlyMap<string, string>,
  resolve: Resolve,
  plan: Plan,
  warn: Warn,
  extension: string,
): void {
  const root = path.dirname(source.fileName);
  const names = identifiers(source);
  const edits: Edit[] = [];
  const groups = new Map<RegistrySpec, Item[]>();
  const moved = new Set<Binding>();

  const arrays = registrationArrays(call, bindings, warn);
  const processed = new Set<Binding>();
  function upgradeSpread(slot: RegistrySlot, node: ts.SpreadElement, localName: string): void {
    const binding = bindings.get(localName);
    const role = roles.find(
      (r) => r.slot === slot && binding?.target === path.join(root, r.folder, 'index.ts'),
    );
    if (binding === undefined || binding.target === undefined || role === undefined) {
      warn(node, 'Custom spread kept in place. Check the registration array.');
      return;
    }
    if (binding.imported === role.arrayName || processed.has(binding)) return;
    processed.add(binding);
    const old = legacyNames.get(role.folder);
    const content = files.get(binding.target);
    const renamed =
      old === binding.imported && content !== undefined
        ? renameLegacyIndex(content, binding.target, old, role.arrayName)
        : undefined;
    if (renamed === undefined || names.has(role.arrayName)) {
      warn(
        node,
        'Custom role registry kept in place. Check its name and wiring before generating new items.',
      );
      return;
    }
    const id = binding.node;
    const uses = names.get(binding.imported) ?? [];
    if (id.propertyName !== undefined) edits.push(replace(id.propertyName, role.arrayName));
    else if (uses.every((ref) => ref === id.name || ts.isSpreadElement(ref.parent))) {
      for (const ref of uses) edits.push(replace(ref, role.arrayName));
    } else edits.push(replace(id, role.arrayName + ' as ' + id.name.text));
    plan.updates.set(binding.target, renamed);
  }

  for (const [slot, array] of arrays) {
    for (const node of array.elements) {
      if (ts.isSpreadElement(node) && ts.isIdentifier(node.expression)) {
        upgradeSpread(slot, node, node.expression.text);
        continue;
      }
      const refs = references(node, slot, bindings);
      const target = refs[0]?.target;
      if (target !== undefined && path.basename(target) === 'index.ts') {
        warn(
          node,
          'Registration through an existing barrel kept in place. Check the role exports.',
        );
        continue;
      }
      const role =
        target === undefined
          ? undefined
          : roles.find(
              (r) => r.slot === slot && target.startsWith(path.join(root, r.folder) + '/'),
            );
      if (role === undefined) {
        warn(node, 'Custom or external registration kept in place. Check its role and binding.');
        continue;
      }
      const group = groups.get(role) ?? [];
      group.push({ node, refs });
      groups.set(role, group);
    }
  }

  for (const [role, items] of groups) {
    const first = items[0]?.node;
    const last = items[items.length - 1]?.node;
    if (first === undefined || last === undefined || !ts.isArrayLiteralExpression(first.parent))
      continue;
    const elements = first.parent.elements;
    if (
      last.parent !== first.parent ||
      elements.indexOf(last) - elements.indexOf(first) !== items.length - 1
    ) {
      warn(first, 'Separated registrations kept in place to preserve order and module scope.');
      continue;
    }
    const index = path.join(root, role.folder, 'index.ts');
    const spec = './' + role.folder + (extension === '' ? '' : '/index' + extension);
    const existing = resolve(source.fileName, spec);
    if (
      names.has(role.arrayName) ||
      (files.get(index)?.trim() ?? '') !== '' ||
      (existing !== undefined && existing !== index)
    ) {
      warn(
        first,
        'Existing barrel or name collision. Kept registrations inline to preserve the current registry.',
      );
      continue;
    }
    const text = registryText(items, index, role, source, resolve);
    if (text === undefined) {
      warn(first, 'Could not relocate imports safely. Registrations kept in place.');
      continue;
    }
    plan.updates.set(index, text);
    let start = source.end;
    for (const item of items)
      for (const ref of item.refs) {
        moved.add(ref);
        start = Math.min(start, ref.node.parent.parent.parent.getStart());
      }
    const newline = source.text.includes('\r\n') ? '\r\n' : '\n';
    edits.push({
      start,
      end: start,
      value: `import { ${role.arrayName} } from ${JSON.stringify(spec)};${newline}`,
    });
    edits.push({ start: first.getStart(), end: last.end, value: '...' + role.arrayName });
  }
  pruneImports(moved, names, edits);
  if (edits.length > 0) plan.updates.set(source.fileName, apply(source.text, edits));
}

function door(
  file: string,
  name: string,
  files: ReadonlyMap<string, string>,
  plan: Plan,
  extension: string,
): void {
  const root = path.dirname(file);
  const index = path.join(root, 'index.ts');
  const contracts = path.join(root, 'contracts/index.ts');
  if (files.has(path.join(root, 'contracts.ts'))) {
    plan.issues.push({
      file,
      severity: 'warning',
      reason: 'A contracts file shadows the contracts directory. Check the module entry point.',
    });
    return;
  }
  if (!files.has(contracts)) plan.updates.set(contracts, 'export {};\n');
  const modulePath = './' + path.basename(file, '.ts') + extension;
  const contractsPath = extension === '' ? './contracts' : './contracts/index' + extension;
  const existing = files.get(index);
  if (existing === undefined) {
    plan.updates.set(
      index,
      `export { ${name} } from ${JSON.stringify(modulePath)};\nexport * from ${JSON.stringify(contractsPath)};\n`,
    );
    return;
  }
  const source = parse(index, existing);
  const exported = source?.statements.filter(ts.isExportDeclaration) ?? [];
  if (
    exported.length !== 2 ||
    source?.statements.length !== 2 ||
    !exported.some(
      (node) =>
        node.moduleSpecifier !== undefined &&
        ts.isStringLiteral(node.moduleSpecifier) &&
        node.moduleSpecifier.text === modulePath &&
        node.exportClause !== undefined &&
        ts.isNamedExports(node.exportClause) &&
        node.exportClause.elements.length === 1 &&
        node.exportClause.elements[0]?.name.text === name,
    ) ||
    !exported.some(
      (node) =>
        node.moduleSpecifier !== undefined &&
        ts.isStringLiteral(node.moduleSpecifier) &&
        node.moduleSpecifier.text === contractsPath &&
        node.exportClause === undefined,
    )
  ) {
    plan.issues.push({
      file: index,
      severity: 'warning',
      reason: 'Existing module barrel preserved. Check the module and public contract exports.',
    });
  }
}

/** Only Nest metadata determines membership. Files present on disk are never registered by convention. */
export function planRegistries(files: ReadonlyMap<string, string>, modulesRoot: string): Plan {
  const plan: Plan = { updates: new Map(), issues: [] };
  const resolve = moduleResolver('/', files);
  const candidates = new Map<string, string[]>();
  const modules = path.normalize(modulesRoot).replace(/\/$/, '');
  for (const file of [...files.keys()].filter((f) => f.endsWith('.module.ts')).sort()) {
    const root = path.dirname(file);
    if (path.dirname(root) !== modules || root === modules) continue;
    const group = candidates.get(root) ?? [];
    group.push(file);
    candidates.set(root, group);
  }
  for (const [root, group] of candidates) {
    const primary = path.join(root, path.basename(root) + '.module.ts');
    for (const file of group) {
      if (group.length > 1 && file !== primary) {
        plan.issues.push({
          file,
          severity: 'warning',
          reason: 'Multiple module files. Kept secondary wiring separate.',
        });
        continue;
      }
      const source = parse(file, files.get(file) ?? '');
      if (source === undefined) {
        plan.issues.push({
          file,
          severity: 'error',
          reason: 'Invalid TypeScript in module file. Fix its syntax before migrating.',
        });
        continue;
      }
      const bindings = imports(source, resolve);
      const found = nestModules(source, bindings);
      const target = found[0];
      if (target === undefined || found.length !== 1) {
        plan.issues.push({
          file,
          severity: 'warning',
          reason: 'No unique named Nest module export. Check the module wiring manually.',
        });
        continue;
      }
      const warn: Warn = (node, reason) => {
        const line = source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
        plan.issues.push({ severity: 'warning', file, line, reason });
      };
      const extension =
        [...bindings.values()]
          .find((b) => /^\..*\.[jt]s$/.test(b.specifier))
          ?.specifier.slice(-3) ?? '';
      wire(source, target.call, bindings, files, resolve, plan, warn, extension);
      door(file, target.name, files, plan, extension);
    }
  }
  return plan;
}
