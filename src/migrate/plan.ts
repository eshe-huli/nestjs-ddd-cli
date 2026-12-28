import * as fs from 'node:fs';
import * as path from 'node:path';
import { LEGACY_MODULE_FOLDERS, LAYOUT_VERSION } from '../layout/layout';
import { planLayout } from './layout';
import { planRegistries } from './registries';
import { rewriteImports } from './rewrite';
import { rewriteReferences } from './references';
import { applyEdits, fingerprint, preflight, readText, relativePath, snapshot } from './workspace';
import type { MigrationIssue, ModuleMove } from './model';

export interface MigrationOptions {
  path?: string;
  modules?: string;
  map?: string;
  adopt?: string[];
  foundation?: 'project' | 'managed';
}

function jsonObject(file: string): Record<string, unknown> {
  const text = readText(file);
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw new Error(`Expected valid JSON in ${path.basename(file)}.`);
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error(`Expected a JSON object in ${path.basename(file)}.`);
  }
  return data as Record<string, unknown>;
}

const settingsFile = '.dddrc.json';
function settings(root: string, options: MigrationOptions) {
  const configPath = path.join(root, settingsFile);
  const exists = fs.lstatSync(configPath, { throwIfNoEntry: false }) !== undefined;
  const config = exists ? jsonObject(configPath) : {};
  const names = fs.readdirSync(root);
  if (
    names.some((n) => /^(?:\.dddrc(?:\.(?!json$).+)?|ddd\.config\..+)$/.test(n)) ||
    (names.includes('package.json') && 'ddd' in jsonObject(path.join(root, 'package.json')))
  ) {
    throw new Error(
      'Consolidate DDD settings into .dddrc.json first. Migration does not evaluate executable configuration.',
    );
  }
  const version = config['layout'];
  if (version !== undefined && version !== LAYOUT_VERSION && version !== 3 && version !== 2) {
    throw new Error('Unknown DDD layout version. Check .dddrc.json before migrating.');
  }
  if (config['orm'] && config['orm'] !== 'typeorm')
    throw new Error(
      'This persistence generator supports TypeORM. Keep the existing ORM generator until you select its target layout.',
    );
  const paths = config['paths'] ?? {};
  if (typeof paths !== 'object' || Array.isArray(paths))
    throw new Error('Expected an object in .dddrc.json paths.');
  const selected =
    options.modules ?? (paths as Record<string, unknown>)['modules'] ?? 'src/modules';
  if (typeof selected !== 'string') throw new Error('Expected a string in paths.modules.');
  const modules = relativePath(selected.replace(/^\.\//, '').replace(/\/$/, ''));
  const foundation =
    options.foundation ??
    config['foundation'] ??
    (version === LAYOUT_VERSION ? 'managed' : 'project');
  if (foundation !== 'managed' && foundation !== 'project')
    throw new Error('Use foundation "project" or "managed".');
  const next: Record<string, unknown> = { ...config, layout: LAYOUT_VERSION };
  if (!exists) next['$schema'] = 'https://unpkg.com/nestjs-ddd-cli/ddd.schema.json';
  if (options.modules) next['paths'] = { ...paths, modules };
  if (options.foundation || version !== LAYOUT_VERSION) next['foundation'] = foundation;
  return { modules, foundation, version, config, next };
}

function adoptions(specs: string[], modules: string): Map<string, string> {
  const result = new Map<string, string>();
  for (const spec of specs) {
    const match = /^([^=]+)=([a-z][a-z0-9]*(?:-[a-z0-9]+)*)$/.exec(spec);
    if (!match)
      throw new Error('Use --adopt src/orders=orders for a feature outside the modules folder.');
    const from = relativePath(match[1]!);
    const to = modules + '/' + match[2]!;
    for (const dir of [modules, ...result.keys()]) {
      if (dir === from || dir.startsWith(from + '/') || from.startsWith(dir + '/'))
        throw new Error(`Overlapping feature root: ${from}`);
    }
    if ([...result.values()].includes(to)) throw new Error(`Ambiguous destination ${to}`);
    result.set(from, to);
  }
  return result;
}

function adopt(
  files: ReadonlyMap<string, string>,
  entries: Map<string, string>,
  issues: MigrationIssue[],
) {
  const virtual = new Map(files);
  const original = new Map<string, string>();
  for (const [from, to] of entries) {
    const candidates = [...files.keys()].filter((f) => f.startsWith(from + '/'));
    const present = [...files.keys()].some((f) => f.startsWith(to + '/'));
    if (!candidates.length && present) continue;
    if (present || !candidates.some((f) => f.endsWith('.module.ts'))) {
      issues.push({
        file: from,
        severity: 'error',
        reason: present
          ? 'Destination module already exists.'
          : 'Specify an existing feature containing a Nest module.',
      });
      continue;
    }
    for (const file of candidates) {
      if (!/\.[cm]?[jt]sx?$/.test(file)) {
        issues.push({
          file,
          severity: 'error',
          reason: 'Move non-code assets and their lookups explicitly before adopting this feature.',
        });
        continue;
      }
      const name = to + file.slice(from.length);
      virtual.delete(file);
      virtual.set(name, files.get(file)!);
      original.set(name, file);
    }
  }
  return { virtual, original };
}

function readMap(file?: string): Map<string, string> {
  const overrides = new Map<string, string>();
  if (file)
    for (const [key, value] of Object.entries(jsonObject(path.resolve(file)))) {
      if (typeof value !== 'string')
        throw new Error('Move mappings must be source and destination path strings.');
      overrides.set(relativePath(key), relativePath(value));
    }
  return overrides;
}

function projectMoves(
  files: ReadonlyMap<string, string>,
  modules: string,
  options: MigrationOptions,
  entries: Map<string, string>,
  issues: MigrationIssue[],
): ModuleMove[] {
  const { virtual, original } = adopt(files, entries, issues);
  const prefix = modules + '/';
  if (
    ![...virtual.keys()].some(
      (f) => f.startsWith(prefix) && /^[^/]+\/.+\.[cm]?tsx?$/.test(f.slice(prefix.length)),
    )
  ) {
    issues.push({
      file: modules,
      severity: 'error',
      reason:
        'No module sources found. Choose --path, --modules, or explicitly --adopt src/orders=orders.',
    });
  }
  const mapping = readMap(options.map);
  for (const [key, from] of original) {
    const to = mapping.get(from);
    if (to) {
      mapping.delete(from);
      mapping.set(key, to);
    }
  }
  const planned = planLayout(virtual, modules, mapping);
  issues.push(...planned.issues.map((i) => ({ ...i, file: original.get(i.file) ?? i.file })));
  const moves = planned.moves.map((m) => ({ ...m, from: original.get(m.from) ?? m.from }));
  const mapped = new Set(planned.moves.map((m) => m.from));
  for (const [to, from] of original) if (!mapped.has(to)) moves.push({ from, to, role: 'module' });
  return moves.sort((a, b) => a.from.localeCompare(b.from, 'en'));
}

export function migrationPlan(options: MigrationOptions = {}) {
  const root = fs.realpathSync(options.path ?? process.cwd());
  const { modules, foundation, version, config, next } = settings(root, options);
  const features = adoptions(options.adopt ?? [], modules);
  const before = snapshot(root, modules, [...features.keys()]);
  const { files, issues } = before;
  const moves = projectMoves(files, modules, options, features, issues);
  const updated = new Map(files);
  const imports = rewriteImports(root, files, moves);
  issues.push(...imports.issues);
  for (const [file, text] of imports.updates) updated.set(file, text);
  const references = rewriteReferences(updated, moves, modules);
  issues.push(...references.issues);
  for (const [file, text] of references.updates) updated.set(file, text);
  const modes = new Map<string, number>();
  for (const { from, to } of moves) {
    const value = updated.get(from);
    if (value === undefined || updated.has(to) || !before.modes.has(from)) {
      issues.push({
        file: from,
        severity: 'error',
        reason: 'The source is missing, unsupported or its destination is already occupied.',
      });
      continue;
    }
    modes.set(to, before.modes.get(from)!);
    updated.delete(from);
    updated.set(to, value);
  }

  const registry = planRegistries(updated, modules);
  issues.push(...registry.issues);
  for (const [file, text] of registry.updates) updated.set(file, text);
  for (const file of updated.keys()) {
    if (!file.startsWith(modules + '/')) continue;
    const rel = file
      .slice(modules.length + 1)
      .split('/')
      .slice(1)
      .join('/');
    if (
      LEGACY_MODULE_FOLDERS.some((folder) => rel === folder || rel.startsWith(folder + '/')) &&
      !issues.some((i) => i.file === file && i.severity === 'error')
    ) {
      issues.push({
        file,
        severity: 'error',
        reason: 'A legacy file remains. Supply its destination with --map.',
      });
    }
  }

  if (JSON.stringify(config) !== JSON.stringify(next)) {
    const previous = files.get(settingsFile) ?? '';
    const indent = /\n([ \t]+)"/.exec(previous)?.[1] ?? '  ';
    const newline = previous.includes('\r\n') ? '\r\n' : '\n';
    updated.set(settingsFile, JSON.stringify(next, null, indent).replace(/\n/g, newline) + newline);
  }

  const edits = new Map<string, string | null>();
  for (const file of new Set([...files.keys(), ...updated.keys()])) {
    if (files.get(file) !== updated.get(file)) edits.set(file, updated.get(file) ?? null);
  }
  try {
    preflight(root, before, edits);
  } catch (e) {
    issues.push({ file: modules, severity: 'error', reason: (e as Error).message });
  }
  const planId = fingerprint(before, edits);
  const errors = issues.filter((i) => i.severity === 'error').length;
  const changes = [...edits.keys()].sort().map((file) => ({
    file,
    action: !updated.has(file) ? 'remove' : files.has(file) ? 'edit' : 'create',
  }));
  const report = {
    planId,
    modules,
    layout: { from: version ?? 'unversioned', to: LAYOUT_VERSION },
    foundation,
    moves,
    changes,
    imports: { resolved: imports.resolved, rewritten: imports.rewritten, rebased: imports.rebased },
    references: [...references.updates.keys()].sort(),
    registries: [...registry.updates.keys()].sort(),
    issues,
    errors,
    warnings: issues.length - errors,
  };

  function apply(expected?: string): void {
    if (expected !== undefined && expected !== planId)
      throw new Error('The preview changed. Review a new plan before applying it.');
    if (errors) throw new Error('Resolve all migration errors before applying changes.');
    if (!edits.size) return;
    const now = snapshot(root, modules, [...features.keys()]);
    if (now.issues.length || fingerprint(now, edits) !== planId)
      throw new Error('Source changed during migration. Preview again.');
    applyEdits(root, before, edits, modes, modules);
  }
  return { report, apply };
}
