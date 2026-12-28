import { posix as path } from 'node:path';
import ts from 'typescript';
import { isPair, isScalar, parseDocument, visit } from 'yaml';
import type { MigrationIssue, ModuleMove } from './model';

type Reference = (position: number, value: string) => void;

// A directory follows a move only if every descendant moves with its suffix intact.
// Null means a split, an unmoved descendant, or competing compiler outputs.
function indexPaths(
  files: ReadonlyMap<string, string>,
  moves: readonly ModuleMove[],
): Map<string, string | null> {
  const moved = new Map(moves.map(({ from, to }) => [from, to]));
  const directories = new Set<string>();
  for (const { from, to } of moves) {
    // An adopted feature can start outside the modules root.
    for (
      let dir = path.dirname(from);
      dir !== path.dirname(dir) && !to.startsWith(dir + '/');
      dir = path.dirname(dir)
    ) {
      directories.add(dir);
    }
  }
  const targets = new Map<string, string | null>();
  function add(from: string, to: string | null): void {
    targets.set(from, targets.has(from) && targets.get(from) !== to ? null : to);
  }
  // Support the project and src compiler roots without inspecting generated output.
  function record(from: string, to: string | null): void {
    add(from, to);
    const emitted = (name: string): string => 'dist/' + name.replace(/\.([mc]?)tsx?$/, '.$1js');
    add(emitted(from), to === null ? null : emitted(to));
    if (from.startsWith('src/')) {
      add(
        emitted(from.slice(4)),
        to === null || !to.startsWith('src/') ? null : emitted(to.slice(4)),
      );
    }
  }
  for (const file of files.keys()) {
    const next = moved.get(file) ?? file;
    record(file, next);
    for (let dir = path.dirname(file); dir !== path.dirname(dir); dir = path.dirname(dir)) {
      if (!directories.has(dir)) continue;
      const suffix = file.slice(dir.length);
      record(dir, next.endsWith(suffix) ? next.slice(0, -suffix.length) : null);
    }
  }
  return targets;
}

function commandLines(block: string, offset: number, ref: Reference): void {
  for (const match of block.matchAll(/[^\r\n]+/g)) {
    const start = offset + match.index;
    const command = match[0].replace(/\s+#.*$/, '');
    const check = /^\s*fs\.(?:accessSync|existsSync|readFileSync)\(\s*(['"])([^'"]+)\1\s*[,)]/.exec(
      command,
    );
    if (check?.[2] !== undefined) {
      ref(start + command.indexOf(check[2]), check[2]);
      continue;
    }
    // Only path arguments. Ignore flags, embedded shell or code, interpolations and comments.
    if (
      !/^\s*(?:(?:RUN|CMD|ENTRYPOINT)\s+)?(?:\[\s*)?["']?(?:node|bunx?|npm|npx|pnpm|yarn|jest|vitest|tsc|ts-node|tsx|test|stat|sha256sum|eslint|prettier|COPY|ADD)\b/.test(
        command,
      ) ||
      /[\\\x60$]|(?:^|\s)(?:--eval|-e|-c)\s|&&|\|\||[;|]/.test(command)
    )
      continue;
    // Consume quoted arguments as one token, including any embedded whitespace.
    let skipArgument = false;
    for (const part of command.matchAll(/(?:[^\s\[\],'"\\]+|'[^']*'|"[^"]*")+/g)) {
      const quoted = /^(['"])(.*)\1$/.exec(part[0])?.[2];
      const token = quoted ?? part[0];
      if (!skipArgument) ref(start + part.index + (quoted === undefined ? 0 : 1), token);
      skipArgument =
        /^--?[^=]+$/.test(token) &&
        !['--', '--runTestsByPath', '--test', '--runInBand'].includes(token);
    }
  }
}

function jsonReferences(file: string, text: string, ref: Reference): void {
  const doc = ts.parseJsonText(file, text);
  const isPackage = path.basename(file) === 'package.json';
  function walk(node: ts.Node, keys: string[]): void {
    if (ts.isPropertyAssignment(node)) {
      const key = node.name;
      if (ts.isStringLiteral(key) || ts.isIdentifier(key))
        walk(node.initializer, [...keys, key.text]);
    } else if (ts.isStringLiteral(node)) {
      const start = node.getStart(doc) + 1;
      if (text.slice(start, node.end - 1) !== node.text) return;
      if (isPackage && keys.length === 2 && keys[0] === 'scripts') {
        commandLines(node.text, start, ref);
      } else if (
        (!isPackage &&
          ((keys[0] === 'compilerOptions' && keys[1] === 'paths') ||
            keys[0] === 'include' ||
            keys[0] === 'files')) ||
        (isPackage && keys[0] === 'jest' && (keys[1] === 'roots' || keys[1] === 'rootDir')) ||
        (!isPackage && (keys[0] === 'roots' || keys[0] === 'rootDir'))
      ) {
        ref(start, node.text);
      }
    } else ts.forEachChild(node, (n) => walk(n, keys));
  }
  walk(doc, []);
}

function ciReferences(text: string, ref: Reference): void {
  visit(parseDocument(text), {
    Scalar(key, node, parents) {
      if (key === 'key' || node.range == null || typeof node.value !== 'string') return;
      const keys = parents.flatMap((parent) =>
        isPair(parent) && isScalar(parent.key) && typeof parent.key.value === 'string'
          ? [parent.key.value]
          : [],
      );
      const raw = text.slice(node.range[0], node.range[1]);
      const index = raw.indexOf(node.value);
      if (keys.includes('changes') && index >= 0) ref(node.range[0] + index, node.value);
      else if (keys.some((k) => ['before_script', 'script', 'after_script'].includes(k))) {
        if (index >= 0) commandLines(node.value, node.range[0] + index, ref);
        else if (node.type === 'BLOCK_LITERAL') commandLines(raw, node.range[0], ref);
      }
    },
  });
}

type Warning = (position: number, reason: string) => void;
const inlineSourceLimit = 64 * 1024;
const moduleExtensions = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'];

/** Only recognize actual Node built-ins, including aliased and namespace imports. */
function builtinNames(source: ts.SourceFile, module: string, methods: string[]): Set<string> {
  const result = new Set<string>();
  for (const node of source.statements) {
    if (!ts.isImportDeclaration(node) || !ts.isStringLiteral(node.moduleSpecifier)) continue;
    if (node.moduleSpecifier.text.replace(/^node:/, '') !== module || node.importClause?.isTypeOnly)
      continue;
    const bindings = node.importClause?.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) {
      for (const item of bindings.elements) {
        if (!item.isTypeOnly && methods.includes((item.propertyName ?? item.name).text))
          result.add(item.name.text);
      }
    }
    const name =
      bindings && ts.isNamespaceImport(bindings) ? bindings.name : node.importClause?.name;
    if (name) for (const method of methods) result.add(name.text + '.' + method);
  }
  return result;
}

function usesProjectRoot(source: ts.SourceFile, options?: ts.Expression): boolean {
  if (!options) return true;
  if (!ts.isObjectLiteralExpression(options)) return false;
  let found = false;
  for (const item of options.properties) {
    if (ts.isSpreadAssignment(item) || ts.isComputedPropertyName(item.name)) return false;
    if (item.name.getText(source).replace(/['"]/g, '') !== 'cwd') continue;
    if (found || !ts.isPropertyAssignment(item)) return false;
    found = true;
    const value = item.initializer;
    if (!ts.isCallExpression(value)) return false;
    const method = value.expression.getText(source);
    if (method === 'process.cwd' && value.arguments.length === 0) continue;
    if (!builtinNames(source, 'path', ['resolve', 'join']).has(method)) return false;
    const [base, ...rest] = value.arguments;
    if (base?.getText(source) !== '__dirname' || !rest.every(ts.isStringLiteralLike)) return false;
    const parts = rest.map((part) => part.text);
    if (parts.some(path.isAbsolute) || path.join(path.dirname(source.fileName), ...parts) !== '.')
      return false;
  }
  return true;
}

/** Map a single inline program back to its literal fragments without evaluating the script. */
function inlineProgram(
  source: ts.SourceFile,
  expression: ts.Expression,
  ref: Reference,
  warn: Warning,
): void {
  let fragments: readonly ts.Expression[] = [expression];
  let separator = '';
  if (ts.isCallExpression(expression) && ts.isPropertyAccessExpression(expression.expression)) {
    const join = expression.expression;
    const [delimiter] = expression.arguments;
    if (
      join.name.text === 'join' &&
      ts.isArrayLiteralExpression(join.expression) &&
      expression.arguments.length === 1 &&
      delimiter &&
      ts.isStringLiteralLike(delimiter) &&
      /^\s{0,2}$/.test(delimiter.text)
    ) {
      fragments = join.expression.elements;
      separator = delimiter.text;
    }
  }
  const ambiguous = () =>
    warn(
      expression.getStart(source),
      'Cannot safely map this inline script. Check its child process module references.',
    );
  if (expression.getWidth(source) > inlineSourceLimit) return ambiguous();
  const spans: { start: number; end: number; offset: number }[] = [];
  let code = '';
  for (const fragment of fragments) {
    const offset = fragment.getStart(source) + 1;
    if (
      !ts.isStringLiteralLike(fragment) ||
      source.text.slice(offset, fragment.end - 1) !== fragment.text
    )
      return ambiguous();
    if (spans.length) code += separator;
    spans.push({ start: code.length, end: code.length + fragment.text.length, offset });
    code += fragment.text;
  }
  const program = ts.createSourceFile('inline.js', code, ts.ScriptTarget.Latest, true);
  const imports: ts.StringLiteralLike[] = [];
  let uncertain = false;
  function inspect(node: ts.Node): void {
    if (
      ts.isIdentifier(node) &&
      node.text === 'require' &&
      !(ts.isCallExpression(node.parent) && node.parent.expression === node)
    )
      uncertain = true;
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      if (ts.isPropertyAccessExpression(callee) && callee.name.text === 'chdir') uncertain = true;
      if (
        callee.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(callee) && callee.text === 'require')
      ) {
        const arg = node.arguments[0];
        if (!arg || !ts.isStringLiteralLike(arg)) uncertain = true;
        else if (arg.text.startsWith('./')) imports.push(arg);
      }
    }
    ts.forEachChild(node, inspect);
  }
  inspect(program);
  if (uncertain) return ambiguous();
  let index = 0;
  for (const arg of imports) {
    const start = arg.getStart(program) + 1;
    while ((spans[index]?.end ?? Infinity) < start) index++;
    const span = spans[index];
    if (
      !span ||
      start < span.start ||
      arg.end - 1 > span.end ||
      code.slice(start, arg.end - 1) !== arg.text
    )
      return ambiguous();
    ref(span.offset + start - span.start, arg.text);
  }
}

function scriptReferences(
  file: string,
  text: string,
  ref: Reference,
  inline: Reference,
  warn: Warning,
  marker: string,
): void {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, false);
  const launchers = builtinNames(source, 'child_process', [
    'spawn',
    'spawnSync',
    'execFile',
    'execFileSync',
  ]);
  const sensitive =
    /auth|password|secret|credential|token|flag|enabled|bearer|sql|query|description|message/i;
  function walk(node: ts.Node): void {
    if (ts.isBinaryExpression(node) || ts.isTemplateExpression(node)) return;
    if (ts.isPropertyAssignment(node) || ts.isVariableDeclaration(node)) {
      if (node.initializer !== undefined && !sensitive.test(node.name.getText(source)))
        walk(node.initializer);
      return;
    }
    if (ts.isCallExpression(node)) {
      const name = node.expression.getText(source);
      if (sensitive.test(name)) return;
      const [command, args, options] = node.arguments;
      if (
        launchers.has(name) &&
        command &&
        args &&
        ts.isArrayLiteralExpression(args) &&
        (command.getText(source) === 'process.execPath' ||
          (ts.isStringLiteralLike(command) && /^(node|bun)$/.test(command.text)))
      ) {
        const [flag, program] = args.elements;
        if (
          flag &&
          ts.isStringLiteralLike(flag) &&
          ['-e', '--eval'].includes(flag.text) &&
          program
        ) {
          if (!program.getText(source).includes(marker)) return;
          if (!usesProjectRoot(source, options)) {
            warn(
              program.getStart(source),
              'Review inline module references against the child process working directory.',
            );
          } else inlineProgram(source, program, inline, warn);
          return;
        }
      }
    }
    if (ts.isStringLiteralLike(node)) {
      const start = node.getStart(source) + 1;
      if (text.slice(start, node.end - 1) === node.text) ref(start, node.text);
    }
    ts.forEachChild(node, walk);
  }
  walk(source);
}

/** Match literal file and directory references outside import declarations. Do not execute scripts. */
export function rewriteReferences(
  files: ReadonlyMap<string, string>,
  moves: readonly ModuleMove[],
  modulesRoot: string,
): { updates: Map<string, string>; issues: MigrationIssue[] } {
  const updates = new Map<string, string>();
  const issues: MigrationIssue[] = [];
  const root = path.normalize(modulesRoot).replace(/\/$/, '');
  if (moves.length === 0) return { updates, issues };
  const targets = indexPaths(files, moves);
  const current = new Set(targets.values());
  const marker = moves.every(({ from }) => from.startsWith(root + '/'))
    ? path.basename(root) + '/'
    : '';
  for (const [file, text] of files) {
    if (!text.includes(marker) || /(?:^|\/)(?:migrations?|node_modules|dist|coverage)\//.test(file))
      continue;
    const edits = new Map<number, { length: number; value: string }>();
    function warn(position: number, reason: string): void {
      issues.push({
        file,
        line: text.slice(0, position).split('\n').length,
        severity: 'warning',
        reason,
      });
    }
    function inline(position: number, value: string): void {
      const raw = value.slice(2);
      if (!raw.includes(marker)) return;
      if (targets.has(raw)) return ref(position, value);
      const matches = moduleExtensions.filter((ext) => targets.has(raw + ext));
      const suffix = matches.length === 1 ? matches[0] : undefined;
      const target = suffix && targets.get(raw + suffix);
      if (
        !suffix ||
        !target ||
        !target.endsWith(suffix) ||
        !/^[\w@./-]+$/.test(target) ||
        moduleExtensions.some(
          (ext) => ext !== suffix && current.has(target.slice(0, -suffix.length) + ext),
        )
      ) {
        return warn(position, 'Check the unresolved or ambiguous inline module path.');
      }
      const next = './' + target.slice(0, -suffix.length);
      if (next !== value) edits.set(position, { length: value.length, value: next });
    }
    function ref(position: number, value: string): void {
      if (!value.includes(marker)) return;
      const prefix = value.match(/^(?:<rootDir>\/|\/app\/|\.\/|(?:\.\.\/)+)/)?.[0] ?? '';
      const raw = value.slice(prefix.length).replace(/\/$/, '');
      const key = prefix.startsWith('../') ? path.join(path.dirname(file), prefix, raw) : raw;
      const target = targets.get(key);
      const parent = path.dirname(key);
      const staleParent = targets.has(parent) && targets.get(parent) !== parent;
      const literal =
        /^[a-zA-Z0-9_@.-]+(?:\/[a-zA-Z0-9_@.-]+)+$/.test(raw) &&
        !raw.split('/').some((c) => c === '.' || c === '..');
      if (target === null || (target === undefined && staleParent && !current.has(key))) {
        warn(
          position,
          target === null
            ? 'Path spans multiple destinations. Review the source or compiled reference.'
            : 'Unmatched reference under a moved directory. Review this path or glob.',
        );
      } else if (literal && target !== undefined && target !== key) {
        const result = prefix.startsWith('../')
          ? path.relative(path.dirname(file), target)
          : prefix + target;
        edits.set(position, {
          length: value.length,
          value: result + (value.endsWith('/') ? '/' : ''),
        });
      }
    }
    if (/(?:^|\/)(?:package\.json|(?:tsconfig|jest)(?:\.[^/]+)?\.jsonc?)$/.test(file))
      jsonReferences(file, text, ref);
    else if (/(?:^|\/)(?:\.gitlab-ci\.ya?ml|\.gitlab\/.*\.ya?ml)$/.test(file))
      ciReferences(text, ref);
    else if (/(?:^|\/)(?:Dockerfile(?:\.[^/]+)?|[^/]+\.Dockerfile)$|\.(?:ba)?sh$/.test(file))
      commandLines(text, 0, ref);
    else if (
      /\.[cm]?[jt]sx?$/.test(file) &&
      (/(?:^|\/)(?:scripts|tools|tests?|__tests__|integrations)\//.test(file) ||
        /\.(?:spec|test)\.[cm]?[jt]sx?$/.test(file) ||
        !file.includes('/'))
    )
      scriptReferences(file, text, ref, inline, warn, marker);

    if (edits.size === 0) continue;
    let next = text;
    for (const [pos, edit] of [...edits].sort(([a], [b]) => b - a)) {
      next = next.slice(0, pos) + edit.value + next.slice(pos + edit.length);
    }
    updates.set(file, next);
  }
  return { updates, issues };
}
