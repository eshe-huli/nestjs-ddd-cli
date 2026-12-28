import * as path from 'path';
import { readdir } from 'node:fs/promises';
import { ModuleLayout, RegistryKey } from '../layout/layout';
import { EntityModel } from './entity-model';
import { emitTemplates, preflightTemplates, TemplateFile } from './render';
import { ensureFoundation } from './foundation';
import { ensureModule } from './module-skeleton';
import { Project } from './project';
import { addToRegistry, preflightRegistries, RegistryEntry } from './wiring';
import { withArticle } from '../utils/naming.utils';

export interface SliceParts {
  /** Aggregate, ID, vocabularies, errors, events, repository port. */
  domain: boolean;
  /** ORM entity, persistence mapper, TypeORM repository, migration. */
  persistence: boolean;
  /** Read model, reader port, TypeORM reader, response DTO and mapper. */
  readSide: boolean;
  /** Commands, queries, their handlers and use cases. */
  application: boolean;
  /** Controller, request DTOs, request mapper. */
  transport: boolean;
}

const T = 'modules';

/** Writes one aggregate's files, each in its row of the layout, and registers them. */
export async function generateAggregateSlice(
  project: Project,
  layout: ModuleLayout,
  model: EntityModel,
  parts: SliceParts,
): Promise<void> {
  const { a } = model;
  const files: TemplateFile[] = [];
  const registries = new Map<RegistryKey, RegistryEntry[]>();
  const plan = (artifact: { filePath: string }, template: string, data: object = model) =>
    files.push({ filePath: artifact.filePath, template: `${T}/${template}`, data });

  if (parts.domain) {
    plan(a.aggregate, 'domain/aggregates/aggregate.ts.hbs');
    plan(a.idVo, 'domain/value-objects/entity-id.value-object.ts.hbs');
    for (const vocabulary of model.vocabularies) {
      plan(
        layout.artifact('vocabulary', vocabulary.fileBase),
        'domain/vocabularies/vocabulary.ts.hbs',
        {
          v: vocabulary,
          label: `${model.e.label} ${vocabulary.fileBase.slice(model.e.kebab.length + 1).replace(/-/g, ' ')}`,
        },
      );
    }
    plan(a.notFoundError, 'domain/errors/not-found.error.ts.hbs');
    for (const unique of model.uniqueFields) {
      plan(unique.errorArtifact, 'domain/errors/taken.error.ts.hbs', {
        ...model,
        u: unique,
      });
    }
    plan(a.createdEvent, 'domain/events/created.event.ts.hbs');
    if (model.updateEnabled) {
      plan(a.updatedEvent, 'domain/events/updated.event.ts.hbs');
    }
    if (model.deleteEnabled) {
      plan(a.deletedEvent, 'domain/events/deleted.event.ts.hbs');
    }
    plan(a.repositoryPort, 'domain/ports/repository.port.ts.hbs');
  }

  if (parts.persistence) {
    plan(a.ormEntity, 'infrastructure/persistence/orm-entities/orm-entity.ts.hbs');
    plan(a.persistenceMapper, 'infrastructure/persistence/mappers/persistence-mapper.ts.hbs');
    plan(a.repository, 'infrastructure/persistence/repositories/typeorm.repository.ts.hbs');
    // Migration timestamps are identities. A later generator run must not create
    // a second CREATE TABLE or rewrite an already released migration.
    const suffix = model.migration.fileName.replace(/^\d+/, '');
    const existing = await readdir(project.roots.migrations).catch((err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') return [];
      throw err;
    });
    const kept = existing.find((name) => /^\d+-/.test(name) && name.replace(/^\d+/, '') === suffix);
    if (kept) {
      model.migration.fileName = kept;
    } else {
      files.push({
        filePath: path.join(project.roots.migrations, model.migration.fileName),
        template: 'migrations/create-table.ts.hbs',
        data: model,
      });
    }
    registries.set('ormEntities', [
      {
        imports: [`import { ${a.ormEntity.className} } from "./${stem(a.ormEntity.fileName)}";`],
        item: a.ormEntity.className,
      },
    ]);
    registries.set('repositories', [
      {
        imports: [
          `import { ${a.repositoryPort.token} } from "${a.repositoryPort.importPath}";`,
          `import { ${a.repository.className} } from "./${stem(a.repository.fileName)}";`,
        ],
        item: `{ provide: ${a.repositoryPort.token}, useClass: ${a.repository.className} }`,
      },
    ]);
  }

  if (parts.readSide) {
    plan(a.readModel, 'application/read-models/read-model.ts.hbs');
    plan(a.readerPort, 'application/ports/reader.port.ts.hbs');
    plan(a.reader, 'infrastructure/persistence/readers/typeorm.reader.ts.hbs');
    plan(a.response, 'transport/http/dto/responses/response.dto.ts.hbs');
    plan(a.responseMapper, 'transport/http/mappers/response-mapper.ts.hbs');
    registries.set('readers', [
      {
        imports: [
          `import { ${a.readerPort.token} } from "${a.readerPort.importPath}";`,
          `import { ${a.reader.className} } from "./${stem(a.reader.fileName)}";`,
        ],
        item: `{ provide: ${a.readerPort.token}, useClass: ${a.reader.className} }`,
      },
    ]);
  }

  if (parts.application) {
    const operationKey = (key: typeof a.createOperationKey, operation: string, action: string) =>
      plan(key, 'application/operations/operation-key.ts.hbs', {
        ...model,
        k: key,
        operation,
        action,
      });
    operationKey(
      a.createOperationKey,
      model.operations.create,
      `creation of ${withArticle(model.e.label)}`,
    );
    plan(a.createCommand, 'application/commands/create.command.ts.hbs');
    plan(a.createHandler, 'application/commands/create.handler.ts.hbs');
    plan(a.createUseCase, 'application/use-cases/create.use-case.ts.hbs');
    const handlers = [a.createHandler];
    const useCases = [a.createUseCase];
    if (model.updateEnabled) {
      operationKey(
        a.updateOperationKey,
        model.operations.update,
        `change to ${withArticle(model.e.label)}`,
      );
      plan(a.updateCommand, 'application/commands/update.command.ts.hbs');
      plan(a.updateHandler, 'application/commands/update.handler.ts.hbs');
      plan(a.updateUseCase, 'application/use-cases/update.use-case.ts.hbs');
      handlers.push(a.updateHandler);
      useCases.push(a.updateUseCase);
    }
    if (model.deleteEnabled) {
      operationKey(
        a.deleteOperationKey,
        model.operations.delete,
        `deletion of ${withArticle(model.e.label)}`,
      );
      plan(a.deleteCommand, 'application/commands/delete.command.ts.hbs');
      plan(a.deleteHandler, 'application/commands/delete.handler.ts.hbs');
      plan(a.deleteUseCase, 'application/use-cases/delete.use-case.ts.hbs');
      handlers.push(a.deleteHandler);
      useCases.push(a.deleteUseCase);
    }
    plan(a.getQuery, 'application/queries/get-by-id.query.ts.hbs');
    plan(a.getHandler, 'application/queries/get-by-id.handler.ts.hbs');
    plan(a.listQuery, 'application/queries/list.query.ts.hbs');
    plan(a.listHandler, 'application/queries/list.handler.ts.hbs');

    registries.set(
      'commandHandlers',
      handlers.map((handler) => classEntry(handler.className, handler.fileName)),
    );
    registries.set(
      'useCases',
      useCases.map((useCase) => classEntry(useCase.className, useCase.fileName)),
    );
    registries.set('queryHandlers', [
      classEntry(a.getHandler.className, a.getHandler.fileName),
      classEntry(a.listHandler.className, a.listHandler.fileName),
    ]);
  }

  if (parts.transport) {
    plan(a.createRequest, 'transport/http/dto/requests/create.request.dto.ts.hbs');
    if (model.updateEnabled) {
      plan(a.updateRequest, 'transport/http/dto/requests/update.request.dto.ts.hbs');
    }
    plan(a.listFilter, 'transport/http/dto/requests/list.filter.dto.ts.hbs');
    plan(a.requestMapper, 'transport/http/mappers/request-mapper.ts.hbs');
    plan(a.controller, 'transport/http/controllers/controller.ts.hbs');
    registries.set('controllers', [classEntry(a.controller.className, a.controller.fileName)]);
  }
  await preflightRegistries(project, layout, [...registries.keys()]);
  await preflightTemplates(project, files, parts.persistence ? ['@nestjs/typeorm'] : []);
  await ensureFoundation(project);
  await ensureModule(project, layout);
  await emitTemplates(project, files);
  for (const [key, entries] of registries) await addToRegistry(project, layout, key, entries);
}

function stem(fileName: string): string {
  return fileName.replace(/\.ts$/, '');
}

function classEntry(className: string, fileName: string) {
  return { imports: [`import { ${className} } from "./${stem(fileName)}";`], item: className };
}
