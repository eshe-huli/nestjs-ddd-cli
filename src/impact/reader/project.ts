import * as fs from 'node:fs';
import * as path from 'node:path';
import ts from 'typescript';
import { readOrder } from '../settings';
import { prismaModels } from '../effects/query-builders';

type JsonObject = Record<string, unknown>;
function object(value: unknown): JsonObject {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonObject) : {};
}

const ignored = new Set(['node_modules', 'dist', 'build', 'coverage', 'out', 'vendor', 'tmp']);
const sourceFile = /(?<!\.d)\.[cm]?tsx?$/i;
const normalize = (file: string) => file.split(path.sep).join('/');

function inventory(root: string) {
  const files = new Set<string>();
  const directories = new Set<string>();
  const metadata = new Set<string>();
  function walk(folder: string): void {
    directories.add(folder);
    const entries = fs.readdirSync(folder, { withFileTypes: true });
    for (const entry of entries) {
      // Never follow a project symlink, including a linked dependency or config.
      const file = path.join(folder, entry.name);
      if (
        entry.isFile() &&
        /^(?:(?:\.dddrc|tsconfig(?:\.[\w-]+)?|package)\.json|schema\.prisma)$/.test(entry.name)
      ) {
        metadata.add(file);
      }
      if (entry.name.startsWith('.')) continue;
      if (entry.isDirectory() && !ignored.has(entry.name)) walk(file);
      if (
        entry.isFile() &&
        sourceFile.test(entry.name) &&
        !/\.config\.[cm]?tsx?$/.test(entry.name)
      ) {
        files.add(file);
      }
    }
  }
  walk(root);
  return { files, directories, metadata };
}

function readLimits(value: unknown): Record<string, string[]> {
  if (value === undefined) return {};
  const entries = Object.entries(object(value));
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    entries.some(
      ([module, limits]) =>
        !module.trim() ||
        !Array.isArray(limits) ||
        !limits.every((item) => typeof item === 'string' && item.trim()),
    )
  )
    throw new Error('Expected .dddrc.json impact.limits to map module names to arrays of strings.');
  return Object.fromEntries(entries) as Record<string, string[]>;
}

/** Only parse source and JSON. Do not load application packages, TS plugins, or executable configs. */
export function loadProject(input: string, requestedService?: string) {
  const root = path.resolve(input);
  const relative = (file: string) => normalize(path.relative(root, file));
  const { files, directories, metadata } = inventory(root);
  if (!files.size) throw new Error('No TypeScript source files found in the selected project.');
  const configs = [...metadata].filter((file) => path.basename(file) === '.dddrc.json').sort();
  const primary =
    configs.includes(path.join(root, '.dddrc.json')) || configs.length !== 1
      ? root
      : path.dirname(configs[0]!);
  function read(file: string): JsonObject {
    if (!metadata.has(file)) return {};
    const content = fs.readFileSync(file, 'utf8');
    const parsed = ts.parseConfigFileTextToJson(file, content);
    if (parsed.error) throw new Error('Invalid JSON configuration in ' + relative(file));
    return object(parsed.config);
  }
  const config = read(path.join(primary, '.dddrc.json'));
  const impact = object(config['impact']);
  const paths = object(config['paths']);
  const limits = readLimits(impact['limits']);
  const { network, ...order } = readOrder(impact);
  const name =
    requestedService ??
    impact['service'] ??
    read(path.join(primary, 'package.json'))['name'] ??
    read(path.join(root, 'package.json'))['name'];
  const service = typeof name === 'string' && name.trim() ? name.trim() : path.basename(primary);
  const modules = path.resolve(
    primary,
    typeof paths['modules'] === 'string' ? paths['modules'] : 'src/modules',
  );
  const moduleFor = (file: string): string | undefined => {
    const scoped = normalize(path.relative(modules, file));
    if (!scoped.startsWith('../') && scoped.includes('/')) return scoped.split('/')[0];
    return (
      relative(file).match(/(?:^|\/)modules\/([^/]+)\//)?.[1] ??
      relative(file).match(/(?:^|\/)(shared|platform|connectors|migrations)\//)?.[1]
    );
  };
  const options: ts.CompilerOptions = {
    noEmit: true,
    experimentalDecorators: true,
    skipLibCheck: true,
    types: [],
    module: ts.ModuleKind.CommonJS,
    moduleResolution: ts.ModuleResolutionKind.Node10,
    target: ts.ScriptTarget.ES2022,
    lib: ['lib.esnext.d.ts'],
    jsx: ts.JsxEmit.Preserve,
  };

  // Each app may have its own baseUrl and aliases. Resolve only project-local
  // aliases. All file-system access by the compiler is confined to this index
  // and the compiler's own standard library.
  const cache = new Map<string, ts.CompilerOptions>();
  function aliases(file: string, seen = new Set<string>()): ts.CompilerOptions {
    const cached = cache.get(file);
    if (cached) return cached;
    if (seen.has(file)) throw new Error('Circular TypeScript config in ' + relative(file));
    seen.add(file);
    const value = read(file);
    const base = path.dirname(file);
    const parent = value['extends'];
    const inherited =
      typeof parent === 'string' && parent.startsWith('.')
        ? aliases(path.resolve(base, parent.endsWith('.json') ? parent : parent + '.json'), seen)
        : options;
    const compiler = object(value['compilerOptions']);
    const baseUrl =
      typeof compiler['baseUrl'] === 'string'
        ? path.resolve(base, compiler['baseUrl'])
        : (inherited.baseUrl ?? base);
    const mapped = { ...inherited.paths };
    for (const [pattern, destinations] of Object.entries(object(compiler['paths']))) {
      if (Array.isArray(destinations) && destinations.every((item) => typeof item === 'string')) {
        mapped[pattern] = destinations.map((item) => path.resolve(baseUrl, item));
      }
    }
    const result = { ...options, baseUrl, paths: mapped };
    cache.set(file, result);
    return result;
  }

  const folders = new Map<string, ts.CompilerOptions>();
  function forFolder(folder: string): ts.CompilerOptions {
    if (!directories.has(folder)) return options;
    const cached = folders.get(folder);
    if (cached) return cached;
    const file = path.join(folder, 'tsconfig.json');
    const result =
      metadata.has(file) || folder === root ? aliases(file) : forFolder(path.dirname(folder));
    folders.set(folder, result);
    return result;
  }
  const host = ts.createCompilerHost(options, true);
  const lib = path.dirname(ts.getDefaultLibFilePath(options));
  const standard = (file: string) =>
    path.dirname(file) === lib && /^lib\.[\w.]+\.d\.ts$/.test(path.basename(file));
  host.getCurrentDirectory = () => root;
  host.realpath = (file) => file;
  host.directoryExists = (dir) => directories.has(path.resolve(dir)) || dir === lib;
  host.getDirectories = () => [];
  host.fileExists = (file) =>
    files.has(path.resolve(file)) || (standard(file) && fs.existsSync(file));
  host.readFile = (file) => (host.fileExists(file) ? fs.readFileSync(file, 'utf8') : undefined);
  host.getSourceFile = (file, target) => {
    const text = host.readFile(file);
    return text === undefined ? undefined : ts.createSourceFile(file, text, target, true);
  };
  host.resolveModuleNames = (names, file) => {
    const active = forFolder(path.dirname(file));
    return names.map(
      (specifier) => ts.resolveModuleName(specifier, file, active, host).resolvedModule,
    );
  };
  const roots = [...files].sort();
  const program = ts.createProgram(roots, options, host);
  const sources = roots.map((file) => program.getSourceFile(file)!);
  const models = new Map<string, string>();
  for (const file of metadata) {
    if (path.basename(file) !== 'schema.prisma') continue;
    for (const [model, table] of prismaModels(fs.readFileSync(file, 'utf8')))
      models.set(model, table);
  }
  return {
    program,
    sources,
    service,
    relative,
    moduleFor,
    limits,
    order,
    network: new Set(network),
    models,
  };
}
export type Project = ReturnType<typeof loadProject>;
