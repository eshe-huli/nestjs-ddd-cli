import * as path from 'path';
import chalk from 'chalk';
import { ensureDir, writeFileOnce } from '../../utils/file.utils';
import { applyBusinessReferenceIdentifiersRecipe } from './business-reference-identifiers.recipe';
import { applyPlatformContextRecipe } from './platform-context.recipe';
import { migrationsDir, platformRoot } from '../../layout/layout';
import { renderTemplateSync } from '../../generation/render';

export async function applyEventBackboneRecipe(basePath: string) {
  const platformFolder = platformRoot(basePath);
  const eventBackbonePath = path.join(platformFolder, 'event-backbone');
  const entitiesPath = path.join(eventBackbonePath, 'entities');
  const publishersPath = path.join(eventBackbonePath, 'publishers');
  const migrationsPath = migrationsDir(basePath);

  await applyBusinessReferenceIdentifiersRecipe(basePath);
  await applyPlatformContextRecipe(basePath);
  await ensureDir(eventBackbonePath);
  await ensureDir(entitiesPath);
  await ensureDir(publishersPath);
  await ensureDir(migrationsPath);

  const constantsContent = renderTemplateSync(
    'recipes/event-backbone/event-backbone.constants.ts.hbs',
  );

  await writeFileOnce(
    path.join(eventBackbonePath, 'event-backbone.constants.ts'),
    constantsContent,
  );

  const typesContent = renderTemplateSync('recipes/event-backbone/event-backbone.types.ts.hbs');

  await writeFileOnce(path.join(eventBackbonePath, 'event-backbone.types.ts'), typesContent);

  const envContent = renderTemplateSync('recipes/event-backbone/event-backbone.env.ts.hbs');

  await writeFileOnce(path.join(eventBackbonePath, 'event-backbone.env.ts'), envContent);

  const errorsContent = renderTemplateSync('recipes/event-backbone/event-backbone.errors.ts.hbs');

  await writeFileOnce(path.join(eventBackbonePath, 'event-backbone.errors.ts'), errorsContent);

  const eventStoreEntityContent = renderTemplateSync(
    'recipes/event-backbone/event-store.orm-entity.ts.hbs',
  );

  await writeFileOnce(
    path.join(entitiesPath, 'event-store.orm-entity.ts'),
    eventStoreEntityContent,
  );

  const outboxEntityContent = renderTemplateSync(
    'recipes/event-backbone/outbox-event.orm-entity.ts.hbs',
  );

  await writeFileOnce(path.join(entitiesPath, 'outbox-event.orm-entity.ts'), outboxEntityContent);

  const checkpointEntityContent = renderTemplateSync(
    'recipes/event-backbone/projection-checkpoint.orm-entity.ts.hbs',
  );

  await writeFileOnce(
    path.join(entitiesPath, 'projection-checkpoint.orm-entity.ts'),
    checkpointEntityContent,
  );

  const eventStoreServiceContent = renderTemplateSync(
    'recipes/event-backbone/event-store.service.ts.hbs',
  );

  await writeFileOnce(
    path.join(eventBackbonePath, 'event-store.service.ts'),
    eventStoreServiceContent,
  );

  const outboxServiceContent = renderTemplateSync('recipes/event-backbone/outbox.service.ts.hbs');

  await writeFileOnce(path.join(eventBackbonePath, 'outbox.service.ts'), outboxServiceContent);

  const noopPublisherContent = renderTemplateSync(
    'recipes/event-backbone/noop-event.publisher.ts.hbs',
  );

  await writeFileOnce(path.join(publishersPath, 'noop-event.publisher.ts'), noopPublisherContent);

  const relayHttpPublisherContent = renderTemplateSync(
    'recipes/event-backbone/relay-http.publisher.ts.hbs',
  );

  await writeFileOnce(
    path.join(publishersPath, 'relay-http.publisher.ts'),
    relayHttpPublisherContent,
  );

  const pulsarPublisherContent = renderTemplateSync(
    'recipes/event-backbone/pulsar-event.publisher.ts.hbs',
  );

  await writeFileOnce(
    path.join(publishersPath, 'pulsar-event.publisher.ts'),
    pulsarPublisherContent,
  );

  const relayServiceContent = renderTemplateSync(
    'recipes/event-backbone/outbox-relay.service.ts.hbs',
  );

  await writeFileOnce(path.join(eventBackbonePath, 'outbox-relay.service.ts'), relayServiceContent);

  const moduleContent = renderTemplateSync('recipes/event-backbone/outbox-backbone.module.ts.hbs');

  // The foundation's EventBackboneModule (EVENT_BUS) stays; this module adds
  // the Postgres event store and outbox next to it.
  await writeFileOnce(path.join(eventBackbonePath, 'outbox-backbone.module.ts'), moduleContent);

  const indexContent = renderTemplateSync('recipes/event-backbone/index.ts.hbs');

  await writeFileOnce(path.join(eventBackbonePath, 'index.ts'), indexContent);

  const timestamp = Date.now();
  const migrationName = `CreateEventBackboneTables${timestamp}`;
  const migrationContent = renderTemplateSync(
    'recipes/event-backbone/CreateEventBackboneTables.ts.hbs',
    { migrationName },
  );

  await writeFileOnce(
    path.join(migrationsPath, `${timestamp}-CreateEventBackboneTables.ts`),
    migrationContent,
  );

  console.log(chalk.green('  ✓ Business reference sidecar recipe installed'));
  console.log(chalk.green('  ✓ Joi environment schema fragment'));
  console.log(chalk.green('  ✓ Postgres event store entities and service'));
  console.log(chalk.green('  ✓ Transactional outbox service and relay'));
  console.log(
    chalk.green('  ✓ Handoff receipts: rows stay open until the receiver confirms, then reconcile'),
  );
  console.log(chalk.green('  ✓ Relay HTTP and Pulsar publishers with transport selection'));
  console.log(chalk.green('  ✓ TypeORM migration for event backbone tables'));
}
