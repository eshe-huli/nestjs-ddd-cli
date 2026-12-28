import chalk from 'chalk';
import * as path from 'path';
import { Artifact, ModuleLayout } from '../layout/layout';
import { toCamelCase, toKebabCase, toPascalCase, toPlural } from '../utils/naming.utils';
import { buildEntityFields, classValidatorImports, FieldModel, Vocabulary } from './fields';
import { ensureFoundation } from './foundation';
import { ensureModule } from './module-skeleton';
import { loadProject, Project } from './project';
import {
  emitTemplates,
  missingProjectImports,
  preflightTemplates,
  projectTemplate,
  TemplateFile,
} from './render';
import { addToRegistry, preflightRegistries } from './wiring';

export interface ItemOptions {
  module?: string;
  path?: string;
  fields?: string;
  dryRun?: boolean;
  force?: boolean;
  /** DTO kind: request (default), response or filter. */
  kind?: string;
  /** Value objects: put it in the shared kernel instead of a module. */
  shared?: boolean;
  /** An explicit command must have a registered CQRS handler. */
  command?: boolean;
}

interface ItemContext {
  project: Project;
  layout: ModuleLayout;
  kebab: string;
  pascal: string;
  files: TemplateFile[];
}

async function open(name: string, options: ItemOptions, what: string): Promise<ItemContext> {
  if (!options.module) {
    throw new Error(
      `Name the owning module with -m <module>: a ${what} always lives in one module.`,
    );
  }
  const project = await loadProject(options);
  const layout = project.module(options.module);
  const kebab = toKebabCase(name);
  return { project, layout, kebab, pascal: toPascalCase(kebab), files: [] };
}

function plan(context: ItemContext, filePath: string, template: string, data: object): void {
  context.files.push({ filePath, template, data });
}

async function writeItems(context: ItemContext, shared = false): Promise<void> {
  const { project, layout, files } = context;
  await preflightTemplates(project, files);
  await ensureFoundation(project);
  if (!shared) await ensureModule(project, layout);
  await emitTemplates(project, files);
}

interface FieldData {
  fields: FieldModel[];
  vocabularies: (Vocabulary & { importPath: string })[];
  needsMoney: boolean;
  needsCurrency: boolean;
  hasMoney: boolean;
}

/** Plan enum vocabularies together with the item that imports them. */
function fieldData(
  context: ItemContext,
  spec: string | undefined,
  money: 'domain' | 'primitive' | 'transport',
  vocabularyFolder: (vocabulary: Vocabulary) => { filePath: string; importPath: string },
): FieldData {
  const parsed = buildEntityFields(context.kebab, spec);
  const vocabularies = parsed.vocabularies.map((vocabulary) => ({
    ...vocabulary,
    importPath: vocabularyFolder(vocabulary).importPath,
  }));
  for (const vocabulary of parsed.vocabularies) {
    plan(
      context,
      vocabularyFolder(vocabulary).filePath,
      'modules/domain/vocabularies/vocabulary.ts.hbs',
      {
        v: vocabulary,
        label: vocabulary.fileBase.replace(/-/g, ' '),
      },
    );
  }
  const hasMoney = parsed.has.money;
  return {
    fields: parsed.fields,
    vocabularies,
    hasMoney,
    needsMoney: hasMoney && money === 'domain',
    needsCurrency: hasMoney && money === 'primitive',
  };
}

function moduleVocabularies(layout: ModuleLayout) {
  return (vocabulary: Vocabulary) => layout.artifact('vocabulary', vocabulary.fileBase);
}

function stem(artifact: Artifact): string {
  return `./${artifact.fileName.replace(/\.ts$/, '')}`;
}

/** "PaymentQuery" and "Payment" name the same query: the role word is added once. */
function withoutRole(kebab: string, ...roles: string[]): string {
  const role = roles.find((word) => kebab.endsWith(`-${word}`));
  return role ? kebab.slice(0, -role.length - 1) : kebab;
}

function sentence(kebab: string): string {
  const words = kebab.replace(/-/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const QUERY_FOUNDATION = [
  '@shared/application/context/execution.context',
  '@platform/platform.module',
];
const COMMAND_FOUNDATION = [
  ...QUERY_FOUNDATION,
  '@shared/application/operations/caller-operation-claim',
  '@shared/application/operations/run-once',
  '@shared/application/ports/operation-key-factory.port',
  '@shared/application/ports/operation-receipt-store.port',
  '@shared/application/ports/unit-of-work.port',
  '@platform/crypto/crypto.module',
  '@platform/database/database.module',
  '@platform/operations/operations.module',
];

function requireCqrs(role: 'command' | 'query'): never {
  throw new Error(
    `A registered ${role} requires @nestjs/cqrs. Add it to this project or generate a standalone use case with "ddd generate usecase".`,
  );
}

/**
 * One intent: <name>.command.ts, <name>.handler.ts and <name>.use-case.ts,
 * the handler and use case registered in the module (INTENT).
 */
export async function generateUseCaseItem(name: string, options: ItemOptions): Promise<void> {
  const context = await open(name, options, 'use case');
  const { project, layout } = context;
  const kebab = withoutRole(context.kebab, 'use-case', 'usecase', 'command', 'handler');
  const pascal = toPascalCase(kebab);
  const a = {
    command: layout.artifact('command', kebab),
    handler: layout.artifact('commandHandler', kebab),
    useCase: layout.artifact('useCase', kebab),
    operationKey: layout.artifact('operationKey', kebab),
  };
  const missing = await missingProjectImports(project, ['@nestjs/cqrs', ...COMMAND_FOUNDATION]);
  const standalone = missing.includes('@nestjs/cqrs');
  if (standalone && options.command) requireCqrs('command');
  const portable = missing.length > 0;
  const template = (folder: string, file: string) => {
    const original = `modules/application/${folder}/${file}.ts.hbs`;
    return portable ? projectTemplate(project, original, `project/items/${file}.ts.hbs`) : original;
  };
  const data = {
    ...fieldData(context, options.fields, 'domain', moduleVocabularies(layout)),
    a,
    k: a.operationKey,
    operation: `${layout.name}.${kebab}`,
    action: `${kebab.replace(/-/g, ' ')} operation`,
    fieldsType: `${pascal}Fields`,
    sentence: sentence(kebab),
    methodName: toCamelCase(kebab.split('-')[0] ?? kebab),
  };
  if (!portable) {
    plan(
      context,
      a.operationKey.filePath,
      'modules/application/operations/operation-key.ts.hbs',
      data,
    );
  }
  if (!standalone) {
    plan(context, a.command.filePath, await template('commands', 'command'), data);
    plan(context, a.handler.filePath, await template('commands', 'handler'), data);
  }
  plan(context, a.useCase.filePath, await template('use-cases', 'use-case'), data);
  await preflightRegistries(
    context.project,
    layout,
    standalone ? ['useCases'] : ['commandHandlers', 'useCases'],
  );
  await writeItems(context);
  if (!standalone) {
    await addToRegistry(context.project, layout, 'commandHandlers', [
      {
        imports: [`import { ${a.handler.className} } from "${stem(a.handler)}";`],
        item: a.handler.className,
      },
    ]);
  }
  await addToRegistry(context.project, layout, 'useCases', [
    {
      imports: [`import { ${a.useCase.className} } from "${stem(a.useCase)}";`],
      item: a.useCase.className,
    },
  ]);
  done(
    standalone
      ? `${a.useCase.className} (use case only, @nestjs/cqrs is absent)`
      : `${a.command.className} -> ${a.handler.className} -> ${a.useCase.className}`,
  );
}

/** One read: <name>.query.ts, <name>.handler.ts and its read model (INTENT, DATA). */
export async function generateQueryItem(name: string, options: ItemOptions): Promise<void> {
  const context = await open(name, options, 'query');
  const { layout } = context;
  const kebab = withoutRole(context.kebab, 'query', 'handler');
  const a = {
    query: layout.artifact('query', kebab),
    handler: layout.artifact('queryHandler', kebab),
    readModel: layout.artifact('readModel', kebab.replace(/^(get|list|find|search)-/, '')),
  };
  const missing = await missingProjectImports(context.project, [
    '@nestjs/cqrs',
    ...QUERY_FOUNDATION,
  ]);
  if (missing.includes('@nestjs/cqrs')) requireCqrs('query');
  const queryTemplate = 'modules/application/queries/query.ts.hbs';
  const handlerTemplate = 'modules/application/queries/query-handler.ts.hbs';
  const data = {
    ...fieldData(context, options.fields, 'primitive', moduleVocabularies(layout)),
    a,
    sentence: sentence(kebab),
  };
  plan(
    context,
    a.query.filePath,
    missing.length
      ? await projectTemplate(context.project, queryTemplate, 'project/items/query.ts.hbs')
      : queryTemplate,
    data,
  );
  plan(
    context,
    a.handler.filePath,
    missing.length
      ? await projectTemplate(
          context.project,
          handlerTemplate,
          'project/items/query-handler.ts.hbs',
        )
      : handlerTemplate,
    data,
  );
  plan(
    context,
    a.readModel.filePath,
    'modules/application/read-models/named.read-model.ts.hbs',
    data,
  );
  await preflightRegistries(context.project, layout, ['queryHandlers']);
  await writeItems(context);
  await addToRegistry(context.project, layout, 'queryHandlers', [
    {
      imports: [`import { ${a.handler.className} } from "${stem(a.handler)}";`],
      item: a.handler.className,
    },
  ]);
  done(`${a.query.className} -> ${a.handler.className}`);
}

/** A domain event: something that happened, named in the past tense (EVENT). */
export async function generateEventItem(name: string, options: ItemOptions): Promise<void> {
  const context = await open(name, options, 'domain event');
  const { layout } = context;
  const kebab = withoutRole(context.kebab, 'event');
  const pascal = toPascalCase(kebab);
  const a = { event: layout.artifact('domainEvent', kebab) };
  const data = {
    ...fieldData(context, options.fields, 'primitive', moduleVocabularies(layout)),
    a,
    payloadType: `${pascal}Payload`,
    eventName: `${layout.name}.${kebab}`,
    sentence: sentence(kebab),
  };
  plan(context, a.event.filePath, 'modules/domain/events/event.ts.hbs', data);
  await writeItems(context);
  done(a.event.className);
}

/** A rule spanning aggregates: plain TypeScript in domain/services, provided by factory. */
export async function generateDomainServiceItem(name: string, options: ItemOptions): Promise<void> {
  const context = await open(name, options, 'domain service');
  const { layout } = context;
  const a = {
    service: layout.artifact(
      'domainService',
      withoutRole(context.kebab, 'domain-service', 'service'),
    ),
  };
  plan(context, a.service.filePath, 'modules/domain/services/domain-service.ts.hbs', {
    a,
  });
  await preflightRegistries(context.project, layout, ['domainServices']);
  await writeItems(context);
  await addToRegistry(context.project, layout, 'domainServices', [
    {
      imports: [`import { ${a.service.className} } from "${stem(a.service)}";`],
      item: `{ provide: ${a.service.className}, useFactory: () => new ${a.service.className}() }`,
    },
  ]);
  done(a.service.className);
}

/** An HTTP controller with no routes yet; routes dispatch commands and queries (INTENT). */
export async function generateControllerItem(name: string, options: ItemOptions): Promise<void> {
  const context = await open(name, options, 'controller');
  const { layout } = context;
  const kebab = withoutRole(context.kebab, 'controller');
  const a = { controller: layout.artifact('controller', kebab) };
  plan(
    context,
    a.controller.filePath,
    'modules/transport/http/controllers/empty.controller.ts.hbs',
    {
      a,
      route: toKebabCase(toPlural(kebab)),
    },
  );
  await preflightRegistries(context.project, layout, ['controllers']);
  await writeItems(context);
  await addToRegistry(context.project, layout, 'controllers', [
    {
      imports: [`import { ${a.controller.className} } from "${stem(a.controller)}";`],
      item: a.controller.className,
    },
  ]);
  done(a.controller.className);
}

/** A request, filter or response DTO in transport/http/dto (EDGE). */
export async function generateDtoItem(name: string, options: ItemOptions): Promise<void> {
  const context = await open(name, options, 'DTO');
  const { layout, kebab } = context;
  const kind = normalizeDtoKind(options.kind);
  const artifactKind =
    kind === 'response' ? 'responseDto' : kind === 'filter' ? 'filterDto' : 'requestDto';
  const roles = {
    request: ['request'],
    response: ['response'],
    filter: ['filter-query', 'filter', 'query'],
  }[kind];
  const base = withoutRole(withoutRole(kebab, 'dto'), ...roles);
  const a = { dto: layout.artifact(artifactKind, base) };
  const fieldInfo = fieldData(context, options.fields, 'primitive', moduleVocabularies(layout));
  if (kind === 'response') {
    plan(
      context,
      a.dto.filePath,
      'modules/transport/http/dto/responses/plain.response.dto.ts.hbs',
      {
        ...fieldInfo,
        a,
      },
    );
  } else {
    const fields = fieldInfo.fields;
    plan(context, a.dto.filePath, 'modules/transport/http/dto/requests/request.dto.ts.hbs', {
      ...fieldInfo,
      a,
      apiImports:
        [
          ...new Set(
            fields.map((field) => (field.isOptional ? 'ApiPropertyOptional' : 'ApiProperty')),
          ),
        ]
          .sort()
          .join(', ') || 'ApiProperty',
      needsType: fields.some((field) => field.isMoney),
      validators: classValidatorImports(fields),
    });
  }
  await writeItems(context);
  done(a.dto.className);
}

/**
 * A value object in the module's domain/value-objects, or with --shared in
 * the kernel (src/shared/domain/value-objects) when several modules use it.
 */
export async function generateValueObjectItem(name: string, options: ItemOptions): Promise<void> {
  const fields =
    options.fields && options.fields.trim().length > 0 ? options.fields : 'value:string';
  const kebab = toKebabCase(name).replace(/-value-object$/, '');
  if (options.shared) {
    const project = await loadProject(options);
    const className = `${toPascalCase(kebab)}ValueObject`;
    const filePath = path.join(
      project.roots.shared,
      'domain',
      'value-objects',
      `${kebab}.value-object.ts`,
    );
    const vocabularyFolder = (vocabulary: Vocabulary) => ({
      filePath: path.join(
        project.roots.shared,
        'domain',
        'vocabularies',
        `${vocabulary.fileBase}.vocabulary.ts`,
      ),
      importPath: `@shared/domain/vocabularies/${vocabulary.fileBase}.vocabulary`,
    });
    const context: ItemContext = {
      project,
      layout: project.module('shared'),
      kebab,
      pascal: toPascalCase(kebab),
      files: [],
    };
    const data = {
      ...fieldData(context, fields, 'domain', vocabularyFolder),
      a: { valueObject: { className } },
      label: sentence(kebab),
    };
    plan(context, filePath, 'modules/domain/value-objects/value-object.ts.hbs', data);
    await writeItems(context, true);
    done(className);
    return;
  }
  const context = await open(kebab, options, 'value object (or pass --shared for the kernel)');
  const a = { valueObject: context.layout.artifact('valueObject', kebab) };
  const data = {
    ...fieldData(context, fields, 'domain', moduleVocabularies(context.layout)),
    a,
    label: sentence(kebab),
  };
  plan(context, a.valueObject.filePath, 'modules/domain/value-objects/value-object.ts.hbs', data);
  await writeItems(context);
  done(a.valueObject.className);
}

function normalizeDtoKind(kind: string | undefined): 'request' | 'response' | 'filter' {
  switch ((kind ?? 'request').toLowerCase()) {
    case 'request':
    case 'create':
    case 'update':
      return 'request';
    case 'response':
      return 'response';
    case 'filter':
    case 'filter-query':
      return 'filter';
    default:
      throw new Error(`Unknown DTO kind "${kind}". Use request, response or filter.`);
  }
}

function done(what: string): void {
  console.log(chalk.green(`Generated ${what}`));
}
