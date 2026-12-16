import chalk from 'chalk';
import { buildEntityModel } from '../generation/entity-model';
import { generateAggregateSlice } from '../generation/aggregate-slice';
import { ensureFoundation } from '../generation/foundation';
import { ensureModule } from '../generation/module-skeleton';
import { loadProject } from '../generation/project';
import { refuseUnsupported, ScaffoldOptions } from './generate-all';

/**
 * The aggregate and everything that stores and reads it: domain, repository
 * port and adapter, ORM entity, persistence mapper, migration, read model,
 * reader, response DTO and response mapper. No commands or routes.
 */
export async function generateEntity(entityName: string, options: ScaffoldOptions): Promise<void> {
  if (!options.module) {
    throw new Error(
      'Name the owning module with -m <module>: an aggregate always lives in one module.',
    );
  }
  const project = await loadProject({
    path: options.path,
    dryRun: options.dryRun,
    force: options.force,
  });
  refuseUnsupported(project.config.orm, options);
  const layout = project.module(options.module);
  const model = buildEntityModel(layout, entityName, {
    fields: options.fields,
    publicId: options.publicId,
    delete: options.delete === false ? false : project.config.features.delete,
    softDelete: project.config.features.softDelete,
  });
  console.log(chalk.blue(`\nGenerating aggregate ${model.e.pascal}`));
  await ensureFoundation(project);
  await ensureModule(project, layout);
  await generateAggregateSlice(project, layout, model, {
    domain: true,
    persistence: true,
    readSide: true,
    application: false,
    transport: false,
  });
}
