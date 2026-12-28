import { posix as path } from 'node:path';
import ts from 'typescript';
import { LEGACY_MODULE_FOLDERS } from '../layout/layout';
import type { MigrationIssue, ModuleMove, RewriteResult } from './model';

const script = /\.(?:[cm]?[jt]sx?)$/i;
const sourceSuffix = /\.(?:d\.)?[cm]?[jt]sx?$/i;
const relative = /^\.\.?(?:\/|$)/;
const projectAlias = /^@(modules|shared|platform|connectors)\//;
const testSource = /(?:^|\/)(?:tests?|__tests__)\/|\.(?:spec|test)\.[cm]?[jt]sx?$/;

interface Alias {
  key: string;
  pattern: string;
}

interface Config {
  options: ts.CompilerOptions;
  aliases: Alias[];
}

function capture(pattern: string, value: string): string | undefined {
  const star = pattern.indexOf('*');
  if (star < 0) return pattern === value ? '' : undefined;
  const start = pattern.slice(0, star);
  const end = pattern.slice(star + 1);
  if (value.startsWith(start) && value.endsWith(end) && value.length >= start.length + end.length) {
    return value.slice(start.length, value.length - end.length);
  }
  return undefined;
}

// Keep the resolver confined to its snapshot. An alias can have local fallbacks,
// so only label it external when every declared substitution leaves the project.
function outsideProject(base: string, from: string, spec: string, config: Config): boolean {
  const outside = (target: string) => {
    const name = path.relative(base, target);
    return name === '..' || name.startsWith('../');
  };
  if (relative.test(spec)) return outside(path.resolve(path.dirname(from), spec));
  const targets = config.aliases.flatMap(({ key, pattern }) => {
    const part = capture(key, spec);
    return part === undefined || key === '*'
      ? []
      : [path.normalize(pattern.replace('*', () => part))];
  });
  return targets.length > 0 && targets.every(outside);
}

// Replace only the leading parents inside this project. Never normalize or access
// the remaining path, which may traverse links owned by another workspace package.
function workspacePath(
  base: string,
  origin: string,
  future: string,
  literal: string,
): string | undefined {
  function parents(file: string) {
    const dir = path.relative(base, path.dirname(file));
    return dir ? '../'.repeat(dir.split('/').length) : '';
  }
  const from = parents(origin);
  if (!literal.startsWith(from + '../')) return undefined;
  return parents(future) + literal.slice(from.length);
}

/** No project code, plugins, or filesystem fallback. Both compiler hosts see only the supplied inputs. */
function snapshot(root: string, texts: ReadonlyMap<string, string>, issues: MigrationIssue[]) {
  const dirs = new Set<string>();
  for (const file of texts.keys()) {
    let dir = path.dirname(file);
    while (dir !== root && !dirs.has(dir) && dir !== path.dirname(dir)) {
      dirs.add(dir);
      dir = path.dirname(dir);
    }
  }
  dirs.add(root);
  const host: ts.ParseConfigFileHost = {
    useCaseSensitiveFileNames: true,
    getCurrentDirectory: () => root,
    directoryExists: (dir) => dirs.has(dir),
    fileExists: (file) => texts.has(file),
    readFile: (file) => texts.get(file),
    // The caller supplies the complete source set, including callers outside tsconfig.include.
    readDirectory: () => [],
    onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
      issues.push({
        file: path.relative(root, diagnostic.file?.fileName ?? path.join(root, 'tsconfig.json')),
        severity: 'error',
        reason: 'Cannot read compiler configuration (TS' + diagnostic.code + ').',
      });
    },
  };
  const configs = new Map<string, Config>();
  const defaults: Config = { options: {}, aliases: [] };

  function configFor(file: string): Config {
    const names = testSource.test(path.relative(root, file))
      ? ['tsconfig.spec.json', 'tsconfig.test.json', 'tsconfig.json', 'jsconfig.json']
      : ['tsconfig.json', 'jsconfig.json'];
    for (let dir = path.dirname(file); ; dir = path.dirname(dir)) {
      for (const name of names) {
        const config = path.join(dir, name);
        if (!texts.has(config)) continue;
        const cached = configs.get(config);
        if (cached !== undefined) return cached;
        const parsed = ts.getParsedCommandLineOfConfigFile(config, undefined, host);
        // File lists are immaterial here. A missing base config can affect which aliases resolve.
        for (const diagnostic of parsed?.errors ?? []) {
          if (diagnostic.code === 18002 || diagnostic.code === 18003) continue;
          issues.push({
            file: path.relative(root, config),
            severity: 'warning',
            reason: 'Check compiler options for import resolution (TS' + diagnostic.code + ').',
          });
        }
        const options = parsed?.options ?? {};
        // Some malformed paths entries survive the compiler's config parse. Never hand
        // non-string substitutions to its resolver or silently drop an invalid alias.
        if (
          Object.values(options.paths ?? {}).some(
            (targets) =>
              !Array.isArray(targets) || targets.some((target) => typeof target !== 'string'),
          )
        ) {
          issues.push({
            file: path.relative(root, config),
            severity: 'error',
            reason: 'Invalid compiler paths. Each alias needs an array of string substitutions.',
          });
          configs.set(config, defaults);
          return defaults;
        }
        const inherited = options['pathsBasePath'];
        const base = options.baseUrl ?? (typeof inherited === 'string' ? inherited : dir);
        const aliases = Object.entries(options.paths ?? {}).flatMap(([key, entries]) =>
          entries.map((entry) => ({ key, pattern: path.resolve(base, entry) })),
        );
        const result = { options, aliases };
        configs.set(config, result);
        return result;
      }
      if (dir === root || dir === path.dirname(dir)) break;
    }
    return defaults;
  }

  function resolve(file: string, spec: string, config: Config): string | undefined {
    const { options, aliases } = config;
    if (spec.startsWith('node:') || path.isAbsolute(spec)) return undefined;
    if (
      !relative.test(spec) &&
      !spec.startsWith('#') &&
      options.baseUrl === undefined &&
      !aliases.some(({ key }) => capture(key, spec) !== undefined)
    )
      return undefined;
    const match = ts.resolveModuleName(
      spec,
      file,
      {
        ...options,
        module: options.module ?? ts.ModuleKind.CommonJS,
        resolveJsonModule: true,
      },
      host,
    ).resolvedModule?.resolvedFileName;
    if (match !== undefined && texts.has(match)) return match;
    // TypeScript does not resolve every extension used by JS runtimes.
    const literal = path.resolve(path.dirname(file), spec);
    return relative.test(spec) && texts.has(literal) ? literal : undefined;
  }
  function packageAliases(file: string): Alias[] {
    for (let dir = path.dirname(file); ; dir = path.dirname(dir)) {
      const manifest = path.join(dir, 'package.json');
      const text = texts.get(manifest);
      if (text !== undefined) {
        const data: unknown = ts.parseConfigFileTextToJson(manifest, text).config;
        if (
          typeof data !== 'object' ||
          data === null ||
          !('imports' in data) ||
          typeof data.imports !== 'object' ||
          data.imports === null
        )
          return [];
        return Object.entries(data.imports).flatMap(([key, target]) =>
          typeof target === 'string' && target.startsWith('./')
            ? [{ key, pattern: path.resolve(dir, target) }]
            : [],
        );
      }
      if (dir === root || dir === path.dirname(dir)) return [];
    }
  }
  return { configFor, resolve, packageAliases };
}

/** Retain the spelling of emitted JS extensions and directory barrels when possible. */
function spellings(target: string, original: string): string[] {
  const suffix = original.match(sourceSuffix)?.[0];
  if (!script.test(target)) return [target];
  if (suffix !== undefined) {
    return [/^\.[cm]?jsx?$/i.test(suffix) ? target.replace(sourceSuffix, suffix) : target];
  }
  const stem = target.replace(sourceSuffix, '');
  return path.basename(stem) === 'index' && path.basename(original) !== 'index'
    ? [path.dirname(stem), stem]
    : [stem];
}

function replacement(
  source: string,
  target: string,
  original: string,
  config: Config,
  after: ReturnType<typeof snapshot>,
): string | undefined {
  const privateImport = original.startsWith('#');
  const candidates = spellings(target, original);
  const aliases = privateImport ? after.packageAliases(source) : config.aliases;
  if (!relative.test(original)) {
    // A paths/imports substitution can supply the extension rather than the specifier.
    const emitted = target.replace(/\.([mc]?)tsx?$/i, '.$1js');
    for (const spelling of new Set([...candidates, target, emitted])) {
      for (const { key, pattern } of aliases) {
        if (capture(key, original) === undefined && !projectAlias.test(key)) continue;
        const value = capture(pattern, spelling);
        if (value === undefined) continue;
        const choice = key.replace('*', () => value);
        if (after.resolve(source, choice, config) === target) return choice;
      }
    }
  }
  // Conditional package imports can point at different runtime files. Never turn one into
  // an extensionless relative import just because the TypeScript resolver accepts it.
  if (privateImport) return undefined;
  for (const candidate of candidates) {
    const choices: string[] = [];
    // Never introduce a runtime alias into an originally relative import. A tsconfig alias
    // can typecheck even if the project's test runner or Node loader does not know it.
    if (!relative.test(original) && config.options.baseUrl !== undefined) {
      const bare = path.relative(config.options.baseUrl, candidate);
      if (!relative.test(bare)) choices.push(bare);
    }
    const local = path.relative(path.dirname(source), candidate);
    choices.push(relative.test(local) ? local : './' + local);
    for (const choice of choices) {
      if (choice.length > 0 && after.resolve(source, choice, config) === target) return choice;
    }
  }
  return undefined;
}

interface Edit {
  start: number;
  end: number;
  value: string;
}

type Visit = (literal: string, start: number, end: number, localOnly?: boolean) => void;
type Warn = (position: number, reason: string) => void;

const mockMethods =
  /^(?:mock|unmock|doMock|doUnmock|setMock|deepUnmock|requireActual|requireMock|importActual|importMock|unstable_mockModule|unstable_unmockModule)$/;

const globWarning = 'Check glob or context lookup against the moved files.';

function visitDependencies(source: ts.SourceFile, moved: boolean, visit: Visit, warn: Warn): void {
  function dependency(node: ts.Node | undefined, owner: ts.Node, localOnly = false): void {
    if (node !== undefined && ts.isStringLiteralLike(node)) {
      visit(node.text, node.getStart(source) + 1, node.end - 1, localOnly);
    } else if (
      node === undefined ||
      !ts.isCallExpression(node) ||
      node.expression.kind !== ts.SyntaxKind.ImportKeyword
    ) {
      // vi.mock(import('...')) is handled by visiting the inner expression.
      warn(owner.getStart(source), 'Dynamic module reference. Check its runtime destination.');
    }
  }
  function inspect(node: ts.Node): void {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier !== undefined) dependency(node.moduleSpecifier, node);
    } else if (ts.isModuleDeclaration(node) && ts.isStringLiteral(node.name)) {
      dependency(node.name, node);
    } else if (ts.isExternalModuleReference(node)) {
      dependency(node.expression, node);
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      dependency(node.argument.literal, node);
    } else if (ts.isCallExpression(node)) {
      const callee = node.expression;
      if (
        callee.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(callee) && callee.text === 'require')
      ) {
        dependency(node.arguments[0], node);
      } else if (ts.isPropertyAccessExpression(callee)) {
        const receiver = callee.expression.getText(source);
        const method = callee.name.text;
        if (
          ((receiver === 'require' || receiver === 'import.meta') && method === 'resolve') ||
          (receiver === 'module' && method === 'require') ||
          (receiver === 'mock' && method === 'module') ||
          ((receiver === 'vi' || receiver === 'jest') && mockMethods.test(method))
        ) {
          dependency(node.arguments[0], node);
        } else if (
          (receiver === 'import.meta' && method.startsWith('glob')) ||
          (receiver === 'require' && method === 'context')
        ) {
          warn(node.getStart(source), globWarning);
        }
      }
    } else if (
      ts.isNewExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'URL' &&
      node.arguments?.[1]?.getText(source) === 'import.meta.url'
    ) {
      dependency(node.arguments[0], node, true);
    } else if (
      moved &&
      ((ts.isIdentifier(node) && (node.text === '__dirname' || node.text === '__filename')) ||
        (ts.isPropertyAccessExpression(node) &&
          node.expression.getText(source) === 'import.meta' &&
          /^(?:dir|dirname|file|filename)$/.test(node.name.text)))
    ) {
      warn(node.getStart(source), 'Check file-relative assets after moving this source.');
    } else if (
      (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) &&
      /(?:\*\*|\/\*)/.test(node.text) &&
      /(?:modules|entities|migrations|controllers|repositories|\.ts|\.js)/.test(node.text)
    ) {
      warn(node.getStart(source), globWarning);
    }
    ts.forEachChild(node, inspect);
  }
  inspect(source);
  for (const ref of source.referencedFiles) visit(ref.fileName, ref.pos, ref.end, true);
}

function absoluteInputs(root: string, files: ReadonlyMap<string, string>): Map<string, string> {
  const inputs = new Map<string, string>();
  for (const [file, text] of files) inputs.set(path.join(root, file), text);
  return inputs;
}

/** Resolve a local edge against any one supplied snapshot. Callers use project-relative paths. */
export function moduleResolver(
  root: string,
  files: ReadonlyMap<string, string>,
): (file: string, specifier: string) => string | undefined {
  const base = path.resolve('/', root.replace(/\\/g, '/'));
  const project = snapshot(base, absoluteInputs(base, files), []);
  return (file, specifier) => {
    const origin = path.join(base, file);
    const match = project.resolve(origin, specifier, project.configFor(origin));
    return match === undefined ? undefined : path.relative(base, match);
  };
}

/**
 * Resolve each original import and prove that its replacement reaches the same file after
 * moving both endpoints. This also catches newly shadowed directory barrels in unmoved callers.
 */
export function rewriteImports(
  root: string,
  files: ReadonlyMap<string, string>,
  moves: readonly ModuleMove[],
): RewriteResult {
  const base = path.resolve('/', root.replace(/\\/g, '/'));
  const result: RewriteResult = {
    updates: new Map(),
    issues: [],
    resolved: 0,
    rewritten: 0,
    rebased: 0,
  };
  const destinations = new Map<string, string>();
  const taken = new Set<string>();
  for (const { from, to } of moves) {
    if (from === to) continue;
    const source = path.join(base, from),
      target = path.join(base, to);
    if (!files.has(from) || files.has(to) || destinations.has(source) || taken.has(target)) {
      result.issues.push({
        severity: 'error',
        file: from,
        reason: 'Missing source or conflicting destination in the move plan.',
      });
      continue;
    }
    destinations.set(source, target);
    taken.add(target);
  }
  if (result.issues.length > 0) return result;
  const inputs = absoluteInputs(base, files);
  const planned = new Map<string, string>();
  for (const [file, text] of inputs) planned.set(destinations.get(file) ?? file, text);
  const before = snapshot(base, inputs, result.issues);
  const after = snapshot(base, planned, result.issues);

  for (const file of Array.from(files.keys()).sort()) {
    if (!script.test(file)) {
      // Aliases, test mappings and build script globs are not import statements. A single
      // legacy directory may split into multiple roles, so surface these instead of guessing.
      if (/\.jsonc?$/i.test(file)) {
        const text = files.get(file) ?? '';
        if (!LEGACY_MODULE_FOLDERS.some((folder) => text.includes(folder))) continue;
        const document = ts.parseJsonText(file, text);
        function inspect(node: ts.Node): void {
          if (
            ts.isStringLiteral(node) &&
            LEGACY_MODULE_FOLDERS.some((folder) => node.text.includes(folder))
          ) {
            result.issues.push({
              file,
              line: document.getLineAndCharacterOfPosition(node.getStart(document)).line + 1,
              severity: 'warning',
              reason: 'Check configuration or asset path referring to a legacy module directory.',
            });
          }
          ts.forEachChild(node, inspect);
        }
        inspect(document);
      }
      continue;
    }
    const origin = path.join(base, file);
    const future = destinations.get(origin) ?? origin;
    const original = inputs.get(origin);
    if (original === undefined) continue;
    const source = ts.createSourceFile(file, original, ts.ScriptTarget.Latest, false);
    const config = before.configFor(origin);
    const nextConfig = after.configFor(future);
    const edits: Edit[] = [];
    function report(
      position: number,
      reason: string,
      severity: MigrationIssue['severity'] = 'warning',
    ): void {
      const line = source.getLineAndCharacterOfPosition(position).line + 1;
      result.issues.push({ file, line, reason, severity });
    }

    visitDependencies(
      source,
      origin !== future,
      (literal, start, end, localOnly = false) => {
        const split = literal.search(/[?#]/);
        const plain = split > 0 ? literal.slice(0, split) : literal;
        if (plain.length === 0 || path.isAbsolute(plain) || /^[a-z][a-z0-9+.-]*:/i.test(plain))
          return;
        const spec = localOnly && !relative.test(plain) ? './' + plain : plain;
        const match = before.resolve(origin, spec, config);
        const unchanged = after.resolve(future, spec, nextConfig);
        if (match === undefined) {
          if (unchanged !== undefined) {
            report(
              start,
              'The move would redirect a previously external or unresolved import to a local file.',
              'error',
            );
          } else if (outsideProject(base, origin, spec, config)) {
            if (relative.test(spec) && path.dirname(origin) !== path.dirname(future)) {
              const value = workspacePath(base, origin, future, literal);
              if (value === undefined || original.slice(start, end) !== literal) {
                report(
                  start,
                  'Cannot safely preserve a relative path outside the project. Review this move.',
                  'error',
                );
                return;
              }
              if (value !== literal) {
                edits.push({ start, end, value });
                result.rebased++;
              }
            }
            report(
              start,
              'Reference points outside the project. Check its target in the owning workspace.',
            );
          } else if (
            relative.test(spec) ||
            projectAlias.test(spec) ||
            config.aliases.some(({ key }) => key !== '*' && capture(key, spec) !== undefined)
          ) {
            report(
              start,
              'Unresolved local module or asset. Check this reference before applying.',
            );
          }
          return;
        }
        result.resolved++;
        const target = destinations.get(match) ?? match;
        if (unchanged === target) return;
        const newPath = replacement(future, target, spec, nextConfig, after);
        if (
          newPath === undefined ||
          original.slice(start, end) !== literal ||
          /['"\\\x60\r\n]|\$\{/.test(newPath)
        ) {
          report(start, 'Cannot safely preserve the local import destination.', 'error');
          return;
        }
        edits.push({ start, end, value: newPath + literal.slice(plain.length) });
        result.rewritten++;
      },
      report,
    );

    if (edits.length === 0) continue;
    let cursor = 0;
    const parts: string[] = [];
    for (const edit of edits.sort((a, b) => a.start - b.start)) {
      if (edit.start < cursor) {
        report(edit.start, 'Overlapping import changes. Review this source.', 'error');
        break;
      }
      parts.push(original.slice(cursor, edit.start), edit.value);
      cursor = edit.end;
    }
    result.updates.set(file, parts.join('') + original.slice(cursor));
  }
  const seen = new Set<string>();
  result.issues = result.issues.filter((issue) => {
    const key = JSON.stringify(issue);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return result;
}
