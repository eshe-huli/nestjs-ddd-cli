import * as fs from 'fs';
import * as path from 'path';
import { DddConfig, loadConfigSync } from '../utils/config.utils';
import { toCamelCase, toKebabCase, toPascalCase } from '../utils/naming.utils';

/**
 * The one place that knows where every generated item lives (SHAPE). Commands
 * ask it for folders, file names, class names, import paths and registries;
 * none of them computes a path itself. The folders follow the 4.0 structure:
 * src/modules/<m>/{contracts,domain,application,infrastructure,transport},
 * src/shared (kernel), src/platform (plumbing), src/connectors (outside
 * systems) and src/migrations.
 */
export const LAYOUT_VERSION = 4;

export interface LayoutRoots {
  base: string;
  src: string;
  modules: string;
  shared: string;
  platform: string;
  connectors: string;
  migrations: string;
  test: string;
}

export function resolveRoots(basePath: string, config: DddConfig): LayoutRoots {
  const base = path.resolve(basePath);
  return {
    base,
    src: path.join(base, 'src'),
    modules: path.join(base, config.paths.modules),
    shared: path.join(base, config.paths.shared),
    platform: path.join(base, config.paths.platform),
    connectors: path.join(base, config.paths.connectors),
    migrations: path.join(base, config.paths.migrations),
    test: path.join(base, 'test'),
  };
}

/** Where a module registers what it holds: each role folder keeps one array in its index.ts. */
export type RegistrySlot = 'controllers' | 'providers' | 'orm-entities';

export interface RegistrySpec {
  folder: string;
  arrayName: string;
  slot: RegistrySlot;
}

export const REGISTRIES = {
  controllers: {
    folder: 'transport/http/controllers',
    arrayName: 'Controllers',
    slot: 'controllers',
  },
  webhookControllers: {
    folder: 'transport/webhooks',
    arrayName: 'WebhookControllers',
    slot: 'controllers',
  },
  commandHandlers: {
    folder: 'application/commands',
    arrayName: 'CommandHandlers',
    slot: 'providers',
  },
  queryHandlers: { folder: 'application/queries', arrayName: 'QueryHandlers', slot: 'providers' },
  useCases: { folder: 'application/use-cases', arrayName: 'UseCases', slot: 'providers' },
  eventHandlers: {
    folder: 'application/event-handlers',
    arrayName: 'EventHandlers',
    slot: 'providers',
  },
  orchestrators: {
    folder: 'application/orchestrators',
    arrayName: 'Orchestrators',
    slot: 'providers',
  },
  projections: { folder: 'application/projections', arrayName: 'Projections', slot: 'providers' },
  domainServices: {
    folder: 'domain/services',
    arrayName: 'DomainServiceProviders',
    slot: 'providers',
  },
  ormEntities: {
    folder: 'infrastructure/persistence/orm-entities',
    arrayName: 'OrmEntities',
    slot: 'orm-entities',
  },
  repositories: {
    folder: 'infrastructure/persistence/repositories',
    arrayName: 'RepositoryProviders',
    slot: 'providers',
  },
  readers: {
    folder: 'infrastructure/persistence/readers',
    arrayName: 'ReaderProviders',
    slot: 'providers',
  },
  projectionStores: {
    folder: 'infrastructure/persistence/projection-stores',
    arrayName: 'ProjectionStoreProviders',
    slot: 'providers',
  },
  seeders: {
    folder: 'infrastructure/persistence/seeders',
    arrayName: 'Seeders',
    slot: 'providers',
  },
  providerAdapters: {
    folder: 'infrastructure/providers',
    arrayName: 'ProviderAdapters',
    slot: 'providers',
  },
  consumers: { folder: 'transport/messaging/consumers', arrayName: 'Consumers', slot: 'providers' },
  jobs: { folder: 'transport/jobs', arrayName: 'Jobs', slot: 'providers' },
  workers: { folder: 'transport/workers', arrayName: 'Workers', slot: 'providers' },
  inProcessAdapters: {
    folder: 'transport/in-process',
    arrayName: 'InProcessAdapters',
    slot: 'providers',
  },
  resolvers: { folder: 'transport/graphql/resolvers', arrayName: 'Resolvers', slot: 'providers' },
} as const satisfies Record<string, RegistrySpec>;

export type RegistryKey = keyof typeof REGISTRIES;

interface ArtifactSpec {
  /** Folder relative to the module root. */
  folder: string;
  /** Appended to the kebab-case base name, without ".ts". */
  fileSuffix: string;
  /** Appended to the PascalCase base name. */
  classSuffix: string;
  /** Suffix of the DI token, for ports. */
  tokenSuffix?: string;
  registry?: RegistryKey;
}

export const ARTIFACTS = {
  integrationEvent: {
    folder: 'contracts/events',
    fileSuffix: '.integration-event',
    classSuffix: 'IntegrationEvent',
  },
  publishedPort: {
    folder: 'contracts/ports',
    fileSuffix: '.port',
    classSuffix: 'Port',
    tokenSuffix: '',
  },

  aggregate: { folder: 'domain/aggregates', fileSuffix: '.aggregate', classSuffix: 'Aggregate' },
  entity: { folder: 'domain/entities', fileSuffix: '.entity', classSuffix: 'Entity' },
  valueObject: {
    folder: 'domain/value-objects',
    fileSuffix: '.value-object',
    classSuffix: 'ValueObject',
  },
  vocabulary: { folder: 'domain/vocabularies', fileSuffix: '.vocabulary', classSuffix: '' },
  constants: { folder: 'domain/constants', fileSuffix: '.constants', classSuffix: '' },
  policy: { folder: 'domain/policies', fileSuffix: '.policy', classSuffix: 'Policy' },
  specification: {
    folder: 'domain/policies',
    fileSuffix: '.specification',
    classSuffix: 'Specification',
  },
  domainService: {
    folder: 'domain/services',
    fileSuffix: '.domain-service',
    classSuffix: 'DomainService',
    registry: 'domainServices',
  },
  domainError: { folder: 'domain/errors', fileSuffix: '.error', classSuffix: 'Error' },
  domainEvent: { folder: 'domain/events', fileSuffix: '.event', classSuffix: 'Event' },
  repositoryPort: {
    folder: 'domain/ports',
    fileSuffix: '.repository.port',
    classSuffix: 'RepositoryPort',
    tokenSuffix: '_REPOSITORY',
  },
  gatewayPort: {
    folder: 'domain/ports',
    fileSuffix: '.gateway.port',
    classSuffix: 'GatewayPort',
    tokenSuffix: '_GATEWAY',
  },
  domainPort: { folder: 'domain/ports', fileSuffix: '.port', classSuffix: 'Port', tokenSuffix: '' },

  command: { folder: 'application/commands', fileSuffix: '.command', classSuffix: 'Command' },
  commandHandler: {
    folder: 'application/commands',
    fileSuffix: '.handler',
    classSuffix: 'Handler',
    registry: 'commandHandlers',
  },
  query: { folder: 'application/queries', fileSuffix: '.query', classSuffix: 'Query' },
  queryHandler: {
    folder: 'application/queries',
    fileSuffix: '.handler',
    classSuffix: 'Handler',
    registry: 'queryHandlers',
  },
  useCase: {
    folder: 'application/use-cases',
    fileSuffix: '.use-case',
    classSuffix: 'UseCase',
    registry: 'useCases',
  },
  orchestrator: {
    folder: 'application/orchestrators',
    fileSuffix: '.orchestrator',
    classSuffix: 'Orchestrator',
    registry: 'orchestrators',
  },
  orchestratorState: {
    folder: 'application/orchestrators',
    fileSuffix: '.state',
    classSuffix: 'State',
  },
  eventHandler: {
    folder: 'application/event-handlers',
    fileSuffix: '.event-handler',
    classSuffix: 'EventHandler',
    registry: 'eventHandlers',
  },
  operationKey: {
    folder: 'application/operations',
    fileSuffix: '.operation-key',
    classSuffix: 'OperationKey',
  },
  integrationEventMapper: {
    folder: 'application/mappers',
    fileSuffix: '.integration-event-mapper',
    classSuffix: 'IntegrationEventMapper',
  },
  readModel: {
    folder: 'application/read-models',
    fileSuffix: '.read-model',
    classSuffix: 'ReadModel',
  },
  projection: {
    folder: 'application/projections',
    fileSuffix: '.projection',
    classSuffix: 'Projection',
    registry: 'projections',
  },
  applicationPort: {
    folder: 'application/ports',
    fileSuffix: '.port',
    classSuffix: 'Port',
    tokenSuffix: '',
  },

  moduleConfig: { folder: 'infrastructure/config', fileSuffix: '.config', classSuffix: 'Config' },
  ormEntity: {
    folder: 'infrastructure/persistence/orm-entities',
    fileSuffix: '.orm-entity',
    classSuffix: 'OrmEntity',
    registry: 'ormEntities',
  },
  persistenceMapper: {
    folder: 'infrastructure/persistence/mappers',
    fileSuffix: '.persistence-mapper',
    classSuffix: 'PersistenceMapper',
  },
  typeOrmRepository: {
    folder: 'infrastructure/persistence/repositories',
    fileSuffix: '.typeorm.repository',
    classSuffix: 'TypeOrmRepository',
    registry: 'repositories',
  },
  typeOrmReader: {
    folder: 'infrastructure/persistence/readers',
    fileSuffix: '.typeorm.reader',
    classSuffix: 'TypeOrmReader',
    registry: 'readers',
  },
  projectionStore: {
    folder: 'infrastructure/persistence/projection-stores',
    fileSuffix: '.typeorm.projection-store',
    classSuffix: 'TypeOrmProjectionStore',
    registry: 'projectionStores',
  },
  seeder: {
    folder: 'infrastructure/persistence/seeders',
    fileSuffix: '.seeder',
    classSuffix: 'Seeder',
    registry: 'seeders',
  },
  providerResolver: {
    folder: 'infrastructure/providers',
    fileSuffix: '.resolver',
    classSuffix: 'Resolver',
  },

  controller: {
    folder: 'transport/http/controllers',
    fileSuffix: '.controller',
    classSuffix: 'Controller',
    registry: 'controllers',
  },
  requestDto: {
    folder: 'transport/http/dto/requests',
    fileSuffix: '.request.dto',
    classSuffix: 'RequestDto',
  },
  filterDto: {
    folder: 'transport/http/dto/requests',
    fileSuffix: '.filter.dto',
    classSuffix: 'FilterDto',
  },
  responseDto: {
    folder: 'transport/http/dto/responses',
    fileSuffix: '.response.dto',
    classSuffix: 'ResponseDto',
  },
  requestMapper: {
    folder: 'transport/http/mappers',
    fileSuffix: '.request-mapper',
    classSuffix: 'RequestMapper',
  },
  responseMapper: {
    folder: 'transport/http/mappers',
    fileSuffix: '.response-mapper',
    classSuffix: 'ResponseMapper',
  },
  httpGuard: { folder: 'transport/http/guards', fileSuffix: '.guard', classSuffix: 'Guard' },
  consumer: {
    folder: 'transport/messaging/consumers',
    fileSuffix: '.consumer',
    classSuffix: 'Consumer',
    registry: 'consumers',
  },
  message: {
    folder: 'transport/messaging/messages',
    fileSuffix: '.message',
    classSuffix: 'Message',
  },
  webhookController: {
    folder: 'transport/webhooks',
    fileSuffix: '.webhook.controller',
    classSuffix: 'WebhookController',
    registry: 'webhookControllers',
  },
  webhookGuard: { folder: 'transport/webhooks/guards', fileSuffix: '.guard', classSuffix: 'Guard' },
  job: { folder: 'transport/jobs', fileSuffix: '.job', classSuffix: 'Job', registry: 'jobs' },
  worker: {
    folder: 'transport/workers',
    fileSuffix: '.worker',
    classSuffix: 'Worker',
    registry: 'workers',
  },
  inProcessAdapter: {
    folder: 'transport/in-process',
    fileSuffix: '.adapter',
    classSuffix: 'Adapter',
    registry: 'inProcessAdapters',
  },
  graphqlResolver: {
    folder: 'transport/graphql/resolvers',
    fileSuffix: '.resolver',
    classSuffix: 'Resolver',
    registry: 'resolvers',
  },
  graphqlInput: { folder: 'transport/graphql/inputs', fileSuffix: '.input', classSuffix: 'Input' },
  graphqlType: { folder: 'transport/graphql/types', fileSuffix: '.type', classSuffix: 'Type' },
} as const satisfies Record<string, ArtifactSpec>;

export type ArtifactKind = keyof typeof ARTIFACTS;

export interface Artifact {
  kind: ArtifactKind | 'providerAdapter' | 'providerMapper';
  /** Absolute file path. */
  filePath: string;
  /** Absolute folder path. */
  folderPath: string;
  /** File name without folder, e.g. "capture-payment.handler.ts". */
  fileName: string;
  className: string;
  /** DI token for ports, e.g. "PAYMENT_REPOSITORY". */
  token: string;
  /** Alias import path, e.g. "@modules/payments/application/commands/capture-payment.handler". */
  importPath: string;
  registry?: RegistryKey;
}

export function toConstantCase(value: string): string {
  return toKebabCase(value).replace(/-/g, '_').toUpperCase();
}

export class ModuleLayout {
  readonly name: string;
  readonly pascal: string;
  readonly camel: string;
  readonly root: string;

  constructor(
    readonly roots: LayoutRoots,
    moduleName: string,
  ) {
    this.name = toKebabCase(moduleName);
    this.pascal = toPascalCase(this.name);
    this.camel = toCamelCase(this.name);
    this.root = path.join(roots.modules, this.name);
  }

  get moduleFile(): string {
    return path.join(this.root, `${this.name}.module.ts`);
  }

  get moduleClass(): string {
    return `${this.pascal}Module`;
  }

  get indexFile(): string {
    return path.join(this.root, 'index.ts');
  }

  get contractsIndexFile(): string {
    return path.join(this.root, 'contracts', 'index.ts');
  }

  get importRoot(): string {
    return `@modules/${this.name}`;
  }

  folder(relative: string): string {
    return path.join(this.root, relative);
  }

  /**
   * Resolves one item. For provider adapters and mappers, pass the provider
   * as the sub-folder: artifact('providerAdapter', 'wave-payment', 'wave').
   */
  artifact(kind: ArtifactKind, baseName: string, subFolder?: string): Artifact {
    const spec: ArtifactSpec = ARTIFACTS[kind];
    const base = toKebabCase(baseName);
    const folder = subFolder ? `${spec.folder}/${toKebabCase(subFolder)}` : spec.folder;
    const fileName = `${base}${spec.fileSuffix}.ts`;
    const className = `${toPascalCase(base)}${spec.classSuffix}`;
    return {
      kind,
      filePath: path.join(this.root, folder, fileName),
      folderPath: path.join(this.root, folder),
      fileName,
      className,
      token: `${toConstantCase(base)}${spec.tokenSuffix ?? ''}`,
      importPath: `${this.importRoot}/${folder}/${base}${spec.fileSuffix}`,
      registry: spec.registry,
    };
  }

  /** A provider's module-side adapter and mapper: infrastructure/providers/<provider>/. */
  providerArtifact(role: 'adapter' | 'mapper', provider: string, capability: string): Artifact {
    const providerKebab = toKebabCase(provider);
    const base = `${providerKebab}-${toKebabCase(capability)}`;
    const folder = `infrastructure/providers/${providerKebab}`;
    const fileName = `${base}.${role}.ts`;
    const className = `${toPascalCase(base)}${role === 'adapter' ? 'Adapter' : 'Mapper'}`;
    return {
      kind: role === 'adapter' ? 'providerAdapter' : 'providerMapper',
      filePath: path.join(this.root, folder, fileName),
      folderPath: path.join(this.root, folder),
      fileName,
      className,
      token: toConstantCase(base),
      importPath: `${this.importRoot}/${folder}/${base}.${role}`,
      registry: role === 'adapter' ? 'providerAdapters' : undefined,
    };
  }

  registry(key: RegistryKey): { spec: RegistrySpec; indexFile: string } {
    const spec: RegistrySpec = REGISTRIES[key];
    return { spec, indexFile: path.join(this.root, spec.folder, 'index.ts') };
  }

  /** Import path of a registry index from the module file, relative ("./application/commands"). */
  registryImport(key: RegistryKey): string {
    return `./${REGISTRIES[key].folder}`;
  }
}

/** Kernel paths: src/shared/<ring>/<folder>/<file>. */
export function sharedPath(roots: LayoutRoots, ...segments: string[]): string {
  return path.join(roots.shared, ...segments);
}

/** Platform paths: src/platform/<capability>/<file>. */
export function platformPath(
  roots: LayoutRoots,
  capability: string,
  ...segments: string[]
): string {
  return path.join(roots.platform, toKebabCase(capability), ...segments);
}

/** Connector paths: src/connectors/<provider>/<file>. */
export function connectorPath(roots: LayoutRoots, provider: string, ...segments: string[]): string {
  return path.join(roots.connectors, toKebabCase(provider), ...segments);
}

/** The roots of the project at basePath, for commands that write outside a module. */
/** Folders that only the 3.x layout creates inside a module. */
export const LEGACY_MODULE_FOLDERS = [
  'application/domain',
  'application/controllers',
  'application/dto',
  'infrastructure/orm-entities',
  'infrastructure/repositories',
  'infrastructure/mappers',
];

export class LegacyLayoutError extends Error {
  constructor(readonly modules: string[]) {
    super(
      [
        `This project uses the 3.x folder layout (${modules.join(', ')}).`,
        'nestjs-ddd-cli 4 generates the ring layout and does not mix the two in one project.',
        'Preview the source changes with ddd migrate, then use ddd migrate --apply.',
        'Keep generating with version 3: npx nestjs-ddd-cli@3 <command>',
        `or move the modules to the ring layout and set "layout": ${LAYOUT_VERSION} in .dddrc.json.`,
      ].join('\n'),
    );
    this.name = 'LegacyLayoutError';
  }
}

const checkedProjects = new Set<string>();

/**
 * The project's roots for commands that write outside modules. Refuses a
 * 3.x project, as module generation does, so the layouts never mix.
 */
export function projectRoots(basePath: string): LayoutRoots {
  const config = loadConfigSync(basePath);
  const roots = resolveRoots(basePath, config);
  const key = path.resolve(basePath);
  if (config.layout !== LAYOUT_VERSION && !checkedProjects.has(key)) {
    const legacy = findLegacyModulesSync(roots);
    if (legacy.length > 0) {
      throw new LegacyLayoutError(legacy);
    }
  }
  checkedProjects.add(key);
  return roots;
}

function findLegacyModulesSync(roots: LayoutRoots): string[] {
  if (!fs.existsSync(roots.modules)) {
    return [];
  }
  return fs
    .readdirSync(roots.modules, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((name) =>
      LEGACY_MODULE_FOLDERS.some((folder) => fs.existsSync(path.join(roots.modules, name, folder))),
    );
}

/** src/platform/<capability>/: where recipes and platform commands write their plumbing. */
export function platformDir(basePath: string, capability: string, ...segments: string[]): string {
  return platformPath(projectRoots(basePath), capability, ...segments);
}

/** src/platform/: the root recipes write their capability folders under. */
export function platformRoot(basePath: string): string {
  return projectRoots(basePath).platform;
}

/** src/connectors/<provider>/: where an owner service's or provider's protocol lives once. */
export function connectorDir(basePath: string, provider: string, ...segments: string[]): string {
  return connectorPath(projectRoots(basePath), provider, ...segments);
}

/** test/support/: shared test factories, builders and helpers. */
export function testSupportDir(basePath: string, ...segments: string[]): string {
  return path.join(projectRoots(basePath).test, 'support', ...segments);
}

/** src/migrations/: the only folder migrations are written to. */
export function migrationsDir(basePath: string): string {
  return projectRoots(basePath).migrations;
}

/**
 * A path written in the default layout ("src/platform/auth/x.ts") resolved
 * against the project's configured roots, so recipes follow .dddrc paths.
 */
export function layoutPath(basePath: string, logical: string): string {
  const roots = projectRoots(basePath);
  const normalized = logical.split(path.sep).join('/');
  const prefixes: Array<[string, string]> = [
    ['src/platform/', roots.platform],
    ['src/connectors/', roots.connectors],
    ['src/migrations/', roots.migrations],
    ['src/shared/', roots.shared],
    ['src/modules/', roots.modules],
  ];
  for (const [prefix, root] of prefixes) {
    if (normalized.startsWith(prefix)) {
      return path.join(root, normalized.slice(prefix.length));
    }
  }
  return path.join(roots.base, normalized);
}

/** src/shared/: the plain TypeScript kernel. */
export function kernelDir(basePath: string, ...segments: string[]): string {
  return sharedPath(projectRoots(basePath), ...segments);
}

/** The TypeScript path aliases every 4.0 project declares. */
export function pathAliases(config: DddConfig): Record<string, string[]> {
  return {
    '@modules/*': [`./${config.paths.modules}/*`],
    '@shared/*': [`./${config.paths.shared}/*`],
    '@platform/*': [`./${config.paths.platform}/*`],
    '@connectors/*': [`./${config.paths.connectors}/*`],
  };
}
