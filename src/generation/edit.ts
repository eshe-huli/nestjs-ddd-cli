import { posix } from 'node:path';
import ts from 'typescript';
import type { BarrelFileUpdate } from '../utils/file.utils';

type Bindings = ReadonlyMap<string, string>;
// A role folder's alias, or the configured aliases visible from AppModule.
type ImportRoot = string | ReadonlyMap<string, string>;
type List = ts.ArrayLiteralExpression | ts.ObjectLiteralExpression | ts.NamedImports;

function newline(text: string): string {
  return text.includes('\r\n') ? '\r\n' : '\n';
}

/** Parse just this text. Never resolve imports or load the project's compiler configuration. */
export function parseSource(text: string, fileName = 'input.ts'): ts.SourceFile {
  return parseFile(text, fileName).source;
}

function parseFile(
  text: string,
  fileName = 'input.ts',
): { source: ts.SourceFile; program: ts.Program } {
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true);
  const program = ts.createProgram(
    [source.fileName],
    { noLib: true, noResolve: true, types: [] },
    {
      getSourceFile: (file) => (file === source.fileName ? source : undefined),
      getDefaultLibFileName: () => '',
      writeFile: () => {},
      getCurrentDirectory: () => '',
      getDirectories: () => [],
      fileExists: (file) => file === source.fileName,
      readFile: () => undefined,
      getCanonicalFileName: (file) => file,
      useCaseSensitiveFileNames: () => true,
      getNewLine: () => '\n',
    },
  );
  const [error] = program.getSyntacticDiagnostics(source);
  if (error) {
    const { line, character } = source.getLineAndCharacterOfPosition(error.start);
    throw new Error(
      `Cannot edit invalid TypeScript at ${line + 1}:${character + 1}: ${ts.flattenDiagnosticMessageText(error.messageText, ' ')}`,
    );
  }
  return { source, program };
}

function unwrap(node: ts.Expression): ts.Expression {
  while (
    ts.isParenthesizedExpression(node) ||
    ts.isAssertionExpression(node) ||
    ts.isSatisfiesExpression(node)
  ) {
    node = node.expression;
  }
  return node;
}

/** Compare syntax, ignoring trivia and trailing commas but retaining literal values. */
function signature(node: ts.Node): string {
  if (ts.isExpression(node)) node = unwrap(node);
  if (ts.isStringLiteralLike(node)) return JSON.stringify(node.text);
  if (ts.isPropertyAssignment(node) && memberName(node) !== undefined) {
    return JSON.stringify(memberName(node)) + ':' + signature(node.initializer);
  }
  const children: string[] = [];
  node.forEachChild((child) => {
    children.push(signature(child));
  });
  if (
    ts.isObjectLiteralExpression(node) &&
    node.properties.length === 2 &&
    providerToken(node) &&
    node.properties.every(ts.isPropertyAssignment)
  ) {
    children.sort();
  }
  const typeOnly = (ts.isExportDeclaration(node) || ts.isExportSpecifier(node)) && node.isTypeOnly;
  return `${typeOnly ? 'type ' : ''}${node.kind}(${children.length ? children.join(',') : node.getText()})`;
}

function lineStart(text: string, position: number): number {
  return text.lastIndexOf('\n', position - 1) + 1;
}

/** Insert the comma at the last node, before any trailing line comment. */
function append(list: List, items: string[]): string {
  const text = list.getSourceFile().text;
  if (!items.length) return text;
  const nodes = ts.isObjectLiteralExpression(list) ? list.properties : list.elements;
  const last = nodes[nodes.length - 1];
  const open = list.getStart();
  const close = list.end - 1;
  if ((last || ts.isNamedImports(list)) && !text.slice(open, close).includes('\n')) {
    const at = text.slice(0, close).trimEnd().length;
    const separator = last && !nodes.hasTrailingComma ? ', ' : ' ';
    const comma = nodes.hasTrailingComma ? ',' : '';
    return text.slice(0, at) + separator + items.join(', ') + comma + text.slice(at);
  }

  const eol = newline(text);
  const closeStart = lineStart(text, close);
  const ownLine = !text.slice(closeStart, close).trim();
  const indent = ownLine
    ? text.slice(closeStart, close)
    : (/^[ \t]*/.exec(text.slice(lineStart(text, open)))?.[0] ?? '');
  const first = nodes[0]?.getStart() ?? open;
  const existingIndent = text.slice(lineStart(text, first), first);
  const itemIndent = nodes.length && !existingIndent.trim() ? existingIndent : indent + '  ';
  const at = ownLine ? closeStart : close;
  const prefix =
    last && !nodes.hasTrailingComma
      ? text.slice(0, last.end) + ',' + text.slice(last.end, at)
      : text.slice(0, at);
  const added = items.map((item) => `${itemIndent}${item},${eol}`).join('');
  return prefix + (ownLine ? '' : eol) + added + indent + text.slice(close);
}

function insertImport(source: ts.SourceFile, statement: string): string {
  const { text } = source;
  const eol = newline(text);
  let end = ts.getShebang(text)?.length ?? (text.startsWith('\uFEFF') ? 1 : 0);
  for (const node of source.statements) {
    if (
      ts.isImportDeclaration(node) ||
      ts.isImportEqualsDeclaration(node) ||
      (ts.isExpressionStatement(node) && ts.isStringLiteral(node.expression))
    ) {
      end = node.end;
    }
  }
  for (const comment of ts.getTrailingCommentRanges(text, end) ?? []) end = comment.end;
  const before = text.slice(0, end);
  const after = text.slice(end);
  const separator = before && before !== '\uFEFF' ? eol : '';
  return before + separator + statement + (after.startsWith(eol) ? '' : eol) + after;
}

function moduleId(specifier: string, root?: ImportRoot): string {
  let id = specifier;
  if (typeof root === 'string' && id.startsWith('.')) id = posix.join(root, id);
  if (root && typeof root !== 'string') {
    for (const [alias, folder] of root) {
      if (id.startsWith(alias + '/')) id = folder + id.slice(alias.length);
    }
  }
  if (!/^(?:\.|@(?:modules|platform|connectors|shared)\/)/.test(id)) return id;
  const normalized = posix
    .normalize(id)
    .replace(/\.[jt]s$/, '')
    .replace(/\/index$/, '');
  return id.startsWith('.') ? './' + normalized : normalized;
}

export function importedNames(source: ts.SourceFile) {
  return source.statements.filter(ts.isImportDeclaration).flatMap((statement) => {
    const clause = statement.importClause;
    const names = clause?.namedBindings;
    if (!names || !ts.isNamedImports(names) || !ts.isStringLiteral(statement.moduleSpecifier))
      return [];
    const path = statement.moduleSpecifier.text;
    return names.elements.map((specifier) => ({
      path,
      statement,
      exported: (specifier.propertyName ?? specifier.name).text,
      local: specifier.name.text,
      typeOnly: clause.isTypeOnly || specifier.isTypeOnly,
    }));
  });
}

function hasBinding(source: ts.SourceFile, name: string): boolean {
  function binds(binding: ts.BindingName): boolean {
    return ts.isIdentifier(binding)
      ? binding.text === name
      : binding.elements.some((part) => ts.isBindingElement(part) && binds(part.name));
  }
  return source.statements.some((statement) => {
    if (ts.isImportDeclaration(statement)) {
      const clause = statement.importClause;
      const names = clause?.namedBindings;
      return (
        clause?.name?.text === name ||
        (names &&
          (ts.isNamedImports(names)
            ? names.elements.some((element) => element.name.text === name)
            : names.name.text === name))
      );
    }
    if (ts.isVariableStatement(statement))
      return statement.declarationList.declarations.some((item) => binds(item.name));
    return (
      (ts.isClassDeclaration(statement) ||
        ts.isEnumDeclaration(statement) ||
        ts.isFunctionDeclaration(statement) ||
        ts.isModuleDeclaration(statement) ||
        ts.isImportEqualsDeclaration(statement)) &&
      statement.name?.text === name
    );
  });
}

/** Resolve only the requested imports. Existing local aliases belong to the user. */
export function addImports(
  content: string,
  statements: string[],
  root?: ImportRoot,
  resolveImport?: (specifier: string) => string,
) {
  const bindings = new Map<string, string>();
  for (const statement of new Set(statements.map((line) => line.trim()).filter(Boolean))) {
    const requested = parseSource(statement).statements;
    const target = requested[0];
    if (
      requested.length !== 1 ||
      !target ||
      !ts.isImportDeclaration(target) ||
      !ts.isStringLiteral(target.moduleSpecifier) ||
      !target.importClause?.namedBindings ||
      target.importClause.isTypeOnly ||
      target.importClause.name ||
      !ts.isNamedImports(target.importClause.namedBindings)
    ) {
      throw new Error('Expected a named value import for generated wiring.');
    }
    const source = parseSource(content);
    const path = target.moduleSpecifier;
    const resolved = resolveImport?.(path.text) ?? path.text;
    const id = moduleId(resolved, root);
    const matches = importedNames(source).filter(
      (entry) => moduleId(entry.path, root) === id && !entry.typeOnly,
    );
    const missing: string[] = [];
    for (const specifier of target.importClause.namedBindings.elements) {
      const name = specifier.name.text;
      const original = (specifier.propertyName ?? specifier.name).text;
      const existing = matches.filter((entry) => entry.exported === original);
      if (
        specifier.isTypeOnly ||
        existing.length > 1 ||
        (!existing.length && hasBinding(source, name))
      ) {
        throw new Error(
          `Cannot safely import ${name} from ${id}: check conflicting or type-only bindings.`,
        );
      }
      bindings.set(name, existing[0]?.local ?? name);
      if (!existing.length) missing.push(specifier.getText());
    }
    if (!missing.length) continue;
    const declaration = source.statements
      .filter(ts.isImportDeclaration)
      .find(
        (node) =>
          ts.isStringLiteral(node.moduleSpecifier) &&
          moduleId(node.moduleSpecifier.text, root) === id &&
          !node.importClause?.isTypeOnly &&
          node.importClause?.namedBindings &&
          ts.isNamedImports(node.importClause.namedBindings),
      );
    const names = declaration?.importClause?.namedBindings;
    if (names && ts.isNamedImports(names)) {
      content = append(names, missing);
    } else {
      const line =
        resolved === path.text
          ? statement
          : statement.slice(0, path.getStart()) +
            JSON.stringify(resolved) +
            statement.slice(path.end);
      content = insertImport(source, line);
    }
  }
  return { content, bindings };
}

/** For callers adding a single import and its reference in separate steps. */
export function ensureImport(content: string, statement: string): string {
  const added = addImports(content, [statement]);
  for (const [name, local] of added.bindings) {
    if (local !== name && hasBinding(parseSource(content), name)) {
      throw new Error(`Cannot safely resolve the local binding for ${name}.`);
    }
  }
  return added.content;
}

function generatedItem(text: string, source: ts.SourceFile, bindings?: Bindings): ts.Expression {
  const expression = (item: string): ts.Expression => {
    const statements = parseSource(`[${item}]`).statements;
    const stmt = statements[0];
    if (
      statements.length === 1 &&
      stmt &&
      ts.isExpressionStatement(stmt) &&
      ts.isArrayLiteralExpression(stmt.expression) &&
      stmt.expression.elements.length === 1 &&
      stmt.expression.elements[0]
    )
      return stmt.expression.elements[0];
    throw new Error('Expected a single generated array entry.');
  };
  const entry = expression(text);
  const imports = bindings ? [] : importedNames(source).filter((name) => !name.typeOnly);
  const changes: ts.Identifier[] = [];
  const aliases = new Map(bindings);
  function visit(node: ts.Node): void {
    if (
      ts.isIdentifier(node) &&
      !(ts.isPropertyAssignment(node.parent) && node.parent.name === node) &&
      !(ts.isPropertyAccessExpression(node.parent) && node.parent.name === node)
    ) {
      if (!bindings && !hasBinding(source, node.text)) {
        const matches = imports.filter((name) => name.exported === node.text);
        if (matches.length > 1) throw new Error(`Ambiguous binding for ${node.text}.`);
        if (matches[0]) aliases.set(node.text, matches[0].local);
      }
      if (aliases.has(node.text) && aliases.get(node.text) !== node.text) changes.push(node);
    }
    node.forEachChild(visit);
  }
  visit(entry);
  for (const change of changes.reverse()) {
    text =
      text.slice(0, change.getStart() - 1) + aliases.get(change.text) + text.slice(change.end - 1);
  }
  return changes.length ? expression(text) : entry;
}

function providerToken(entry: ts.Expression): string | undefined {
  const item = unwrap(entry);
  if (ts.isIdentifier(item)) return item.text;
  if (!ts.isObjectLiteralExpression(item)) return undefined;
  const token = item.properties.find((node) => memberName(node) === 'provide');
  return token && ts.isPropertyAssignment(token) && ts.isIdentifier(token.initializer)
    ? token.initializer.text
    : undefined;
}

/** A migrated TypeORM registration can include hand-written entities or a named connection. */
function containsFeature(array: ts.ArrayLiteralExpression, item: ts.Expression): boolean {
  if (
    !ts.isCallExpression(item) ||
    !ts.isPropertyAccessExpression(item.expression) ||
    item.expression.name.text !== 'forFeature'
  )
    return false;
  const entities = item.arguments[0];
  if (!entities || !ts.isArrayLiteralExpression(entities) || !entities.elements[0]) return false;
  const spread = signature(entities.elements[0]);
  return array.elements.some((element) => {
    const call = unwrap(element);
    if (!ts.isCallExpression(call) || signature(call.expression) !== signature(item.expression))
      return false;
    const existing = call.arguments[0] && unwrap(call.arguments[0]);
    return (
      existing &&
      ts.isArrayLiteralExpression(existing) &&
      existing.elements.some((entry) => signature(entry) === spread)
    );
  });
}

function addItems(
  array: ts.ArrayLiteralExpression,
  items: (string | ts.Expression)[],
  bindings?: Bindings,
): string {
  const keys = new Set(array.elements.map(signature));
  const tokens = new Set(array.elements.map(providerToken));
  const missing: string[] = [];
  for (const text of items) {
    const item =
      typeof text === 'string' ? generatedItem(text, array.getSourceFile(), bindings) : text;
    const key = signature(item);
    if (keys.has(key) || containsFeature(array, item)) continue;
    const token = providerToken(item);
    if (token && tokens.has(token)) throw new Error(`Conflicting provider binding for ${token}.`);
    tokens.add(token);
    keys.add(key);
    missing.push(item.getText());
  }
  return append(array, missing);
}

export function memberName(member: ts.ObjectLiteralElementLike): string | undefined {
  const name = member.name;
  return name && (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) ? name.text : undefined;
}

export function moduleSlot(content: string, property: string) {
  return findSlot(parseSource(content), property);
}

function findSlot(source: ts.SourceFile, property: string) {
  const imported = importedNames(source).filter(
    (name) => name.path === '@nestjs/common' && name.exported === 'Module' && !name.typeOnly,
  );
  const names = imported.map((name) => name.local);
  if (!names.length && !hasBinding(source, 'Module')) names.push('Module');
  const calls = source.statements
    .filter(ts.isClassDeclaration)
    .flatMap((node) => ts.getDecorators(node)?.map((decorator) => decorator.expression) ?? [])
    .filter(ts.isCallExpression)
    .filter((call) => ts.isIdentifier(call.expression) && names.includes(call.expression.text));
  const argument = calls[0]?.arguments[0];
  const metadata = argument && unwrap(argument);
  if (
    calls.length !== 1 ||
    calls[0]?.arguments.length !== 1 ||
    !metadata ||
    !ts.isObjectLiteralExpression(metadata)
  ) {
    throw new Error(
      `Cannot wire ${property}: expected one @Module decorator with literal metadata.`,
    );
  }
  const members = metadata.properties.filter((member) => memberName(member) === property);
  const member = members[0];
  const remaining = metadata.properties.slice(member ? metadata.properties.indexOf(member) + 1 : 0);
  if (members.length > 1 || remaining.some((entry) => memberName(entry) === undefined)) {
    throw new Error(`Cannot safely wire @Module.${property}: duplicate or dynamic properties.`);
  }
  if (!member) return { metadata, array: undefined };
  const array = ts.isPropertyAssignment(member) && unwrap(member.initializer);
  if (!array || !ts.isArrayLiteralExpression(array)) {
    throw new Error(`Cannot wire @Module.${property}: expected a literal array.`);
  }
  return { metadata, array };
}

const registrationMethods = new Set([
  'register',
  'registerAsync',
  'forRoot',
  'forRootAsync',
  'forFeature',
  'forFeatureAsync',
]);

/** Dynamic metadata extends @Module. Adding the same registry to both would register it twice. */
function registeredDynamically(
  program: ts.Program,
  metadata: ts.ObjectLiteralExpression,
  property: string,
  registry: string,
): boolean {
  const owner = ts.findAncestor(metadata, ts.isClassDeclaration);
  if (!owner?.name) return false;
  const outcomes = new Set<boolean>();

  const inspect = (node: ts.Node): void => {
    if (ts.isFunctionLike(node) || ts.isClassLike(node)) return;
    if (!ts.isReturnStatement(node)) {
      ts.forEachChild(node, inspect);
      return;
    }
    const result = node.expression && unwrap(node.expression);
    if (!result || !ts.isObjectLiteralExpression(result)) {
      outcomes.add(false);
      return;
    }
    const target = result.properties.find((member) => memberName(member) === 'module');
    if (!target || !ts.isPropertyAssignment(target)) return;
    const reference = unwrap(target.initializer);
    if (!ts.isIdentifier(reference)) return;
    const checker = program.getTypeChecker();
    if (!checker.getSymbolAtLocation(reference)?.declarations?.includes(owner)) return;

    const fields = result.properties.filter((member) => memberName(member) === property);
    const matched = fields.some((field) => {
      const value = ts.isPropertyAssignment(field) && unwrap(field.initializer);
      return (
        value &&
        ts.isArrayLiteralExpression(value) &&
        value.elements.some((entry) => {
          if (!ts.isSpreadElement(entry)) return false;
          const name = unwrap(entry.expression);
          return (
            ts.isIdentifier(name) &&
            name.text === registry &&
            checker.getSymbolAtLocation(name)?.declarations?.some(ts.isImportSpecifier)
          );
        })
      );
    });
    if (
      matched &&
      (fields.length !== 1 ||
        result.properties.filter((member) => memberName(member) === 'module').length !== 1 ||
        result.properties.some((member) => memberName(member) === undefined))
    ) {
      throw new Error(`Cannot safely wire ${registry}: ambiguous dynamic module metadata.`);
    }
    outcomes.add(matched);
  };

  for (const method of owner.members) {
    if (
      ts.isMethodDeclaration(method) &&
      method.body &&
      ts.isIdentifier(method.name) &&
      registrationMethods.has(method.name.text) &&
      ts.getCombinedModifierFlags(method) & ts.ModifierFlags.Static
    ) {
      inspect(method.body);
    }
  }
  if (outcomes.size > 1) {
    throw new Error(`Cannot safely wire ${registry}: dynamic module registrations differ.`);
  }
  return outcomes.has(true);
}

export function insertIntoArrayProperty(
  content: string,
  property: string,
  item: string,
  bindings?: Bindings,
): string {
  const { source, program } = parseFile(content);
  const { metadata, array } = findSlot(source, property);
  const value = generatedItem(item, source, bindings);
  if (
    (property === 'providers' || property === 'controllers') &&
    ts.isSpreadElement(value) &&
    ts.isIdentifier(value.expression) &&
    registeredDynamically(program, metadata, property, value.expression.text)
  )
    return content;
  if (array) return addItems(array, [value]);
  return append(metadata, [`${property}: [${value.getText()}]`]);
}

function isNeverArray(type: ts.TypeNode | undefined): boolean {
  if (!type) return false;
  if (ts.isParenthesizedTypeNode(type)) return isNeverArray(type.type);
  if (ts.isTypeOperatorNode(type) && type.operator === ts.SyntaxKind.ReadonlyKeyword) {
    return isNeverArray(type.type);
  }
  let element: ts.TypeNode | undefined;
  if (ts.isArrayTypeNode(type)) element = type.elementType;
  if (
    ts.isTypeReferenceNode(type) &&
    ts.isIdentifier(type.typeName) &&
    ['Array', 'ReadonlyArray'].includes(type.typeName.text)
  )
    element = type.typeArguments?.[0];
  while (element && ts.isParenthesizedTypeNode(element)) element = element.type;
  return element?.kind === ts.SyntaxKind.NeverKeyword;
}

function retiredRegistry(declaration: ts.VariableDeclaration): boolean {
  if (isNeverArray(declaration.type)) return true;
  let value = declaration.initializer;
  while (
    value &&
    (ts.isAssertionExpression(value) ||
      ts.isSatisfiesExpression(value) ||
      ts.isParenthesizedExpression(value))
  ) {
    if (!ts.isParenthesizedExpression(value) && isNeverArray(value.type)) return true;
    value = value.expression;
  }
  return false;
}

function constant(
  source: ts.SourceFile,
  name: string,
  exported = false,
): ts.Expression | undefined {
  const exports = exported
    ? source.statements.filter(ts.isExportDeclaration).flatMap((statement) => {
        const clause = statement.exportClause;
        return !statement.isTypeOnly && clause && ts.isNamedExports(clause)
          ? clause.elements.filter((entry) => !entry.isTypeOnly && entry.name.text === name)
          : [];
      })
    : [];
  const specifier = exports[0];
  if (exports.length > 1 || specifier?.parent.parent.moduleSpecifier) {
    throw new Error(`Cannot update ${name}: ambiguous or external export.`);
  }
  const local = specifier?.propertyName?.text ?? name;
  const declarations = source.statements
    .filter(ts.isVariableStatement)
    .flatMap((statement) => statement.declarationList.declarations)
    .filter((declaration) => ts.isIdentifier(declaration.name) && declaration.name.text === local);
  const declaration = declarations[0];
  if (!declaration && !specifier && !hasBinding(source, name)) return undefined;
  if (
    declarations.length !== 1 ||
    !declaration?.initializer ||
    !ts.isVariableDeclarationList(declaration.parent) ||
    !(declaration.parent.flags & ts.NodeFlags.Const)
  ) {
    throw new Error(`Expected a single const declaration for ${name}.`);
  }
  if (exported && retiredRegistry(declaration)) {
    throw new Error(
      `The ${name} registry is retired (never[]). Choose a module with an active registry.`,
    );
  }
  if (
    exported &&
    !specifier &&
    !(ts.getCombinedModifierFlags(declaration) & ts.ModifierFlags.Export)
  ) {
    throw new Error(`Cannot update ${name}: the registry must be exported.`);
  }
  return unwrap(declaration.initializer);
}

export function insertIntoArrayConstant(content: string, name: string, item: string): string {
  const array = constant(parseSource(content), name);
  if (!array || !ts.isArrayLiteralExpression(array))
    throw new Error(`Expected a literal array in const ${name}.`);
  return addItems(array, [item]);
}

export function insertIntoObjectConstant(content: string, name: string, member: string): string {
  const object = constant(parseSource(content), name);
  if (!object || !ts.isObjectLiteralExpression(object))
    throw new Error(`Expected a literal object in const ${name}.`);
  const entry = generatedItem(`{ ${member} }`, object.getSourceFile(), new Map());
  if (
    !ts.isObjectLiteralExpression(entry) ||
    entry.properties.length !== 1 ||
    !entry.properties[0]
  ) {
    throw new Error('Expected one generated object property.');
  }
  const target = entry.properties[0];
  const previous = object.properties.find(
    (property) => memberName(property) === memberName(target),
  );
  if (previous && signature(previous) !== signature(target)) {
    throw new Error(`Conflicting value for ${name}.${memberName(target)}.`);
  }
  return previous ? content : append(object, [member]);
}

export function registryArray(
  content: string,
  name: string,
): ts.ArrayLiteralExpression | undefined {
  const value = constant(parseSource(content), name, true);
  if (!value) return undefined;
  if (!ts.isArrayLiteralExpression(value)) {
    throw new Error(`Expected a literal registry array for ${name}.`);
  }
  return value;
}

export function editBarrel(content: string, update: BarrelFileUpdate): string {
  const eol = newline(content);
  function appendLine(line: string): void {
    content += (content && !content.endsWith('\n') ? eol : '') + line + eol;
  }

  if (update.exports?.length) {
    const seen = new Set(parseSource(content).statements.map(signature));
    for (const line of update.exports.map((entry) => entry.trim()).filter(Boolean)) {
      const statements = parseSource(line).statements;
      const declaration = statements[0];
      if (statements.length !== 1 || !declaration || !ts.isExportDeclaration(declaration)) {
        throw new Error('Expected a single barrel export declaration.');
      }
      const key = signature(declaration);
      if (!seen.has(key)) appendLine(line);
      seen.add(key);
    }
  }

  const imported = addImports(
    content,
    update.imports ?? [],
    update.importRoot,
    update.resolveImport,
  );
  content = imported.content;
  const name = update.arrayName;
  const items = update.arrayItems?.map((item) => item.trim()).filter(Boolean);
  if (!name || !items?.length) return content;
  let array = registryArray(content, name);
  if (!array) {
    appendLine(`export const ${name} = [];`);
    array = registryArray(content, name);
  }
  if (!array) throw new Error(`Expected a literal registry array for ${name}.`);
  return addItems(array, items, imported.bindings.size ? imported.bindings : undefined);
}
