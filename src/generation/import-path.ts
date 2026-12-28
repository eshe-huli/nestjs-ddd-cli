import * as fs from 'node:fs';
import * as path from 'node:path';
import ts from 'typescript';
import { REGISTRIES } from '../layout/layout';
import type { Project } from './project';

interface ImportStyle {
  options: ts.CompilerOptions;
  esm: boolean;
}

const styles = new WeakMap<Project, Map<string, ImportStyle>>();
const barrels = new Set(['contracts', ...Object.values(REGISTRIES).map((role) => role.folder)]);

/** Read local JSON only. Do not load plugins, scan source trees or run project configuration. */
function style(project: Project, directory: string): ImportStyle {
  const cache = styles.get(project) ?? new Map<string, ImportStyle>();
  const previous = cache.get(directory);
  if (previous) return previous;
  const root = project.roots.base;
  const local = (file: string): boolean => {
    const relative = path.relative(root, file);
    return (
      !relative.startsWith('..') &&
      !path.isAbsolute(relative) &&
      file.endsWith('.json') &&
      !relative.split(path.sep).includes('node_modules') &&
      fs.lstatSync(file, { throwIfNoEntry: false })?.isFile() === true
    );
  };
  const config = ts.findConfigFile(directory, local);
  const manifest = ts.findConfigFile(directory, local, 'package.json');
  const options = config
    ? (ts.getParsedCommandLineOfConfigFile(config, undefined, {
        useCaseSensitiveFileNames: true,
        getCurrentDirectory: () => root,
        readDirectory: () => [],
        fileExists: local,
        readFile: (file) => (local(file) ? fs.readFileSync(file, 'utf8') : undefined),
        onUnRecoverableConfigFileDiagnostic: () => {
          throw new Error('Cannot parse project tsconfig.json.');
        },
      })?.options ?? {})
    : {};
  const esm = !!manifest && JSON.parse(fs.readFileSync(manifest, 'utf8')).type === 'module';
  const result = { options, esm };
  cache.set(directory, result);
  styles.set(project, cache);
  return result;
}

/** Check that the configured alias points at this artifact even on the first dry run. */
function matchesAlias(
  specifier: string,
  fromFile: string,
  target: string,
  options: ts.CompilerOptions,
): boolean {
  if (!options.paths) return false;
  const expected = new Set([target + '.ts', path.join(target, 'index.ts')]);
  return !!ts.resolveModuleName(specifier, fromFile, options, {
    fileExists: (file) => expected.has(path.normalize(file)),
    readFile: () => undefined,
  }).resolvedModule;
}

/** Use the project's actual aliases and Node ESM spelling for newly generated imports. */
export function projectImport(project: Project, fromFile: string, specifier: string): string {
  if (project.config.foundation !== 'project') return specifier;
  const alias = /^@(modules|shared|platform|connectors)\/(.+)$/.exec(specifier);
  if (!alias && !/^\.\.?(?:\/|$)/.test(specifier)) return specifier;
  const dir = path.dirname(fromFile);
  const { options, esm } = style(project, dir);
  const target = alias
    ? path.join(
        project.roots[alias[1] as 'modules' | 'shared' | 'platform' | 'connectors'],
        alias[2]!,
      )
    : path.resolve(dir, specifier);
  if (!esm && (!alias || matchesAlias(specifier, fromFile, target, options))) return specifier;
  const local = path.relative(dir, target).split(path.sep).join('/');
  const relative = local.startsWith('.') ? local : './' + local;
  if (!esm || /\.[cm]?[jt]sx?$/.test(relative)) return relative;
  // The folder or its index may not exist yet when wiring the first provider.
  const barrel =
    barrels.has(specifier.replace(/^\.\//, '')) ||
    /^@(modules|connectors)\/[^/]+$/.test(specifier) ||
    fs.existsSync(path.join(target, 'index.ts'));
  return relative + (barrel ? '/index.js' : '.js');
}
