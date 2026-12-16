/**
 * Complete Event Sourcing Framework
 * Full infrastructure for event sourcing architecture
 */

import * as path from 'path';
import chalk from 'chalk';
import { ensureDir, writeFile } from '../utils/file.utils';
import { platformDir } from '../layout/layout';
import { renderTemplateSync } from '../generation/render';

export interface EventSourcingOptions {
  path?: string;
  snapshotThreshold?: number;
  eventStore?: 'postgres' | 'mongodb' | 'memory';
}

export async function setupEventSourcingFramework(
  basePath: string,
  options: EventSourcingOptions = {},
): Promise<void> {
  console.log(chalk.bold.blue('\n📦 Setting up Event Sourcing Framework\n'));

  const esPath = platformDir(basePath, 'event-sourcing');
  await ensureDir(esPath);
  await ensureDir(path.join(esPath, 'decorators'));
  await ensureDir(path.join(esPath, 'stores'));
  await ensureDir(path.join(esPath, 'handlers'));
  await ensureDir(path.join(esPath, 'projections'));

  // Generate core types
  await generateEventTypes(esPath);

  // Generate aggregate root
  await generateAggregateRoot(esPath);

  // Generate event store
  await generateEventStore(esPath, options);

  // Generate snapshot store
  await generateSnapshotStore(esPath, options);

  // Generate event bus
  await generateEventBus(esPath);

  // Generate projection manager
  await generateProjectionManager(esPath);

  // Generate decorators
  await generateDecorators(esPath);

  // Generate module
  await generateEventSourcingModule(esPath);

  // Generate index
  await writeFile(
    path.join(esPath, 'index.ts'),
    renderTemplateSync('platform/event-sourcing/index.ts.hbs'),
  );

  console.log(chalk.green('\n✅ Event Sourcing Framework set up!'));
}

async function generateEventTypes(esPath: string): Promise<void> {
  const content = renderTemplateSync('platform/event-sourcing/event.types.ts.hbs');

  await writeFile(path.join(esPath, 'event.types.ts'), content);
  console.log(chalk.green('  ✓ Event types'));
}

async function generateAggregateRoot(esPath: string): Promise<void> {
  const content = renderTemplateSync('platform/event-sourcing/aggregate-root.ts.hbs');

  await writeFile(path.join(esPath, 'aggregate-root.ts'), content);
  console.log(chalk.green('  ✓ Aggregate root'));
}

async function generateEventStore(esPath: string, options: EventSourcingOptions): Promise<void> {
  const content = renderTemplateSync('platform/event-sourcing/stores/event.store.ts.hbs');

  await writeFile(path.join(esPath, 'stores/event.store.ts'), content);
  console.log(chalk.green('  ✓ Event store'));
}

async function generateSnapshotStore(esPath: string, options: EventSourcingOptions): Promise<void> {
  const content = renderTemplateSync('platform/event-sourcing/stores/snapshot.store.ts.hbs', {
    snapshotThresholdValue: options.snapshotThreshold || 100,
  });

  await writeFile(path.join(esPath, 'stores/snapshot.store.ts'), content);
  console.log(chalk.green('  ✓ Snapshot store'));
}

async function generateEventBus(esPath: string): Promise<void> {
  const content = renderTemplateSync('platform/event-sourcing/event-bus.ts.hbs');

  await writeFile(path.join(esPath, 'event-bus.ts'), content);
  console.log(chalk.green('  ✓ Event bus'));
}

async function generateProjectionManager(esPath: string): Promise<void> {
  const content = renderTemplateSync(
    'platform/event-sourcing/projections/projection.manager.ts.hbs',
  );

  await writeFile(path.join(esPath, 'projections/projection.manager.ts'), content);
  console.log(chalk.green('  ✓ Projection manager'));
}

async function generateDecorators(esPath: string): Promise<void> {
  const content = renderTemplateSync('platform/event-sourcing/decorators/index.ts.hbs');

  await writeFile(path.join(esPath, 'decorators/index.ts'), content);
  await writeFile(path.join(esPath, 'decorators.ts'), `export * from './decorators/index';`);
  console.log(chalk.green('  ✓ Decorators'));
}

async function generateEventSourcingModule(esPath: string): Promise<void> {
  const content = renderTemplateSync('platform/event-sourcing/event-sourcing.module.ts.hbs');

  await writeFile(path.join(esPath, 'event-sourcing.module.ts'), content);
  console.log(chalk.green('  ✓ Event sourcing module'));
}
