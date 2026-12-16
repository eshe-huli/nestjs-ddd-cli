import chalk from 'chalk';
import * as path from 'path';
import { Artifact, ModuleLayout } from '../layout/layout';
import { toCamelCase, toKebabCase, toPascalCase, toPlural } from '../utils/naming.utils';
import { buildEntityFields, classValidatorImports, FieldModel, Vocabulary } from './fields';
import { ensureFoundation } from './foundation';
import { ensureModule } from './module-skeleton';
import { loadProject, Project } from './project';
import { emit } from './render';
import { addToRegistry } from './wiring';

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
}

interface ItemContext {
  project: Project;
  layout: ModuleLayout;
  kebab: string;
  pascal: string;
}

async function open(name: string, options: ItemOptions, what: string): Promise<ItemContext> {
  if (!options.module) {
    throw new Error(
      `Name the owning module with -m <module>: a ${what} always lives in one module.`,
    );
  }
  const project = await loadProject(options);
  const layout = project.module(options.module);
  await ensureFoundation(project);
  await ensureModule(project, layout);
  const kebab = toKebabCase(name);
  return { project, layout, kebab, pascal: toPascalCase(kebab) };
}

interface FieldData {
  fields: FieldModel[];
  vocabularies: (Vocabulary & { importPath: string })[];
  needsMoney: boolean;
  needsCurrency: boolean;
  hasMoney: boolean;
}

/** Parses --fields for one item and writes the vocabularies its enum fields need. */
async function fieldData(
  context: ItemContext,
  spec: string | undefined,
  money: 'domain' | 'primitive' | 'transport',
  vocabularyFolder: (vocabulary: Vocabulary) => { filePath: string; importPath: string },
): Promise<FieldData> {
  const parsed = buildEntityFields(context.kebab, spec);
  const vocabularies = parsed.vocabularies.map((vocabulary) => ({
    ...vocabulary,
    importPath: vocabularyFolder(vocabulary).importPath,
  }));
  for (const vocabulary of parsed.vocabularies) {
    await emit(
      context.project,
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

/**
 * One intent: <name>.command.ts, <name>.handler.ts and <name>.use-case.ts,
 * the handler and use case registered in the module (INTENT).
 */
export async function generateUseCaseItem(name: string, options: ItemOptions): Promise<void> {
  const context = await open(name, options, 'use case');
  const { layout } = context;
  const kebab = withoutRole(context.kebab, 'use-case', 'usecase', 'command', 'handler');
  const pascal = toPascalCase(kebab);
  const a = {
    command: layout.artifact('command', kebab),
    handler: layout.artifact('commandHandler', kebab),
    useCase: layout.artifact('useCase', kebab),
    operationKey: layout.artifact('operationKey', kebab),
  };
  const data = {
    ...(await fieldData(context, options.fields, 'domain', moduleVocabularies(layout))),
    a,
    k: a.operationKey,
    operation: `${layout.name}.${kebab}`,
    action: `${kebab.replace(/-/g, ' ')} operation`,
    fieldsType: `${pascal}Fields`,
    sentence: sentence(kebab),
    methodName: toCamelCase(kebab.split('-')[0] ?? kebab),
  };
  await emit(
    context.project,
    a.operationKey.filePath,
    'modules/application/operations/operation-key.ts.hbs',
    data,
  );
  await emit(
    context.project,
    a.command.filePath,
    'modules/application/commands/command.ts.hbs',
    data,
  );
  await emit(
    context.project,
    a.handler.filePath,
    'modules/application/commands/handler.ts.hbs',
    data,
  );
  await emit(
    context.project,
    a.useCase.filePath,
    'modules/application/use-cases/use-case.ts.hbs',
    data,
  );
  await addToRegistry(context.project, layout, 'commandHandlers', [
    {
      imports: [`import { ${a.handler.className} } from "${stem(a.handler)}";`],
      item: a.handler.className,
    },
  ]);
  await addToRegistry(context.project, layout, 'useCases', [
    {
      imports: [`import { ${a.useCase.className} } from "${stem(a.useCase)}";`],
      item: a.useCase.className,
    },
  ]);
  done(`${a.command.className} -> ${a.handler.className} -> ${a.useCase.className}`);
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
  const data = {
    ...(await fieldData(context, options.fields, 'primitive', moduleVocabularies(layout))),
    a,
    sentence: sentence(kebab),
  };
  await emit(context.project, a.query.filePath, 'modules/application/queries/query.ts.hbs', data);
  await emit(
    context.project,
    a.handler.filePath,
    'modules/application/queries/query-handler.ts.hbs',
    data,
  );
  await emit(
    context.project,
    a.readModel.filePath,
    'modules/application/read-models/named.read-model.ts.hbs',
    data,
  );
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
    ...(await fieldData(context, options.fields, 'primitive', moduleVocabularies(layout))),
    a,
    payloadType: `${pascal}Payload`,
    eventName: `${layout.name}.${kebab}`,
    sentence: sentence(kebab),
  };
  await emit(context.project, a.event.filePath, 'modules/domain/events/event.ts.hbs', data);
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
  await emit(context.project, a.service.filePath, 'modules/domain/services/domain-service.ts.hbs', {
    a,
  });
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
  await emit(
    context.project,
    a.controller.filePath,
    'modules/transport/http/controllers/empty.controller.ts.hbs',
    {
      a,
      route: toKebabCase(toPlural(kebab)),
    },
  );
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
  const fieldInfo = await fieldData(
    context,
    options.fields,
    'primitive',
    moduleVocabularies(layout),
  );
  if (kind === 'response') {
    await emit(
      context.project,
      a.dto.filePath,
      'modules/transport/http/dto/responses/plain.response.dto.ts.hbs',
      {
        ...fieldInfo,
        a,
      },
    );
  } else {
    const fields = fieldInfo.fields;
    await emit(
      context.project,
      a.dto.filePath,
      'modules/transport/http/dto/requests/request.dto.ts.hbs',
      {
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
      },
    );
  }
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
    await ensureFoundation(project);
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
    const context = {
      project,
      layout: project.module('shared'),
      kebab,
      pascal: toPascalCase(kebab),
    };
    const data = {
      ...(await fieldData(context, fields, 'domain', vocabularyFolder)),
      a: { valueObject: { className } },
      label: sentence(kebab),
    };
    await emit(project, filePath, 'modules/domain/value-objects/value-object.ts.hbs', data);
    done(className);
    return;
  }
  const context = await open(kebab, options, 'value object (or pass --shared for the kernel)');
  const a = { valueObject: context.layout.artifact('valueObject', kebab) };
  const data = {
    ...(await fieldData(context, fields, 'domain', moduleVocabularies(context.layout))),
    a,
    label: sentence(kebab),
  };
  await emit(
    context.project,
    a.valueObject.filePath,
    'modules/domain/value-objects/value-object.ts.hbs',
    data,
  );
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
