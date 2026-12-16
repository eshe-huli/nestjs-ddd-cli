import * as path from 'path';
import chalk from 'chalk';
import { ensureDir, writeFile } from '../../utils/file.utils';
import { platformRoot } from '../../layout/layout';
import { renderTemplateSync } from '../../generation/render';

export async function applyEventSourcingRecipe(basePath: string) {
  const platformFolder = platformRoot(basePath);
  const esPath = path.join(platformFolder, 'event-sourcing');

  await ensureDir(esPath);
  await ensureDir(path.join(esPath, 'store'));
  await ensureDir(path.join(esPath, 'aggregate'));
  await ensureDir(path.join(esPath, 'projections'));

  // Event sourcing types
  const typesContent = renderTemplateSync('recipes/event-sourcing/event-sourcing.types.ts.hbs');
  await writeFile(path.join(esPath, 'event-sourcing.types.ts'), typesContent);

  // Event Store
  const eventStoreContent = renderTemplateSync('recipes/event-sourcing/store/event.store.ts.hbs');
  await writeFile(path.join(esPath, 'store/event.store.ts'), eventStoreContent);

  // Snapshot Store
  const snapshotStoreContent = renderTemplateSync(
    'recipes/event-sourcing/store/snapshot.store.ts.hbs',
  );
  await writeFile(path.join(esPath, 'store/snapshot.store.ts'), snapshotStoreContent);

  // Aggregate Root
  const aggregateRootContent = renderTemplateSync(
    'recipes/event-sourcing/aggregate/aggregate-root.ts.hbs',
  );
  await writeFile(path.join(esPath, 'aggregate/aggregate-root.ts'), aggregateRootContent);

  // Aggregate Repository
  const aggregateRepoContent = renderTemplateSync(
    'recipes/event-sourcing/aggregate/aggregate-repository.ts.hbs',
  );
  await writeFile(path.join(esPath, 'aggregate/aggregate-repository.ts'), aggregateRepoContent);

  // Projection Manager
  const projectionManagerContent = renderTemplateSync(
    'recipes/event-sourcing/projections/projection-manager.ts.hbs',
  );
  await writeFile(path.join(esPath, 'projections/projection-manager.ts'), projectionManagerContent);

  // Base Projection
  const baseProjectionContent = renderTemplateSync(
    'recipes/event-sourcing/projections/base-projection.ts.hbs',
  );
  await writeFile(path.join(esPath, 'projections/base-projection.ts'), baseProjectionContent);

  // Event Sourcing Module
  const moduleContent = renderTemplateSync('recipes/event-sourcing/event-sourcing.module.ts.hbs');
  await writeFile(path.join(esPath, 'event-sourcing.module.ts'), moduleContent);

  // Index exports
  await writeFile(
    path.join(esPath, 'index.ts'),
    renderTemplateSync('recipes/event-sourcing/index.ts.hbs'),
  );

  await writeFile(
    path.join(esPath, 'store/index.ts'),
    `export * from "./event.store";
export * from "./snapshot.store";
`,
  );

  await writeFile(
    path.join(esPath, 'aggregate/index.ts'),
    `export * from "./aggregate-root";
export * from "./aggregate-repository";
`,
  );

  await writeFile(
    path.join(esPath, 'projections/index.ts'),
    `export * from "./projection-manager";
export * from "./base-projection";
`,
  );

  console.log(chalk.green('  ✓ Event sourcing types'));
  console.log(chalk.green('  ✓ Event store with optimistic concurrency'));
  console.log(chalk.green('  ✓ Snapshot store'));
  console.log(chalk.green('  ✓ Aggregate root base class'));
  console.log(chalk.green('  ✓ Aggregate repository with snapshot support'));
  console.log(chalk.green('  ✓ Projection manager with rebuild capability'));
  console.log(chalk.green('  ✓ Base projection class'));
  console.log(chalk.green('  ✓ Event sourcing module'));
}
