import * as fs from 'fs-extra';
import * as path from 'path';
import chalk from 'chalk';
import { Artifact, ModuleLayout, toConstantCase } from '../layout/layout';
import { toCamelCase, toKebabCase, toPascalCase, toSnakeCase } from '../utils/naming.utils';
import { writeGeneratedFile } from '../utils/file.utils';
import { ensureFoundation } from './foundation';
import { ensureModule } from './module-skeleton';
import { loadProject, Project } from './project';
import { namedVocabulary } from './fields';
import { emit, emitOnce, emitTemplates, preflightTemplates, TemplateFile } from './render';
import { projectImport } from './import-path';
import {
  addToRegistry,
  ensureImport,
  insertIntoArrayConstant,
  insertIntoArrayProperty,
  insertIntoObjectConstant,
  preflightRegistries,
} from './wiring';

export interface PortOptions {
  module?: string;
  path?: string;
  dryRun?: boolean;
  force?: boolean;
  /** A port to one company owner service (one adapter) instead of a gateway to outside providers. */
  owner?: boolean;
}

export interface ProviderOptions {
  module?: string;
  path?: string;
  port?: string;
  /** Names the adapter and mapper; defaults to the port name without its role word. */
  capability?: string;
  webhooks?: boolean;
  dryRun?: boolean;
  force?: boolean;
}

/** Connector files: template under src/templates/connectors -> file name in src/connectors/<p>/. */
const CONNECTOR_FILES: Array<[string, (p: string) => string]> = [
  ['index.ts.hbs', () => 'index.ts'],
  ['connector.module.ts.hbs', (p) => `${p}-connector.module.ts`],
  ['client.ts.hbs', (p) => `${p}.client.ts`],
  ['config.ts.hbs', (p) => `${p}.config.ts`],
  ['credentials.resolver.ts.hbs', (p) => `${p}-credentials.resolver.ts`],
  ['request.signer.ts.hbs', (p) => `${p}-request.signer.ts`],
  ['payloads.ts.hbs', (p) => `${p}.payloads.ts`],
  ['payload.parser.ts.hbs', (p) => `${p}-payload.parser.ts`],
  ['status.vocabulary.ts.hbs', (p) => `${p}-status.vocabulary.ts`],
  ['retry.policy.ts.hbs', (p) => `${p}-retry.policy.ts`],
  ['rate-limit.policy.ts.hbs', (p) => `${p}-rate-limit.policy.ts`],
  ['webhook.verifier.ts.hbs', (p) => `${p}-webhook.verifier.ts`],
  ['errors.ts.hbs', (p) => `${p}.errors.ts`],
];

function requireModule(module: string | undefined): string {
  if (!module) {
    throw new Error('Name the owning module with -m <module>.');
  }
  return module;
}

function moduleData(layout: ModuleLayout) {
  return {
    name: layout.name,
    pascal: layout.pascal,
    camel: layout.camel,
    label: layout.name.replace(/-/g, ' '),
  };
}

/** A domain port: a gateway to outside providers, or with --owner a port to one company owner service. */
export async function generatePortItem(name: string, options: PortOptions): Promise<void> {
  const project = await loadProject(options);
  const layout = project.module(requireModule(options.module));
  await ensureFoundation(project);
  await ensureModule(project, layout);
  const kebab = toKebabCase(name)
    .replace(/-(gateway-)?port$/, '')
    .replace(/-gateway$/, '');
  const label = kebab.replace(/-/g, ' ');
  if (options.owner) {
    const port = layout.artifact('domainPort', kebab);
    await emit(project, port.filePath, 'modules/domain/ports/port.ts.hbs', {
      module: moduleData(layout),
      a: { port },
      label,
    });
    console.log(chalk.green(`Generated ${port.className}`));
    return;
  }
  const port = layout.artifact('gatewayPort', kebab);
  const gateway = gatewayParts(layout, port);
  const data = {
    module: moduleData(layout),
    a: { port },
    label,
    ...gateway,
    resolverToken: `${port.token}_RESOLVER`,
    resolverPort: port.className.replace(/Port$/, 'ResolverPort'),
  };
  await emit(project, port.filePath, 'modules/domain/ports/gateway.port.ts.hbs', data);
  await emitOnce(
    project,
    gateway.vocabulary.filePath,
    'modules/domain/vocabularies/vocabulary.ts.hbs',
    {
      ...data,
      label: `The ${label}s the ${layout.name} module can use`,
    },
  );
  await emitOnce(
    project,
    gateway.policy.filePath,
    'modules/domain/policies/selection.policy.ts.hbs',
    data,
  );
  console.log(
    chalk.green(`Generated ${port.className}, ${gateway.v.name} and ${gateway.policy.className}`),
  );
}

/** The provider vocabulary and selection policy that come with a gateway port. */
function gatewayParts(layout: ModuleLayout, port: Artifact) {
  const base = port.fileName.replace(/\.gateway\.port\.ts$/, '');
  return {
    v: namedVocabulary(base, []),
    vocabulary: layout.artifact('vocabulary', base),
    policy: layout.artifact('policy', `${base}-selection`),
  };
}

/** The port a provider adapter implements; refuses a port that does not exist. */
async function findPort(
  layout: ModuleLayout,
  portName: string,
): Promise<{ port: Artifact; gateway: boolean }> {
  const kebab = toKebabCase(portName)
    .replace(/-(gateway-)?port$/, '')
    .replace(/-gateway$/, '');
  const gateway = layout.artifact('gatewayPort', kebab);
  if (await fs.pathExists(gateway.filePath)) {
    return { port: gateway, gateway: true };
  }
  const owner = layout.artifact('domainPort', kebab);
  if (await fs.pathExists(owner.filePath)) {
    return { port: owner, gateway: false };
  }
  throw new Error(
    `The ${layout.name} module has no port "${kebab}" (looked for ${path.basename(gateway.filePath)} and ` +
      `${path.basename(owner.filePath)}). Create it first: ddd g port ${kebab} -m ${layout.name}` +
      ' (add --owner for a company owner service).',
  );
}

function capabilityOf(portName: string): string {
  return toKebabCase(portName)
    .replace(/-(gateway-)?port$/, '')
    .replace(/-(provider|gateway|sender|client|service|publisher|notifier|reader|writer)$/, '');
}

/**
 * Connects a module to an outside system: the connector in
 * src/connectors/<provider>/ once for every module, and this module's
 * adapter and mapper in infrastructure/providers/<provider>/ (PORT).
 */
export async function generateProvider(
  providerName: string,
  options: ProviderOptions,
): Promise<void> {
  if (!options.port) {
    throw new Error('Name the port the adapter implements with --port <port>.');
  }
  const project = await loadProject(options);
  const layout = project.module(requireModule(options.module));
  const { port, gateway } = await findPort(layout, options.port);

  const kebab = toKebabCase(providerName);
  const p = {
    kebab,
    pascal: toPascalCase(kebab),
    camel: toCamelCase(kebab),
    constant: toConstantCase(kebab),
    snake: toSnakeCase(kebab),
    label: kebab
      .split('-')
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(' '),
  };

  const capability = toKebabCase(options.capability ?? capabilityOf(options.port));
  const adapter = layout.providerArtifact('adapter', kebab, capability);
  const mapper = layout.providerArtifact('mapper', kebab, capability);
  if ((await fs.pathExists(adapter.filePath)) && !project.force) {
    throw new Error(`${adapter.className} already exists; pass --force to write it again.`);
  }
  if (!gateway) {
    await refuseSecondOwnerAdapter(layout, port, adapter);
  }

  const parts = gatewayParts(layout, port);
  const data = { module: moduleData(layout), p, gateway, ...parts, a: { port, adapter, mapper } };
  const adapterImport = `${kebab}/${adapter.fileName.replace(/\.ts$/, '')}`;
  const fakeClass = `Fake${port.className.replace(/Port$/, '')}`;
  const files: TemplateFile[] = [
    ...(await connectorFiles(project, p)),
    {
      filePath: adapter.filePath,
      template: 'modules/infrastructure/providers/adapter.ts.hbs',
      data,
    },
    { filePath: mapper.filePath, template: 'modules/infrastructure/providers/mapper.ts.hbs', data },
    {
      filePath: path.join(
        project.roots.test,
        'fakes',
        layout.name,
        `${port.fileName.replace(/\.port\.ts$/, '')}.fake.ts`,
      ),
      template: 'test/fakes/port.fake.ts.hbs',
      data: { ...data, fakeClass },
      once: true,
    },
  ];
  const resolver = layout.artifact(
    'providerResolver',
    port.fileName.replace(/\.gateway\.port\.ts$/, ''),
  );
  const resolverFile = {
    filePath: resolver.filePath,
    template: 'modules/infrastructure/providers/resolver.ts.hbs',
    data: {
      ...data,
      a: { ...data.a, resolver },
      label: port.fileName.replace(/\.gateway\.port\.ts$/, '').replace(/-/g, ' '),
      resolverPort: port.className.replace(/Port$/, 'ResolverPort'),
      adapterImport,
    },
    once: true,
  };
  const webhookController = layout.artifact('webhookController', kebab);

  if (options.webhooks) {
    const guard = layout.artifact('webhookGuard', `${kebab}-signature`);
    const webhookData = { ...data, a: { ...data.a, guard, webhookController } };
    files.push(
      {
        filePath: guard.filePath,
        template: 'modules/transport/webhooks/guards/signature.guard.ts.hbs',
        data: webhookData,
      },
      {
        filePath: webhookController.filePath,
        template: 'modules/transport/webhooks/webhook.controller.ts.hbs',
        data: webhookData,
      },
    );
  }

  await preflightRegistries(
    project,
    layout,
    options.webhooks ? ['providerAdapters', 'webhookControllers'] : ['providerAdapters'],
  );
  await preflightTemplates(project, gateway ? [...files, resolverFile] : files);
  await ensureFoundation(project);
  await ensureModule(project, layout);
  if (gateway) await addProviderToVocabulary(project, parts, p);
  await emitTemplates(project, files);
  if (gateway) {
    await bindGatewayAdapter(project, layout, port, adapter, adapterImport, resolver, resolverFile);
  } else {
    await bindOwnerAdapter(project, layout, port, adapter, adapterImport);
  }
  await importConnector(project, layout, p.pascal, kebab);
  if (options.webhooks) {
    await addToRegistry(project, layout, 'webhookControllers', [
      {
        imports: [
          `import { ${webhookController.className} } from "./${webhookController.fileName.replace(/\.ts$/, '')}";`,
        ],
        item: webhookController.className,
      },
    ]);
  }

  console.log(
    chalk.green(
      `Connected ${layout.name} to ${p.label}: ${adapter.className} implements ${port.className}`,
    ),
  );
  console.log(
    chalk.gray(
      `  Settings: ${p.constant}_LIVE_BASE_URL, ${p.constant}_SANDBOX_BASE_URL, ${p.constant}_MAX_REQUESTS_PER_SECOND`,
    ),
  );
  console.log(
    chalk.gray(
      `  Until written, credentials, signing${options.webhooks ? ', webhook verification' : ''} and the mapper fail closed.`,
    ),
  );
}

async function addProviderToVocabulary(
  project: Project,
  parts: ReturnType<typeof gatewayParts>,
  p: { kebab: string; pascal: string },
): Promise<void> {
  const file = parts.vocabulary.filePath;
  const member = `${p.pascal}: "${p.kebab}"`;
  if (!(await fs.pathExists(file))) {
    await emit(project, file, 'modules/domain/vocabularies/vocabulary.ts.hbs', {
      label: 'The providers this port can use',
      v: { ...parts.v, members: [{ key: p.pascal, value: p.kebab }] },
    });
    return;
  }
  const content = await fs.readFile(file, 'utf-8');
  const next = insertIntoObjectConstant(content, parts.v.name, member);
  if (next !== content) {
    await writeGeneratedFile(file, next, project.dryRun);
  }
}

async function connectorFiles(project: Project, p: { kebab: string }): Promise<TemplateFile[]> {
  const folder = path.join(project.roots.connectors, p.kebab);
  if (await fs.pathExists(path.join(folder, 'index.ts'))) {
    console.log(
      chalk.gray(
        `  kept      connector ${path.relative(project.roots.base, folder)} (connectors are never rewritten)`,
      ),
    );
    return [];
  }
  return CONNECTOR_FILES.map(([template, fileName]) => ({
    filePath: path.join(folder, fileName(p.kebab)),
    template: `connectors/${template}`,
    data: { p },
    once: true,
  }));
}

async function bindGatewayAdapter(
  project: Project,
  layout: ModuleLayout,
  port: Artifact,
  adapter: Artifact,
  adapterImport: string,
  resolver: Artifact,
  resolverFile: TemplateFile,
): Promise<void> {
  const resolverToken = `${port.token}_RESOLVER`;
  if (!(await fs.pathExists(resolver.filePath))) {
    await emitTemplates(project, [resolverFile]);
    await addToRegistry(project, layout, 'providerAdapters', [
      {
        imports: [
          `import { ${resolverToken} } from "${port.importPath}";`,
          `import { ${resolver.className} } from "./${resolver.fileName.replace(/\.ts$/, '')}";`,
        ],
        item: `{ provide: ${resolverToken}, useClass: ${resolver.className} }`,
      },
    ]);
  } else {
    const content = await fs.readFile(resolver.filePath, 'utf-8');
    const next = insertIntoArrayConstant(
      ensureImport(
        content,
        `import { ${adapter.className} } from "${projectImport(project, resolver.filePath, './' + adapterImport)}";`,
      ),
      'ADAPTERS',
      adapter.className,
    );
    if (next !== content) {
      await writeGeneratedFile(resolver.filePath, next, project.dryRun);
    }
  }
  await addToRegistry(project, layout, 'providerAdapters', [
    {
      imports: [`import { ${adapter.className} } from "./${adapterImport}";`],
      item: adapter.className,
    },
  ]);
}

async function bindOwnerAdapter(
  project: Project,
  layout: ModuleLayout,
  port: Artifact,
  adapter: Artifact,
  adapterImport: string,
): Promise<void> {
  await addToRegistry(project, layout, 'providerAdapters', [
    {
      imports: [
        `import { ${port.token} } from "${port.importPath}";`,
        `import { ${adapter.className} } from "./${adapterImport}";`,
      ],
      item: `{ provide: ${port.token}, useClass: ${adapter.className} }`,
    },
  ]);
}

/** An owner port has one adapter; a second provider needs a gateway port. Checked before anything is written. */
async function refuseSecondOwnerAdapter(
  layout: ModuleLayout,
  port: Artifact,
  adapter: Artifact,
): Promise<void> {
  const { indexFile } = layout.registry('providerAdapters');
  if (!(await fs.pathExists(indexFile))) {
    return;
  }
  const content = await fs.readFile(indexFile, 'utf-8');
  const bound = new RegExp(`provide:\\s*${port.token}\\s*,\\s*useClass:\\s*(\\w+)`).exec(content);
  if (bound && bound[1] !== adapter.className) {
    throw new Error(
      `${port.className} is already bound to ${bound[1]}: an owner port has one adapter. ` +
        'Use a gateway port (ddd g port without --owner) to choose between providers.',
    );
  }
}

async function importConnector(
  project: Project,
  layout: ModuleLayout,
  pascal: string,
  kebab: string,
): Promise<void> {
  if (!(await fs.pathExists(layout.moduleFile))) {
    return;
  }
  const content = await fs.readFile(layout.moduleFile, 'utf-8');
  const next = insertIntoArrayProperty(
    ensureImport(
      content,
      `import { ${pascal}ConnectorModule } from "${projectImport(project, layout.moduleFile, '@connectors/' + kebab)}";`,
    ),
    'imports',
    `${pascal}ConnectorModule`,
  );
  if (next !== content) {
    await writeGeneratedFile(layout.moduleFile, next, project.dryRun);
  }
}
