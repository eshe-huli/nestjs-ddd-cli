import * as path from 'path';
import { ModuleLayout } from '../layout/layout';
import { EntityModel } from './entity-model';
import { emit } from './render';
import { Project } from './project';
import { addToRegistry } from './wiring';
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
  const write = (artifact: { filePath: string }, template: string, data: object = model) =>
    emit(project, artifact.filePath, `${T}/${template}`, data);

  if (parts.domain) {
    await write(a.aggregate, 'domain/aggregates/aggregate.ts.hbs');
    await write(a.idVo, 'domain/value-objects/entity-id.value-object.ts.hbs');
    for (const vocabulary of model.vocabularies) {
      await write(
        layout.artifact('vocabulary', vocabulary.fileBase),
        'domain/vocabularies/vocabulary.ts.hbs',
        {
          v: vocabulary,
          label: `${model.e.label} ${vocabulary.fileBase.slice(model.e.kebab.length + 1).replace(/-/g, ' ')}`,
        },
      );
    }
    await write(a.notFoundError, 'domain/errors/not-found.error.ts.hbs');
    for (const unique of model.uniqueFields) {
      await write(unique.errorArtifact, 'domain/errors/taken.error.ts.hbs', {
        ...model,
        u: unique,
      });
    }
    await write(a.createdEvent, 'domain/events/created.event.ts.hbs');
    if (model.updateEnabled) {
      await write(a.updatedEvent, 'domain/events/updated.event.ts.hbs');
    }
    if (model.deleteEnabled) {
      await write(a.deletedEvent, 'domain/events/deleted.event.ts.hbs');
    }
    await write(a.repositoryPort, 'domain/ports/repository.port.ts.hbs');
  }

  if (parts.persistence) {
    await write(a.ormEntity, 'infrastructure/persistence/orm-entities/orm-entity.ts.hbs');
    await write(
      a.persistenceMapper,
      'infrastructure/persistence/mappers/persistence-mapper.ts.hbs',
    );
    await write(a.repository, 'infrastructure/persistence/repositories/typeorm.repository.ts.hbs');
    await emit(
      project,
      path.join(project.roots.migrations, model.migration.fileName),
      'migrations/create-table.ts.hbs',
      model,
    );
    await addToRegistry(project, layout, 'ormEntities', [
      {
        imports: [`import { ${a.ormEntity.className} } from "./${stem(a.ormEntity.fileName)}";`],
        item: a.ormEntity.className,
      },
    ]);
    await addToRegistry(project, layout, 'repositories', [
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
    await write(a.readModel, 'application/read-models/read-model.ts.hbs');
    await write(a.readerPort, 'application/ports/reader.port.ts.hbs');
    await write(a.reader, 'infrastructure/persistence/readers/typeorm.reader.ts.hbs');
    await write(a.response, 'transport/http/dto/responses/response.dto.ts.hbs');
    await write(a.responseMapper, 'transport/http/mappers/response-mapper.ts.hbs');
    await addToRegistry(project, layout, 'readers', [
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
      write(key, 'application/operations/operation-key.ts.hbs', {
        ...model,
        k: key,
        operation,
        action,
      });
    await operationKey(
      a.createOperationKey,
      model.operations.create,
      `creation of ${withArticle(model.e.label)}`,
    );
    await write(a.createCommand, 'application/commands/create.command.ts.hbs');
    await write(a.createHandler, 'application/commands/create.handler.ts.hbs');
    await write(a.createUseCase, 'application/use-cases/create.use-case.ts.hbs');
    const handlers = [a.createHandler];
    const useCases = [a.createUseCase];
    if (model.updateEnabled) {
      await operationKey(
        a.updateOperationKey,
        model.operations.update,
        `change to ${withArticle(model.e.label)}`,
      );
      await write(a.updateCommand, 'application/commands/update.command.ts.hbs');
      await write(a.updateHandler, 'application/commands/update.handler.ts.hbs');
      await write(a.updateUseCase, 'application/use-cases/update.use-case.ts.hbs');
      handlers.push(a.updateHandler);
      useCases.push(a.updateUseCase);
    }
    if (model.deleteEnabled) {
      await operationKey(
        a.deleteOperationKey,
        model.operations.delete,
        `deletion of ${withArticle(model.e.label)}`,
      );
      await write(a.deleteCommand, 'application/commands/delete.command.ts.hbs');
      await write(a.deleteHandler, 'application/commands/delete.handler.ts.hbs');
      await write(a.deleteUseCase, 'application/use-cases/delete.use-case.ts.hbs');
      handlers.push(a.deleteHandler);
      useCases.push(a.deleteUseCase);
    }
    await write(a.getQuery, 'application/queries/get-by-id.query.ts.hbs');
    await write(a.getHandler, 'application/queries/get-by-id.handler.ts.hbs');
    await write(a.listQuery, 'application/queries/list.query.ts.hbs');
    await write(a.listHandler, 'application/queries/list.handler.ts.hbs');

    await addToRegistry(
      project,
      layout,
      'commandHandlers',
      handlers.map((handler) => classEntry(handler.className, handler.fileName)),
    );
    await addToRegistry(
      project,
      layout,
      'useCases',
      useCases.map((useCase) => classEntry(useCase.className, useCase.fileName)),
    );
    await addToRegistry(project, layout, 'queryHandlers', [
      classEntry(a.getHandler.className, a.getHandler.fileName),
      classEntry(a.listHandler.className, a.listHandler.fileName),
    ]);
  }

  if (parts.transport) {
    await write(a.createRequest, 'transport/http/dto/requests/create.request.dto.ts.hbs');
    if (model.updateEnabled) {
      await write(a.updateRequest, 'transport/http/dto/requests/update.request.dto.ts.hbs');
    }
    await write(a.listFilter, 'transport/http/dto/requests/list.filter.dto.ts.hbs');
    await write(a.requestMapper, 'transport/http/mappers/request-mapper.ts.hbs');
    await write(a.controller, 'transport/http/controllers/controller.ts.hbs');
    await addToRegistry(project, layout, 'controllers', [
      classEntry(a.controller.className, a.controller.fileName),
    ]);
  }
}

function stem(fileName: string): string {
  return fileName.replace(/\.ts$/, '');
}

function classEntry(className: string, fileName: string) {
  return { imports: [`import { ${className} } from "./${stem(fileName)}";`], item: className };
}
