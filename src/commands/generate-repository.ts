import chalk from 'chalk';
import { generateShared } from './generate-shared';
import { buildEntityModel } from '../generation/entity-model';
import { generateAggregateSlice } from '../generation/aggregate-slice';
import { ensureFoundation } from '../generation/foundation';
import { ensureModule } from '../generation/module-skeleton';
import { loadProject } from '../generation/project';
import { refuseUnsupported, ScaffoldOptions } from './generate-all';

/**
 * An aggregate's storage: the repository port in domain/ports and its
 * TypeORM adapter, ORM entity, persistence mapper and migration. The
 * aggregate files are written too when they do not exist yet.
 */
export async function generateRepository(
  entityName: string,
  options: ScaffoldOptions,
): Promise<void> {
  if (!options.module) {
    throw new Error('Name the owning module with -m <module>.');
  }
  const project = await loadProject(options);
  refuseUnsupported(project.config.orm, options);
  const layout = project.module(options.module);
  const model = buildEntityModel(layout, entityName, {
    fields: options.fields,
    publicId: options.publicId,
    delete: options.delete === false ? false : project.config.features.delete,
    softDelete: project.config.features.softDelete,
  });
  await ensureFoundation(project);
  await ensureModule(project, layout);
  await generateAggregateSlice(project, layout, model, {
    domain: true,
    persistence: true,
    readSide: false,
    application: false,
    transport: false,
  });
  console.log(
    chalk.green(
      `Generated ${model.a.repository.className} for ${model.a.repositoryPort.className}`,
    ),
  );
}

/** The unit of work and transaction context are part of the platform. */
export async function setupRepositoryInfrastructure(basePath: string): Promise<void> {
  console.log(
    chalk.gray(
      'The unit of work and transactions come with the platform; writing it with "ddd shared".',
    ),
  );
  await generateShared({ path: basePath });
}
