import { posix as path } from 'node:path';
import ts from 'typescript';
import { ARTIFACTS, LEGACY_MODULE_FOLDERS, REGISTRIES, type ArtifactKind } from '../layout/layout';
import type { LayoutPlan, MigrationIssue, ModuleMove } from './model';
import { relativePath } from './workspace';

// Only the left side describes the old generator. The destination belongs to the
// current generator, including registries that have no artifact of their own.
const oldRoles = new Map<string, ArtifactKind>([
  ['application/domain/entities', 'entity'],
  ['application/domain/aggregates', 'aggregate'],
  ['application/domain/value-objects', 'valueObject'],
  ['application/domain/events', 'domainEvent'],
  ['application/domain/errors', 'domainError'],
  ['application/domain/exceptions', 'domainError'],
  ['application/domain/constants', 'constants'],
  ['application/domain/enums', 'vocabulary'],
  ['application/domain/vocabularies', 'vocabulary'],
  ['application/domain/policies', 'policy'],
  ['application/domain/specifications', 'specification'],
  ['application/domain/services', 'domainService'],
  ['application/domain/ports', 'domainPort'],
  ['application/domain/interfaces', 'domainPort'],
  ['domain/interfaces', 'domainPort'],
  ['application/domain/read-models', 'readModel'],
  ['application/domain/commands', 'command'],
  ['application/domain/queries', 'query'],
  ['application/domain/gateways', 'gatewayPort'],
  ['application/domain/repositories', 'repositoryPort'],
  ['domain/repositories', 'repositoryPort'],
  ['domain/gateways', 'gatewayPort'],
  ['domain/enums', 'vocabulary'],
  ['application/domain/usecases', 'useCase'],
  ['application/domain/use-cases', 'useCase'],
  ['domain/usecases', 'useCase'],
  ['domain/use-cases', 'useCase'],
  ['application/usecases', 'useCase'],
  ['usecases', 'useCase'],
  ['use-cases', 'useCase'],
  ['application/services/projections', 'projection'],
  ['application/services', 'orchestrator'],
  ['application/presenters', 'responseMapper'],
  ['services', 'orchestrator'],
  ['application/domain/event-listeners', 'eventHandler'],
  ['application/domain/event-handlers', 'eventHandler'],
  ['application/listeners', 'eventHandler'],
  ['application/events/handlers', 'eventHandler'],
  ['commands/handlers', 'commandHandler'],
  ['queries/handlers', 'queryHandler'],
  ['application/commands/handlers', 'commandHandler'],
  ['application/queries/handlers', 'queryHandler'],
  ['application/handlers/commands', 'commandHandler'],
  ['application/handlers/queries', 'queryHandler'],
  ['application/command-handlers', 'commandHandler'],
  ['application/query-handlers', 'queryHandler'],
  ['commands', 'command'],
  ['queries', 'query'],
  ['application/controllers', 'controller'],
  ['controllers', 'controller'],
  ['application/guards', 'httpGuard'],
  ['guards', 'httpGuard'],
  ['application/consumers', 'consumer'],
  ['application/jobs', 'job'],
  ['application/workers', 'worker'],
  ['application/graphql/resolvers', 'graphqlResolver'],
  ['application/graphql/inputs', 'graphqlInput'],
  ['application/graphql/types', 'graphqlType'],
  ['resolvers', 'graphqlResolver'],
  ['infrastructure/orm-entities', 'ormEntity'],
  ['infrastructure/entities', 'ormEntity'],
  ['infrastructure/typeorm/entities', 'ormEntity'],
  ['infrastructure/persistence/typeorm/entities', 'ormEntity'],
  ['infrastructure/mappers', 'persistenceMapper'],
  ['infrastructure/repositories', 'typeOrmRepository'],
  ['infrastructure/readers', 'typeOrmReader'],
  ['infrastructure/seeders', 'seeder'],
  ['infrastructure/processors', 'worker'],
  ['seed', 'seeder'],
]);

const preservedFolders = new Map([
  ['application/domain/state', 'domain/state'],
  ['application/domain/types', 'domain/types'],
  ['application/filters', 'transport/http/filters'],
  ['application/decorators', 'transport/http/decorators'],
  ['application/interceptors', 'transport/http/interceptors'],
  ['application/middleware', 'transport/http/middleware'],
  ['application/graphql/args', path.join(path.dirname(ARTIFACTS.graphqlInput.folder), 'args')],
  ['infrastructure/adapters', REGISTRIES.providerAdapters.folder],
  ['infrastructure/gateways', REGISTRIES.providerAdapters.folder],
  ['infrastructure/clients', REGISTRIES.providerAdapters.folder],
  ['providers', REGISTRIES.providerAdapters.folder],
]);
const dtoFolder = path.dirname(ARTIFACTS.requestDto.folder);
const dtoPath = /^(?:application\/)?dtos?(?:\/(requests?|responses?))?(?:\/(.+))?$/;
const scripts =
  /(\.(?:(?:e2e|integration|unit)[.-])?(?:spec|test))?(\.(?:d\.)?(?:[cm]?[jt]s|[jt]sx))$/;

interface Placement {
  folder: string;
  stem: string;
  role: string;
  warning?: string;
}

// Consult file suffixes only in mixed or flat legacy folders. In a role
// folder the explicit placement takes precedence (e.g. GraphQL vs HTTP).
const serviceRoles: readonly ArtifactKind[] = [
  'repositoryPort',
  'gatewayPort',
  'domainPort',
  'httpGuard',
  'worker',
  'job',
  'orchestrator',
  'useCase',
  'policy',
  'readModel',
];
const flatRoles: readonly ArtifactKind[] = [
  ...serviceRoles,
  'consumer',
  'domainEvent',
  'valueObject',
  'controller',
  'command',
  'query',
  'entity',
  'ormEntity',
  'aggregate',
  'domainService',
  'domainError',
  'vocabulary',
  'specification',
  'constants',
  'integrationEvent',
];

const oldSuffixes: Partial<Record<ArtifactKind, RegExp>> = {
  domainPort: /\.interface$/,
  domainService: /\.service$/,
  domainError: /\.exception$/,
  gatewayPort: /\.gateway(?:\.interface)?$/,
  repositoryPort: /\.repository(?:\.interface)?$/,
  vocabulary: /\.enums?$/,
  useCase: /\.usecase$/,
  orchestrator: /\.service$/,
  commandHandler: /\.command[.-]handler$/,
  queryHandler: /\.query[.-]handler$/,
  eventHandler: /(?:\.event)?\.(?:handler|listener)$/,
  typeOrmRepository: /\.repository$/,
  typeOrmReader: /\.reader$/,
  persistenceMapper: /\.mapper$/,
  ormEntity: /\.entity$/,
  aggregate: /\.entity$/,
  filterDto: /-filter\.dto$/,
  requestDto: /(?:-request)?\.dto$|\.request$/,
  responseDto: /(?:-response)?\.dto$|\.response$/,
  responseMapper: /\.presenter$/,
};

function artifact(kind: ArtifactKind, stem: string): Placement {
  const { folder, fileSuffix } = ARTIFACTS[kind];
  const suffix = oldSuffixes[kind];
  const keep = stem.endsWith(fileSuffix) && kind !== 'queryHandler' && kind !== 'commandHandler';
  return { folder, stem: suffix && !keep ? stem.replace(suffix, fileSuffix) : stem, role: kind };
}

/** Inspect declarations only. A comment or a spec's mock must not select a different adapter. */
function declarations(text: string) {
  const file = ts.createSourceFile('source.ts', text, ts.ScriptTarget.Latest);
  const classes = file.statements.filter(ts.isClassDeclaration);
  const decorators = new Set<string>();
  const aliases = new Map<string, string>();
  const imports = new Set<string>();
  for (const node of file.statements) {
    if (!ts.isImportDeclaration(node) || !ts.isStringLiteral(node.moduleSpecifier)) continue;
    imports.add(node.moduleSpecifier.text);
    const bindings = node.importClause?.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) {
      for (const item of bindings.elements) {
        if (item.propertyName) aliases.set(item.name.text, item.propertyName.text);
      }
    }
  }
  for (const declaration of classes) {
    for (const decorator of ts.getDecorators(declaration) ?? []) {
      const expression = decorator.expression;
      const name = ts.isCallExpression(expression) ? expression.expression : expression;
      if (ts.isIdentifier(name)) decorators.add(aliases.get(name.text) ?? name.text);
      else if (ts.isPropertyAccessExpression(name)) decorators.add(name.name.text);
    }
  }
  return {
    decorators,
    imports,
    repositoryContract:
      classes.length === 0 &&
      file.statements.some(
        (node) =>
          (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) &&
          node.name.text.endsWith('Repository'),
      ),
    aggregate: classes.some((declaration) =>
      declaration.heritageClauses?.some(
        (clause) =>
          clause.token === ts.SyntaxKind.ExtendsKeyword &&
          clause.types.some((base) => /(?:^|\.)AggregateRoot$/.test(base.expression.getText(file))),
      ),
    ),
    names: file.statements.flatMap((node) =>
      (ts.isClassDeclaration(node) ||
        ts.isInterfaceDeclaration(node) ||
        ts.isTypeAliasDeclaration(node)) &&
      node.name
        ? [node.name.text]
        : [],
    ),
  };
}

function dto(stem: string, folder: string | undefined, source: string): Placement {
  if (folder?.startsWith('response')) return artifact('responseDto', stem);
  if (/(?:^|[.-])filter\.dto$/.test(stem)) return artifact('filterDto', stem);
  if (folder?.startsWith('request')) return artifact('requestDto', stem);
  const placement = { folder: dtoFolder, stem, role: 'dto' };
  if (stem === 'index') return placement;
  const { names } = declarations(source);
  const output =
    /(?:^|[.-])response(?:\.dto)?$/.test(stem) ||
    names.some((name) => /(?:Response|Output|Result)Dto$/.test(name));
  const input =
    /(?:^|[.-])(?:request|query|input)(?:\.dto)?$/.test(stem) ||
    names.some((name) => /(?:Request|Query|Input|Filter)Dto$/.test(name));
  if (output && !input) return artifact('responseDto', stem);
  if (!output && (input || /^(?:create|update|patch|delete)-/.test(stem))) {
    return artifact('requestDto', stem);
  }
  return { ...placement, warning: 'DTO direction is unclear. Kept in the common HTTP DTO folder.' };
}

function handler(stem: string, source: string): Placement | undefined {
  const { decorators, names } = declarations(source);
  const is = (role: string) => decorators.has(role) || names.some((name) => name.endsWith(role));
  const matches = [
    /\.command[.-]handler$/.test(stem) || is('CommandHandler'),
    /\.query[.-]handler$/.test(stem) || is('QueryHandler'),
    /\.event[.-]handler$/.test(stem) || is('EventHandler') || is('EventsHandler'),
  ];
  if (matches.filter(Boolean).length !== 1) return undefined;
  if (matches[0]) return artifact('commandHandler', stem);
  if (matches[1]) return artifact('queryHandler', stem);
  return artifact('eventHandler', stem);
}

function inRole(kind: ArtifactKind, stem: string, source: string): Placement {
  if (stem === 'index') return artifact(kind, stem);
  switch (kind) {
    case 'entity': {
      const { aggregate, decorators } = declarations(source);
      if (
        stem.endsWith('.orm-entity') ||
        decorators.has('Entity') ||
        decorators.has('ViewEntity') ||
        decorators.has('ChildEntity')
      )
        return artifact('ormEntity', stem);
      if (stem.endsWith('.aggregate') || aggregate) return artifact('aggregate', stem);
      break;
    }
    case 'domainPort':
      if (/\.repository(?:\.interface)?$/.test(stem)) return artifact('repositoryPort', stem);
      return artifact(kind, stem);
    case 'typeOrmReader':
    case 'typeOrmRepository': {
      const { repositoryContract, imports } = declarations(source);
      if (/\.repository\.(?:interface|port)$/.test(stem) || repositoryContract) {
        return artifact('repositoryPort', stem);
      }
      if (
        imports.has('typeorm') ||
        imports.has('@nestjs/typeorm') ||
        stem.endsWith(ARTIFACTS[kind].fileSuffix)
      )
        return artifact(kind, stem);
      // Version 3 also emitted Prisma implementations with the same suffix.
      return {
        folder: ARTIFACTS[kind].folder,
        stem,
        role: kind === 'typeOrmReader' ? 'reader' : 'repository',
      };
    }
    case 'controller':
      if (stem.endsWith('.webhook.controller')) return artifact('webhookController', stem);
      break;
    case 'domainEvent':
      if (stem.endsWith('.integration-event')) return artifact('integrationEvent', stem);
      if (/\.event[.-]handler$/.test(stem)) return artifact('eventHandler', stem);
      break;
    case 'domainService':
    case 'orchestrator': {
      const role = serviceRoles.find((key) => stem.endsWith(ARTIFACTS[key].fileSuffix));
      if (role) return artifact(role, stem);
      if (stem.endsWith('.usecase')) return artifact('useCase', stem);
      if (kind === 'domainService') {
        const { imports } = declarations(source);
        if (
          [...imports].some((item) =>
            /(?:^|\/)(?:typeorm|@prisma|infrastructure|persistence|use-?cases|orchestrators|@nestjs\/cqrs)(?:\/|$)/.test(
              item,
            ),
          )
        ) {
          return {
            ...artifact('orchestrator', stem),
            warning:
              'Legacy service imports application or persistence code. Verify its orchestration role.',
          };
        }
      }
      return artifact(kind, stem);
    }
  }
  return artifact(kind, stem);
}

function destination(dir: string, stem: string, source: string): Placement | undefined {
  const match = dtoPath.exec(dir);
  if (match) {
    const target = dto(stem, match[1], source);
    return { ...target, folder: path.join(target.folder, match[2] ?? '') };
  }
  if (dir === 'application/domain' && stem === 'index') {
    return { folder: path.dirname(ARTIFACTS.entity.folder), stem, role: 'domain' };
  }
  if (dir === 'application/graphql') {
    if (stem.endsWith('.type')) return artifact('graphqlType', stem);
    if (stem.endsWith('.input')) return artifact('graphqlInput', stem);
    return artifact('graphqlResolver', stem);
  }
  if (
    dir === 'application/handlers' ||
    dir === 'handlers' ||
    dir === 'application/domain/handlers'
  ) {
    return handler(stem, source);
  }
  if (dir === ARTIFACTS.command.folder && /\.command[.-]handler$/.test(stem)) {
    return inRole('commandHandler', stem, source);
  }
  if (dir === ARTIFACTS.query.folder && /\.query[.-]handler$/.test(stem)) {
    return inRole('queryHandler', stem, source);
  }
  if (dir === 'entities') return inRole('entity', stem, source);
  if (dir === '.' || dir === 'application' || dir === 'application/domain' || dir === 'domain') {
    const kind = flatRoles.find((key) => stem.endsWith(ARTIFACTS[key].fileSuffix));
    if (kind) return inRole(kind, stem, source);
    if (stem.endsWith('.usecase')) return artifact('useCase', stem);
    if (stem.endsWith('.dto')) return dto(stem, undefined, source);
    if (stem.endsWith('.service'))
      return inRole(dir.endsWith('domain') ? 'domainService' : 'orchestrator', stem, source);
    if (stem.endsWith('handler')) return handler(stem, source);
  }
  // Retain nested namespaces and __tests__ paths under each role.
  for (let parent = dir; parent !== '.'; parent = path.dirname(parent)) {
    const kind = oldRoles.get(parent);
    const folder = preservedFolders.get(parent);
    if (kind) {
      const target = inRole(kind, stem, source);
      return { ...target, folder: path.join(target.folder, dir.slice(parent.length)) };
    }
    if (folder) return { folder: path.join(folder, dir.slice(parent.length)), stem, role: folder };
  }
  return undefined;
}

function folded(value: string): string {
  return value.normalize('NFC').toLowerCase();
}

/** Refuse both sides of a conflict. No alternate names, silent overwrites or order-dependent winners. */
function safeMoves(
  paths: readonly string[],
  moves: ModuleMove[],
  issues: MigrationIssue[],
): ModuleMove[] {
  if (!moves.length) return [];
  const occupied = new Map<string, string>();
  const directories = new Map<string, string>();
  const ambiguousSources = new Set<string>();
  for (const file of paths) {
    const key = folded(file);
    if (occupied.has(key)) ambiguousSources.add(key);
    occupied.set(key, file);
    for (let dir = path.dirname(file); dir !== '.' && dir !== '/'; dir = path.dirname(dir)) {
      directories.set(folded(dir), dir);
    }
  }
  // Index the whole plan first. A later file can be an earlier target's parent.
  const targets = new Map(moves.map(({ from, to }) => [folded(to), from]));
  const conflicts = new Set<string>();
  for (const { from, to } of moves) {
    const key = folded(to);
    if (ambiguousSources.has(folded(from))) {
      conflicts.add(key);
      issues.push({
        severity: 'error',
        file: from,
        reason: 'Conflicting source paths differ only by case or Unicode normalization.',
      });
      continue;
    }
    const claim = targets.get(key);
    const other = occupied.get(key) ?? directories.get(key) ?? (claim === from ? undefined : claim);
    if (other) {
      conflicts.add(key);
      issues.push({
        severity: 'error',
        file: from,
        reason:
          other === to
            ? `Destination ${to} already exists.`
            : `Destination ${to} conflicts with ${other}.`,
      });
    }
    for (let dir = path.dirname(to); dir !== '.'; dir = path.dirname(dir)) {
      const folderKey = folded(dir);
      const existing = directories.get(folderKey);
      const parent =
        occupied.get(folderKey) ??
        targets.get(folderKey) ??
        (existing === dir ? undefined : existing);
      if (parent) {
        conflicts.add(key);
        conflicts.add(folderKey);
        issues.push({
          severity: 'error',
          file: from,
          reason: `Destination folder ${dir} conflicts with ${parent}.`,
        });
        break;
      }
      directories.set(folderKey, dir);
    }
  }
  return moves.filter(({ to }) => !conflicts.has(folded(to)));
}

function normalized(file: string): boolean {
  try {
    return relativePath(file) === file;
  } catch {
    return false;
  }
}

function manualIssue(from: string, to: string, prefix: string): string | undefined {
  if (!normalized(from) || !normalized(to))
    return 'Map entries must use normalized project-relative POSIX paths.';
  const slash = from.indexOf('/', prefix.length);
  if (
    !from.startsWith(prefix) ||
    slash <= prefix.length ||
    !to.startsWith(from.slice(0, slash + 1))
  ) {
    return 'Both map paths must be inside the same module.';
  }
  if (!scripts.test(from) || !scripts.test(to))
    return 'Only source code files can be moved by a map.';
  if (from === to) return 'Map source and destination must differ.';
  return undefined;
}

/** A deterministic, read-only plan. Imports are resolved against these exact file moves. */
export function planLayout(
  files: ReadonlyMap<string, string>,
  modulesRoot: string,
  overrides: ReadonlyMap<string, string> = new Map(),
): LayoutPlan {
  const issues: MigrationIssue[] = [];
  const moves: ModuleMove[] = [];
  const root = path.normalize(modulesRoot).replace(/\/$/, '');
  if (
    !modulesRoot ||
    modulesRoot.split('/').includes('..') ||
    (root !== '.' && !normalized(root))
  ) {
    return {
      moves,
      issues: [
        {
          severity: 'error',
          file: modulesRoot,
          reason: 'Expected a project-relative modules path.',
        },
      ],
    };
  }
  const prefix = root === '.' ? '' : root + '/';
  // An explicit choice resolves just one source. On a repeated run the
  // destination must not be reclassified, even if it has an unusual name.
  const handled = new Set<string>();
  for (const from of [...overrides.keys()].sort()) {
    const to = overrides.get(from) ?? '';
    handled.add(from);
    const reason = manualIssue(from, to, prefix);
    if (reason) issues.push({ severity: 'error', file: from, reason });
    else if (files.has(from)) moves.push({ from, to, role: 'manual' });
    else if (files.has(to)) handled.add(to);
    else
      issues.push({
        severity: 'error',
        file: from,
        reason: 'Mapped source and destination are both missing.',
      });
  }
  const paths = [...files.keys()].sort();
  for (const from of paths) {
    if (!from.startsWith(prefix) || handled.has(from)) continue;
    const relative = from.slice(prefix.length);
    const slash = relative.indexOf('/');
    if (slash < 1) continue;
    if (!normalized(from)) {
      issues.push({
        severity: 'error',
        file: from,
        reason: 'Expected a normalized project-relative path.',
      });
      continue;
    }
    const local = relative.slice(slash + 1);
    const dir = path.dirname(local);
    const legacy = LEGACY_MODULE_FOLDERS.some(
      (folder) => dir === folder || dir.startsWith(folder + '/'),
    );
    const name = path.basename(local);
    const extension = scripts.exec(name);
    if (!extension) {
      if (legacy)
        issues.push({
          severity: 'error',
          file: from,
          reason: 'Move this legacy asset and its consumers explicitly.',
        });
      continue;
    }
    const stem = name.slice(0, extension.index);
    const subject = extension[1] ? path.join(path.dirname(from), stem + extension[2]) : from;
    const source = files.get(subject) ?? files.get(subject.replace('/__tests__/', '/')) ?? '';
    const placement = destination(dir, stem, source);
    if (!placement) {
      const ambiguousHandler =
        (/^(?:application\/)?handlers$/.test(dir) && stem !== 'index') ||
        ((dir === '.' || dir === 'application') && stem.endsWith('.handler'));
      if (legacy || ambiguousHandler) {
        issues.push({
          severity: 'error',
          file: from,
          reason: 'Ambiguous legacy role. Choose its destination before migrating.',
        });
      }
      continue;
    }
    const folder = path.join(prefix, relative.slice(0, slash), placement.folder);
    // A partially migrated project may have kept its implementation's original
    // suffix. Keep a stranded spec beside its exact counterpart in the new role.
    const companion =
      extension[1] &&
      !source &&
      placement.stem !== stem &&
      files.has(path.join(folder, stem + extension[2])) &&
      !files.has(path.join(folder, placement.stem + extension[2]));
    const to = path.join(folder, (companion ? stem : placement.stem) + extension[0]);
    if (placement.warning)
      issues.push({ severity: 'warning', file: from, reason: placement.warning });
    if (to !== from) moves.push({ from, to, role: placement.role });
  }
  moves.sort((left, right) => (left.from < right.from ? -1 : left.from > right.from ? 1 : 0));
  return { moves: safeMoves(paths, moves, issues), issues };
}
