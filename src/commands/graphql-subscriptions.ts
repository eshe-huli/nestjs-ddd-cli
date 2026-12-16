import * as fs from 'fs';
import * as path from 'path';
import chalk from 'chalk';
import { toPascalCase, toCamelCase, toKebabCase } from '../utils/naming.utils';
import { platformDir } from '../layout/layout';
import { renderTemplateSync } from '../generation/render';

export interface GraphQLSubscriptionsOptions {
  module?: string;
  events?: string[];
  useRedis?: boolean;
}

export async function setupGraphQLSubscriptions(
  basePath: string,
  options: GraphQLSubscriptionsOptions = {},
): Promise<void> {
  console.log(chalk.bold.blue('\n📡 Setting up GraphQL Subscriptions\n'));

  const moduleName = options.module || 'shared';
  const pascalName = toPascalCase(moduleName);
  const camelName = toCamelCase(moduleName);
  const kebabName = toKebabCase(moduleName);
  const events = options.events || ['created', 'updated', 'deleted'];
  const useRedis = options.useRedis !== false;

  const baseDir = platformDir(basePath, 'graphql');
  fs.mkdirSync(baseDir, { recursive: true });

  // PubSub service
  const pubSubContent = renderTemplateSync('platform/graphql/pubsub.service.ts.hbs', {
    useRedisText: useRedis
      ? "import { RedisPubSub } from 'graphql-redis-subscriptions';\nimport Redis from 'ioredis';"
      : '',
    useRedisText2: useRedis
      ? 'Uses Redis for distributed pub/sub'
      : 'Uses in-memory pub/sub (single instance only)',
    useRedisText3: useRedis ? ' | RedisPubSub' : '',
    useRedisText4: useRedis
      ? `  private readonly redisPublisher?: Redis;
  private readonly redisSubscriber?: Redis;`
      : '',
    useRedisText5: useRedis
      ? `    const redisOptions = {
      host: process.env.REDIS_HOST || 'localhost',
      port: parseInt(process.env.REDIS_PORT || '6379', 10),
      password: process.env.REDIS_PASSWORD,
      retryStrategy: (times: number) => Math.min(times * 50, 2000),
    };

    if (process.env.USE_REDIS_PUBSUB === 'true') {
      this.redisPublisher = new Redis(redisOptions);
      this.redisSubscriber = new Redis(redisOptions);

      this.pubSub = new RedisPubSub({
        publisher: this.redisPublisher,
        subscriber: this.redisSubscriber,
      });
    } else {
      this.pubSub = new PubSub();
    }`
      : '    this.pubSub = new PubSub();',
    useRedisText6: useRedis
      ? `    if (this.redisPublisher) {
      await this.redisPublisher.quit();
    }
    if (this.redisSubscriber) {
      await this.redisSubscriber.quit();
    }`
      : "    // In-memory PubSub doesn't need cleanup",
  });
  fs.writeFileSync(path.join(baseDir, 'pubsub.service.ts'), pubSubContent);

  // Subscription events
  const subscriptionEventsContent = renderTemplateSync(
    'platform/graphql/subscription-events.ts.hbs',
    {
      pascalName,
      eventsLines: events
        .map((event) => `  ${event.toUpperCase()}: '${camelName}${toPascalCase(event)}',`)
        .join('\n'),
      camelName,
    },
  );
  fs.writeFileSync(path.join(baseDir, 'subscription-events.ts'), subscriptionEventsContent);

  // Subscription resolver
  const subscriptionResolverContent = renderTemplateSync(
    'platform/graphql/subscription.resolver.ts.hbs',
    {
      pascalName,
      kebabName,
      eventsLines: events
        .map((event) => {
          const eventName = `${camelName}${toPascalCase(event)}`;
          const payloadType = `${pascalName}${toPascalCase(event)}Payload`;
          return `
  /**
   * Subscribe to ${event} events
   */
  @Subscription(() => Object, { // Replace Object with your GraphQL type
    name: '${eventName}',
    description: 'Subscribe to ${pascalName} ${event} events',
    filter: (payload, variables, context) => {
      // Add custom filtering logic here
      // Example: filter by ID
      if (variables.id && payload.${eventName}.data.id !== variables.id) {
        return false;
      }
      return true;
    },
    resolve: (payload) => payload.${eventName},
  })
  // @UseGuards(GqlAuthGuard) // Uncomment to require authentication
  ${eventName}(
    @Args('id', { nullable: true }) id?: string,
    @Context() context?: any,
  ): AsyncIterator<any> {
    return this.pubSubService.asyncIterator(${pascalName}SubscriptionEvents.${event.toUpperCase()});
  }`;
        })
        .join('\n'),
      camelName,
    },
  );
  fs.writeFileSync(
    path.join(baseDir, `${kebabName}-subscription.resolver.ts`),
    subscriptionResolverContent,
  );

  // Event publisher service
  const eventPublisherContent = renderTemplateSync('platform/graphql/event-publisher.ts.hbs', {
    pascalName,
    camelName,
  });
  fs.writeFileSync(path.join(baseDir, `${kebabName}-event-publisher.ts`), eventPublisherContent);

  // WebSocket connection manager
  const connectionManagerContent = renderTemplateSync('platform/graphql/connection-manager.ts.hbs');
  fs.writeFileSync(path.join(baseDir, 'connection-manager.ts'), connectionManagerContent);

  // Subscription guard
  const subscriptionGuardContent = renderTemplateSync('platform/graphql/subscription.guard.ts.hbs');
  fs.writeFileSync(path.join(baseDir, 'subscription.guard.ts'), subscriptionGuardContent);

  // GraphQL subscriptions module
  const subscriptionsModuleContent = renderTemplateSync(
    'platform/graphql/subscriptions.module.ts.hbs',
    { pascalName, kebabName },
  );
  fs.writeFileSync(path.join(baseDir, 'subscriptions.module.ts'), subscriptionsModuleContent);

  console.log(chalk.green(`  ✓ Created PubSub service`));
  console.log(chalk.green(`  ✓ Created subscription events`));
  console.log(chalk.green(`  ✓ Created subscription resolver`));
  console.log(chalk.green(`  ✓ Created event publisher`));
  console.log(chalk.green(`  ✓ Created connection manager`));
  console.log(chalk.green(`  ✓ Created subscription guard`));
  console.log(chalk.green(`  ✓ Created subscriptions module`));

  console.log(chalk.bold.green(`\n✅ GraphQL subscriptions setup complete for ${pascalName}`));
  console.log(chalk.cyan(`Generated files in: ${baseDir}`));
  console.log(chalk.gray('  - pubsub.service.ts (PubSub service)'));
  console.log(chalk.gray('  - subscription-events.ts (Event definitions)'));
  console.log(chalk.gray(`  - ${kebabName}-subscription.resolver.ts (Subscription resolver)`));
  console.log(chalk.gray(`  - ${kebabName}-event-publisher.ts (Event publisher)`));
  console.log(chalk.gray('  - connection-manager.ts (WebSocket connections)'));
  console.log(chalk.gray('  - subscription.guard.ts (Auth guard)'));
  console.log(chalk.gray('  - subscriptions.module.ts (Module definition)'));
}
