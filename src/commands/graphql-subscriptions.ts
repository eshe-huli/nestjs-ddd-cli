import * as path from 'path';
import chalk from 'chalk';
import { toCamelCase, toPascalCase } from '../utils/naming.utils';
import { platformDir, toConstantCase } from '../layout/layout';
import { loadProject } from '../generation/project';
import { emit, renderTemplateSync, writeOnceSync } from '../generation/render';
import { addToRegistry } from '../generation/wiring';

export interface GraphQLSubscriptionsOptions {
  module?: string;
  events?: string[];
  useRedis?: boolean;
  permission?: string;
  force?: boolean;
  dryRun?: boolean;
}

/**
 * GraphQL subscriptions for one module: its triggers, resolver and publisher
 * live in the module (transport/graphql); the PubSub they share lives in the
 * platform (src/platform/graphql), written once.
 */
export async function setupGraphQLSubscriptions(
  basePath: string,
  options: GraphQLSubscriptionsOptions = {},
): Promise<void> {
  if (!options.module) {
    throw new Error('Name the module whose events subscribers follow: -m <module>.');
  }
  const project = await loadProject({
    path: basePath,
    force: options.force,
    dryRun: options.dryRun,
  });
  const layout = project.module(options.module);
  const events = (options.events ?? ['created', 'updated', 'deleted'])
    .map((event) => event.trim())
    .filter((event) => event.length > 0)
    .map((event) => ({
      name: event,
      key: toConstantCase(event),
      trigger: `${layout.camel}${toPascalCase(event)}`,
    }));
  if (events.length === 0) {
    throw new Error('Name at least one event: -e created,updated.');
  }
  const data = {
    pascalName: layout.pascal,
    camelName: toCamelCase(layout.name),
    kebabName: layout.name,
    events,
    permission: options.permission ?? `${layout.name}.events.subscribe`,
  };

  console.log(chalk.bold.blue(`\n📡 GraphQL subscriptions for ${layout.pascal}\n`));

  // Shared by every module, written once.
  const platform = platformDir(basePath, 'graphql');
  if (!project.dryRun) {
    writeOnceSync(
      path.join(platform, 'pubsub.service.ts'),
      renderTemplateSync('platform/graphql/pubsub.service.ts.hbs', {
        redis: options.useRedis === false ? '' : 'yes',
      }),
    );
    for (const file of [
      'connection-manager.ts',
      'subscription.guard.ts',
      'graphql-pubsub.module.ts',
    ]) {
      writeOnceSync(path.join(platform, file), renderTemplateSync(`platform/graphql/${file}.hbs`));
    }
  }

  const transport = path.join(layout.root, 'transport', 'graphql');
  await emit(
    project,
    path.join(transport, `${layout.name}-subscription-events.ts`),
    'platform/graphql/subscription-events.ts.hbs',
    data,
  );
  await emit(
    project,
    path.join(transport, `${layout.name}-event-publisher.ts`),
    'platform/graphql/event-publisher.ts.hbs',
    data,
  );
  await emit(
    project,
    path.join(transport, 'resolvers', `${layout.name}-subscription.resolver.ts`),
    'platform/graphql/subscription.resolver.ts.hbs',
    data,
  );
  await addToRegistry(project, layout, 'resolvers', [
    {
      imports: [
        `import { ${layout.pascal}SubscriptionResolver } from "./${layout.name}-subscription.resolver";`,
      ],
      item: `${layout.pascal}SubscriptionResolver`,
    },
    {
      imports: [
        `import { ${layout.pascal}EventPublisher } from "../${layout.name}-event-publisher";`,
      ],
      item: `${layout.pascal}EventPublisher`,
    },
  ]);

  console.log(
    chalk.green(`\n✅ ${layout.pascal} subscriptions: ${events.map((e) => e.trigger).join(', ')}`),
  );
  console.log(
    chalk.gray(
      `  Import GraphqlPubSubModule (src/platform/graphql) next to GraphQLModule. Callers need ${data.permission}.`,
    ),
  );
}
