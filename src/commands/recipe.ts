import * as path from 'node:path';
import chalk from 'chalk';
import { ensureDir, writeFile } from '../utils/file.utils';
import { installDependencies } from '../utils/dependency.utils';

// Import recipe implementations from separate files
import { applyMiddlewareRecipe } from './recipes/middleware.recipe';
import { applyWebSocketRecipe } from './recipes/websocket.recipe';
import { applyMultiTenancyRecipe } from './recipes/multi-tenancy.recipe';
import { applyOAuth2Recipe } from './recipes/oauth2.recipe';
import { applyMessageQueueRecipe } from './recipes/message-queue.recipe';
import { applyElasticsearchRecipe } from './recipes/elasticsearch.recipe';
import { applyEventSourcingRecipe } from './recipes/event-sourcing.recipe';
import { applyBusinessReferenceIdentifiersRecipe } from './recipes/business-reference-identifiers.recipe';
import { applyEventBackboneRecipe } from './recipes/event-backbone.recipe';
import { applyKafkaConsumerRecipe } from './recipes/kafka-consumer.recipe';
import { applyPlatformServiceRuntimeRecipe } from './recipes/platform-service-runtime.recipe';
import { applyPlatformContextRecipe } from './recipes/platform-context.recipe';
import { applyPlatformServiceAccessRequestContextRecipe } from './recipes/platform-service-access-request-context.recipe';
import { applyPlatformParcBoundAuthorizationRecipe } from './recipes/platform-parc-bound-authorization.recipe';
import { applyPlatformParcAuthorizationRecipe } from './recipes/platform-parc-authorization.recipe';
import { applyBanklinkConnectorContractRecipe } from './recipes/banklink-connector-contract.recipe';
import { applyOidcDashboardRecipe } from './recipes/oidc-dashboard.recipe';
import { applyOidcResourceServerRecipe } from './recipes/oidc-resource-server.recipe';
import { applyOAuth2ClientCredentialsRecipe } from './recipes/oauth2-client-credentials.recipe';
import { applyOidcBffSessionRecipe } from './recipes/oidc-bff-session.recipe';
import { applyOAuth2TokenIntrospectionRecipe } from './recipes/oauth2-token-introspection.recipe';
import { applyExternalProjectionWorkerRecipe } from './recipes/external-projection-worker.recipe';
import { applyJestCommonJsCompatibilityRecipe } from './recipes/jest-cjs-compat.recipe';
import { platformRoot, testSupportDir } from '../layout/layout';
import { applyBoundedJsonHttpRecipe } from './recipes/bounded-json-http.recipe';
import { renderTemplateSync } from '../generation/render';

export interface RecipeOptions {
  path?: string;
  installDeps?: boolean;
  dryRun?: boolean;
  migrationTimestamp?: string;
}

async function applyDryRunRecipe(
  recipeName: string,
  basePath: string,
  options: RecipeOptions,
): Promise<void> {
  const handlers: Record<string, (() => Promise<void>) | undefined> = {
    'external-projection-worker': () =>
      applyExternalProjectionWorkerRecipe(basePath, {
        dryRun: true,
        migrationTimestamp: options.migrationTimestamp,
      }),
    'oidc-resource-server': () => applyOidcResourceServerRecipe(basePath, true),
    'oauth2-client-credentials': () => applyOAuth2ClientCredentialsRecipe(basePath, true),
    'oidc-bff-session': () => applyOidcBffSessionRecipe(basePath, true),
    'oauth2-token-introspection': () => applyOAuth2TokenIntrospectionRecipe(basePath, true),
    'kafka-consumer': () => applyKafkaConsumerRecipe(basePath, true),
    'jest-cjs-compat': () => applyJestCommonJsCompatibilityRecipe(basePath, true),
    'platform-parc-bound-authorization': () =>
      applyPlatformParcBoundAuthorizationRecipe(basePath, true),
    'bounded-json-http': () => applyBoundedJsonHttpRecipe(basePath, true),
  };
  const handler = handlers[recipeName];
  if (!handler) {
    throw new Error(
      'Dry-run is currently supported only by external-projection-worker, oidc-resource-server, oauth2-token-introspection, oauth2-client-credentials, oidc-bff-session, kafka-consumer, jest-cjs-compat, platform-parc-bound-authorization, and bounded-json-http',
    );
  }
  await handler();
}

async function installRecipeDependencies(
  basePath: string,
  recipe: { dependencies: string[]; devDependencies: string[] },
): Promise<void> {
  if (recipe.dependencies.length === 0) return;
  console.log(chalk.cyan('  Installing dependencies...'));
  await installDependencies(basePath, recipe.dependencies);
  if (recipe.devDependencies.length > 0) {
    await installDependencies(basePath, recipe.devDependencies, true);
  }
}

const AVAILABLE_RECIPES = {
  'platform-parc-bound-authorization': {
    name: 'PARC bound authorization',
    description:
      'Single-use lease authorization with exact owner scope and current PARC relationship checks',
    dependencies: [],
    devDependencies: [],
  },
  'bounded-json-http': {
    name: 'Bounded JSON HTTP transport',
    description:
      'Framework-independent fixed-origin transport without Nest dependencies or admission policy',
    dependencies: [],
    devDependencies: [],
  },
  'jest-cjs-compat': {
    name: 'NestJS Jest CommonJS compatibility',
    description:
      'Transform ESM-only Nest configuration through Jest without changing production TypeScript',
    dependencies: [],
    devDependencies: [],
  },
  'oauth2-client-credentials': {
    name: 'OAuth2 client credentials',
    description:
      'Bounded grant acquisition with single-flight cache and consumer-owned send policy',
    dependencies: [],
    devDependencies: [],
  },
  'oidc-bff-session': {
    name: 'Confidential OIDC BFF session',
    description:
      'Framework-independent verified OIDC, opaque Lua sessions and durable token retirement',
    dependencies: [],
    devDependencies: [],
  },
  'oauth2-token-introspection': {
    name: 'OAuth2 token introspection',
    description: 'Bounded RFC7662 evidence transport with consumer-owned principal validation',
    dependencies: [],
    devDependencies: [],
  },
  'oidc-resource-server': {
    name: 'Dependency-free OIDC resource-server JWT verification',
    description:
      'Node crypto RS256 verification with explicit JWKS, audience and authorized-client policy',
    dependencies: [],
    devDependencies: [],
  },
  'external-projection-worker': {
    name: 'External Projection Worker',
    description:
      'PostgreSQL projection intents with atomic enqueue, canonical idempotency and fenced leases',
    dependencies: ['@nestjs/common', 'typeorm', 'pg'],
    devDependencies: [],
  },
  'auth-jwt': {
    name: 'JWT Authentication',
    description: 'JWT-based authentication with guards and decorators',
    dependencies: ['@nestjs/jwt', '@nestjs/passport', 'passport', 'passport-jwt', 'bcrypt'],
    devDependencies: ['@types/passport-jwt', '@types/bcrypt'],
  },
  'audit-log': {
    name: 'Audit Logging',
    description: 'Track entity changes with audit log',
    dependencies: [],
    devDependencies: [],
  },
  caching: {
    name: 'Redis Caching',
    description: 'Redis-based caching with decorators',
    dependencies: ['@nestjs/cache-manager', 'cache-manager', 'cache-manager-redis-store', 'redis'],
    devDependencies: ['@types/cache-manager-redis-store'],
  },
  'file-upload': {
    name: 'File Upload',
    description: 'File upload service with local/S3 storage support',
    dependencies: [
      '@nestjs/platform-express',
      'multer',
      '@aws-sdk/client-s3',
      '@aws-sdk/s3-request-presigner',
      'uuid',
    ],
    devDependencies: ['@types/multer', '@types/uuid'],
  },
  notifications: {
    name: 'Notifications',
    description: 'Multi-channel notification system (email, push, SMS)',
    dependencies: ['@nestjs/bull', 'bull', 'nodemailer', 'handlebars'],
    devDependencies: ['@types/nodemailer'],
  },
  webhooks: {
    name: 'Webhooks',
    description: 'Webhook management with retry and signature verification',
    dependencies: ['axios', 'crypto'],
    devDependencies: [],
  },
  filtering: {
    name: 'Advanced Filtering',
    description: 'Query builder utilities with operators (eq, gt, lt, like, in, between)',
    dependencies: [],
    devDependencies: [],
  },
  'service-foundation': {
    name: 'Service Foundation',
    description:
      'Standard platform service baseline: env validation, health, versioning, rate limiting, and filtering',
    dependencies: [
      '@nestjs/config',
      'joi',
      '@nestjs/terminus',
      'pino',
      'pino-pretty',
      'nestjs-pino',
      '@nestjs/throttler',
      'ioredis',
    ],
    devDependencies: [],
  },
  'rate-limiting': {
    name: 'Rate Limiting',
    description: 'Throttling with decorators, Redis-based rate limiting, and IP tracking',
    dependencies: ['@nestjs/throttler', 'ioredis'],
    devDependencies: [],
  },
  health: {
    name: 'Health Checks & Monitoring',
    description: 'Health endpoints, structured logging, and monitoring utilities',
    dependencies: ['@nestjs/terminus', 'pino', 'pino-pretty', 'nestjs-pino'],
    devDependencies: [],
  },
  'api-versioning': {
    name: 'API Versioning',
    description: 'URL/Header-based versioning with deprecation support and migration helpers',
    dependencies: [],
    devDependencies: [],
  },
  'test-factories': {
    name: 'Test Factories & Fixtures',
    description: 'Faker-based factories, test data builders, database seeders, and mock utilities',
    dependencies: ['@faker-js/faker'],
    devDependencies: [],
  },
  middleware: {
    name: 'Middleware, Guards & Interceptors',
    description: 'Common middleware, guards, and interceptors for NestJS applications',
    dependencies: [],
    devDependencies: [],
  },
  websocket: {
    name: 'WebSocket & Real-Time',
    description: 'Socket.IO gateway, rooms, presence tracking, and real-time events',
    dependencies: ['@nestjs/websockets', '@nestjs/platform-socket.io', 'socket.io'],
    devDependencies: [],
  },
  'multi-tenancy': {
    name: 'Multi-Tenancy',
    description: 'SaaS multi-tenant architecture with tenant isolation and scoped repositories',
    dependencies: [],
    devDependencies: [],
  },
  oauth2: {
    name: 'OAuth2 & Social Login',
    description: 'OAuth2/OIDC with Google, GitHub, and enterprise SSO support',
    dependencies: [
      '@nestjs/passport',
      'passport-google-oauth20',
      'passport-github2',
      'openid-client',
    ],
    devDependencies: ['@types/passport-google-oauth20', '@types/passport-github2'],
  },
  'message-queue': {
    name: 'Message Queue (RabbitMQ)',
    description: 'RabbitMQ integration with producers, consumers, dead letters, and retry patterns',
    dependencies: ['@nestjs/microservices', 'amqplib', 'amqp-connection-manager'],
    devDependencies: ['@types/amqplib'],
  },
  elasticsearch: {
    name: 'Elasticsearch Search',
    description: 'Full-text search with Elasticsearch, indexing, and autocomplete',
    dependencies: ['@nestjs/elasticsearch', '@elastic/elasticsearch'],
    devDependencies: [],
  },
  'event-sourcing': {
    name: 'Event Sourcing',
    description: 'Event store, projections, snapshots, and event replay capabilities',
    dependencies: ['@nestjs/cqrs'],
    devDependencies: [],
  },
  'kafka-consumer': {
    name: 'Kafka Transactional Consumer',
    description:
      'Debezium-compatible Kafka consumer with atomic PostgreSQL receipts and handler hooks',
    dependencies: ['kafkajs', 'typeorm', '@nestjs/common'],
    devDependencies: [],
  },
  'event-backbone': {
    name: 'Event Backbone',
    description:
      'Postgres event store/outbox source of truth with opt-in Relay HTTP or Pulsar transport',
    dependencies: [
      '@nestjs/config',
      '@nestjs/schedule',
      '@nestjs/typeorm',
      'typeorm',
      'pg',
      'pulsar-client',
      'joi',
    ],
    devDependencies: [],
  },
  'business-reference-identifiers': {
    name: 'Business Reference Identifiers',
    description: 'Human-readable sidecar references alongside canonical UUID/internal IDs',
    dependencies: [],
    devDependencies: [],
  },
  'platform-service-runtime': {
    name: 'Platform Service Runtime',
    description:
      'Service manifest, health contract, and authenticated idempotent Service Access registration',
    dependencies: [],
    devDependencies: [],
  },
  'platform-context': {
    name: 'Platform Request Context',
    description:
      'Trusted actor, business, application, machine, correlation, and authorization context',
    dependencies: [],
    devDependencies: [],
  },
  'platform-service-access-request-context': {
    name: 'Platform Service Access Request Context',
    description: 'Service Access lease introspection and verified platform context before PARC',
    dependencies: [],
    devDependencies: [],
  },
  'platform-parc-authorization': {
    name: 'Platform PARC Authorization',
    description:
      'PARC capability decorator, orchestration guard, fail-closed client, and audit receipt',
    dependencies: [],
    devDependencies: [],
  },
  'banklink-connector-contract': {
    name: 'BankLink Connector Contract',
    description: 'BankLink NestJS control-plane and Go sidecar connector boundary contract',
    dependencies: [],
    devDependencies: [],
  },
  'oidc-dashboard': {
    name: 'OIDC Dashboard SSO',
    description:
      'OIDC verification plus canonical platform principal resolution for internal dashboards',
    dependencies: ['jose'],
    devDependencies: ['@types/express'],
  },
};

/** Recipes whose concept the 4.0 kernel or platform already owns (SHAPE: one home per concept). */
const OWNED_BY_FOUNDATION: Record<string, string> = {
  pagination:
    'Pagination is part of the kernel: PageRequest and Page in src/shared/application/pagination, PageQueryDto in src/platform/http/dto.',
  'soft-delete':
    'Deletion is generated per aggregate: soft delete by default, --no-delete for none (ddd scaffold / ddd g entity).',
  'joi-env':
    'Settings are validated at boot by src/platform/config/env.schema.ts; connectors validate their own with validateSettings().',
};

export async function applyRecipe(recipeName: string, options: RecipeOptions) {
  const ownedBy = Object.prototype.hasOwnProperty.call(OWNED_BY_FOUNDATION, recipeName)
    ? OWNED_BY_FOUNDATION[recipeName]
    : undefined;
  if (ownedBy) {
    throw new Error(`Recipe '${recipeName}' is not needed in the 4.0 layout. ${ownedBy}`);
  }

  const recipe = AVAILABLE_RECIPES[recipeName as keyof typeof AVAILABLE_RECIPES];

  if (!Object.keys(AVAILABLE_RECIPES).includes(recipeName)) {
    console.log(chalk.red(`Unknown recipe: ${recipeName}`));
    console.log(chalk.yellow('\nAvailable recipes:'));
    Object.entries(AVAILABLE_RECIPES).forEach(([key, value]) => {
      console.log(chalk.cyan(`  ${key.padEnd(34)} - ${value.description}`));
    });
    return;
  }

  console.log(chalk.blue(`\n🧪 Applying recipe: ${recipe.name}`));

  const basePath = options.path || process.cwd();

  if (options.dryRun) {
    await applyDryRunRecipe(recipeName, basePath, options);
    return;
  }

  const installAfterExternalPreflight =
    recipeName === 'external-projection-worker' && options.installDeps
      ? () => installRecipeDependencies(basePath, recipe)
      : undefined;

  if (options.installDeps && !installAfterExternalPreflight) {
    await installRecipeDependencies(basePath, recipe);
  }

  const handlers = {
    'auth-jwt': applyAuthJwtRecipe,
    'audit-log': applyAuditLogRecipe,
    caching: applyCachingRecipe,
    'file-upload': applyFileUploadRecipe,
    notifications: applyNotificationsRecipe,
    webhooks: applyWebhooksRecipe,
    filtering: applyFilteringRecipe,
    'service-foundation': applyServiceFoundationRecipe,
    'rate-limiting': applyRateLimitingRecipe,
    health: applyHealthRecipe,
    'api-versioning': applyApiVersioningRecipe,
    'test-factories': applyTestFactoriesRecipe,
    middleware: applyMiddlewareRecipe,
    websocket: applyWebSocketRecipe,
    'multi-tenancy': applyMultiTenancyRecipe,
    oauth2: applyOAuth2Recipe,
    'message-queue': applyMessageQueueRecipe,
    elasticsearch: applyElasticsearchRecipe,
    'event-sourcing': applyEventSourcingRecipe,
    'event-backbone': applyEventBackboneRecipe,
    'kafka-consumer': applyKafkaConsumerRecipe,
    'business-reference-identifiers': applyBusinessReferenceIdentifiersRecipe,
    'platform-service-runtime': applyPlatformServiceRuntimeRecipe,
    'platform-context': applyPlatformContextRecipe,
    'platform-service-access-request-context': applyPlatformServiceAccessRequestContextRecipe,
    'platform-parc-authorization': applyPlatformParcAuthorizationRecipe,
    'platform-parc-bound-authorization': applyPlatformParcBoundAuthorizationRecipe,
    'banklink-connector-contract': applyBanklinkConnectorContractRecipe,
    'oidc-dashboard': applyOidcDashboardRecipe,
    'oidc-resource-server': applyOidcResourceServerRecipe,
    'jest-cjs-compat': applyJestCommonJsCompatibilityRecipe,
    'oauth2-client-credentials': applyOAuth2ClientCredentialsRecipe,
    'oauth2-token-introspection': applyOAuth2TokenIntrospectionRecipe,
    'oidc-bff-session': applyOidcBffSessionRecipe,
    'bounded-json-http': applyBoundedJsonHttpRecipe,
    'external-projection-worker': (target: string) =>
      applyExternalProjectionWorkerRecipe(target, {
        migrationTimestamp: options.migrationTimestamp,
        beforeWrite: installAfterExternalPreflight,
      }),
  } satisfies Record<keyof typeof AVAILABLE_RECIPES, (target: string) => Promise<void>>;
  await handlers[recipeName as keyof typeof handlers](basePath);

  console.log(chalk.green(`\n✅ Recipe '${recipe.name}' applied successfully!`));

  if (recipe.dependencies.length > 0 && !options.installDeps) {
    console.log(
      chalk.yellow('\n📦 Required dependencies (run with --install-deps to auto-install):'),
    );
    console.log(chalk.cyan(`  npm install ${recipe.dependencies.join(' ')}`));
    if (recipe.devDependencies.length > 0) {
      console.log(chalk.cyan(`  npm install -D ${recipe.devDependencies.join(' ')}`));
    }
  }
}

async function applyServiceFoundationRecipe(basePath: string) {
  // Settings and their boot validation come with the foundation (src/platform/config).
  await applyHealthRecipe(basePath);
  await applyApiVersioningRecipe(basePath);
  await applyRateLimitingRecipe(basePath);
  await applyFilteringRecipe(basePath);

  console.log(chalk.green('  ✓ Service foundation composed from canonical recipes'));
}

async function applyAuthJwtRecipe(basePath: string) {
  const platformFolder = platformRoot(basePath);
  // Beside the platform's own guard and permission port, not over them.
  const authPath = path.join(platformFolder, 'auth', 'jwt');

  await ensureDir(authPath);
  await ensureDir(path.join(authPath, 'guards'));
  await ensureDir(path.join(authPath, 'decorators'));
  await ensureDir(path.join(authPath, 'strategies'));

  // JWT Strategy
  const jwtStrategyContent = renderTemplateSync('recipes/auth-jwt/strategies/jwt.strategy.ts.hbs');
  await writeFile(path.join(authPath, 'strategies/jwt.strategy.ts'), jwtStrategyContent);

  // Auth Guard
  const authGuardContent = renderTemplateSync('recipes/auth-jwt/guards/jwt-auth.guard.ts.hbs');
  await writeFile(path.join(authPath, 'guards/jwt-auth.guard.ts'), authGuardContent);

  // Roles Guard
  const rolesGuardContent = renderTemplateSync('recipes/auth-jwt/guards/roles.guard.ts.hbs');
  await writeFile(path.join(authPath, 'guards/roles.guard.ts'), rolesGuardContent);

  // Decorators
  const publicDecoratorContent = renderTemplateSync(
    'recipes/auth-jwt/decorators/public.decorator.ts.hbs',
  );
  await writeFile(path.join(authPath, 'decorators/public.decorator.ts'), publicDecoratorContent);

  const rolesDecoratorContent = renderTemplateSync(
    'recipes/auth-jwt/decorators/roles.decorator.ts.hbs',
  );
  await writeFile(path.join(authPath, 'decorators/roles.decorator.ts'), rolesDecoratorContent);

  const currentUserDecoratorContent = renderTemplateSync(
    'recipes/auth-jwt/decorators/current-user.decorator.ts.hbs',
  );
  await writeFile(
    path.join(authPath, 'decorators/current-user.decorator.ts'),
    currentUserDecoratorContent,
  );

  // Index exports
  const indexContent = renderTemplateSync('recipes/auth-jwt/index.ts.hbs');
  await writeFile(path.join(authPath, 'index.ts'), indexContent);

  console.log(chalk.green('  ✓ JWT Strategy'));
  console.log(chalk.green('  ✓ Auth Guards (JWT, Roles)'));
  console.log(chalk.green('  ✓ Decorators (Public, Roles, CurrentUser)'));
}

async function applyAuditLogRecipe(basePath: string) {
  const platformFolder = platformRoot(basePath);
  const auditPath = path.join(platformFolder, 'audit');

  await ensureDir(auditPath);

  const auditEntityContent = renderTemplateSync('recipes/audit-log/audit-log.entity.ts.hbs');
  await writeFile(path.join(auditPath, 'audit-log.entity.ts'), auditEntityContent);

  const auditServiceContent = renderTemplateSync('recipes/audit-log/audit.service.ts.hbs');
  await writeFile(path.join(auditPath, 'audit.service.ts'), auditServiceContent);

  const indexContent = `export * from "./audit-log.entity";
export * from "./audit.service";
`;
  await writeFile(path.join(auditPath, 'index.ts'), indexContent);

  console.log(chalk.green('  ✓ AuditLogEntity'));
  console.log(chalk.green('  ✓ AuditService'));
}

async function applyCachingRecipe(basePath: string) {
  const platformFolder = platformRoot(basePath);
  const cachePath = path.join(platformFolder, 'cache');

  await ensureDir(cachePath);

  const cacheDecoratorContent = renderTemplateSync('recipes/caching/cache.decorator.ts.hbs');
  await writeFile(path.join(cachePath, 'cache.decorator.ts'), cacheDecoratorContent);

  const cacheInterceptorContent = renderTemplateSync('recipes/caching/cache.interceptor.ts.hbs');
  await writeFile(path.join(cachePath, 'cache.interceptor.ts'), cacheInterceptorContent);

  const indexContent = `export * from "./cache.decorator";
export * from "./cache.interceptor";
`;
  await writeFile(path.join(cachePath, 'index.ts'), indexContent);

  console.log(chalk.green('  ✓ Cache decorators (Cacheable, CacheInvalidate)'));
  console.log(chalk.green('  ✓ CacheInterceptor'));
}

async function applyFileUploadRecipe(basePath: string) {
  const platformFolder = platformRoot(basePath);
  const uploadPath = path.join(platformFolder, 'upload');

  await ensureDir(uploadPath);
  await ensureDir(path.join(uploadPath, 'strategies'));

  // Storage interface
  const storageInterfaceContent = renderTemplateSync(
    'recipes/file-upload/storage.interface.ts.hbs',
  );
  await writeFile(path.join(uploadPath, 'storage.interface.ts'), storageInterfaceContent);

  // Local storage strategy
  const localStorageContent = renderTemplateSync(
    'recipes/file-upload/strategies/local.strategy.ts.hbs',
  );
  await writeFile(path.join(uploadPath, 'strategies/local.strategy.ts'), localStorageContent);

  // S3 storage strategy
  const s3StorageContent = renderTemplateSync('recipes/file-upload/strategies/s3.strategy.ts.hbs');
  await writeFile(path.join(uploadPath, 'strategies/s3.strategy.ts'), s3StorageContent);

  // Upload service
  const uploadServiceContent = renderTemplateSync('recipes/file-upload/upload.service.ts.hbs');
  await writeFile(path.join(uploadPath, 'upload.service.ts'), uploadServiceContent);

  // Index exports
  const indexContent = renderTemplateSync('recipes/file-upload/index.ts.hbs');
  await writeFile(path.join(uploadPath, 'index.ts'), indexContent);

  console.log(chalk.green('  ✓ StorageProvider interface'));
  console.log(chalk.green('  ✓ LocalStorageStrategy'));
  console.log(chalk.green('  ✓ S3StorageStrategy'));
  console.log(chalk.green('  ✓ UploadService'));
}

async function applyNotificationsRecipe(basePath: string) {
  const platformFolder = platformRoot(basePath);
  const notifPath = path.join(platformFolder, 'notifications');

  await ensureDir(notifPath);
  await ensureDir(path.join(notifPath, 'channels'));
  await ensureDir(path.join(notifPath, 'templates'));

  // Notification interface
  const notifInterfaceContent = renderTemplateSync(
    'recipes/notifications/notification.interface.ts.hbs',
  );
  await writeFile(path.join(notifPath, 'notification.interface.ts'), notifInterfaceContent);

  // Email channel
  const emailChannelContent = renderTemplateSync(
    'recipes/notifications/channels/email.channel.ts.hbs',
  );
  await writeFile(path.join(notifPath, 'channels/email.channel.ts'), emailChannelContent);

  // In-app channel
  const inAppChannelContent = renderTemplateSync(
    'recipes/notifications/channels/in-app.channel.ts.hbs',
  );
  await writeFile(path.join(notifPath, 'channels/in-app.channel.ts'), inAppChannelContent);

  // Notification service
  const notifServiceContent = renderTemplateSync(
    'recipes/notifications/notification.service.ts.hbs',
  );
  await writeFile(path.join(notifPath, 'notification.service.ts'), notifServiceContent);

  // Sample template
  const welcomeTemplateContent = renderTemplateSync(
    'recipes/notifications/templates/welcome.hbs.hbs',
  );
  await writeFile(path.join(notifPath, 'templates/welcome.hbs'), welcomeTemplateContent);

  // Index exports
  const indexContent = renderTemplateSync('recipes/notifications/index.ts.hbs');
  await writeFile(path.join(notifPath, 'index.ts'), indexContent);

  console.log(chalk.green('  ✓ NotificationService'));
  console.log(chalk.green('  ✓ EmailChannel'));
  console.log(chalk.green('  ✓ InAppChannel'));
  console.log(chalk.green('  ✓ Welcome email template'));
}

async function applyWebhooksRecipe(basePath: string) {
  const platformFolder = platformRoot(basePath);
  const webhookPath = path.join(platformFolder, 'webhooks');

  await ensureDir(webhookPath);

  // Webhook entity
  const webhookEntityContent = renderTemplateSync('recipes/webhooks/webhook.entity.ts.hbs');
  await writeFile(path.join(webhookPath, 'webhook.entity.ts'), webhookEntityContent);

  // Webhook delivery entity
  const deliveryEntityContent = renderTemplateSync(
    'recipes/webhooks/webhook-delivery.entity.ts.hbs',
  );
  await writeFile(path.join(webhookPath, 'webhook-delivery.entity.ts'), deliveryEntityContent);

  // Webhook service
  const webhookServiceContent = renderTemplateSync('recipes/webhooks/webhook.service.ts.hbs');
  await writeFile(path.join(webhookPath, 'webhook.service.ts'), webhookServiceContent);

  // Index exports
  const indexContent = renderTemplateSync('recipes/webhooks/index.ts.hbs');
  await writeFile(path.join(webhookPath, 'index.ts'), indexContent);

  console.log(chalk.green('  ✓ WebhookEntity'));
  console.log(chalk.green('  ✓ WebhookDeliveryEntity'));
  console.log(chalk.green('  ✓ WebhookService with retry logic'));
  console.log(chalk.green('  ✓ Signature verification'));
}

async function applyTestFactoriesRecipe(basePath: string) {
  const testPath = testSupportDir(basePath);
  const factoriesPath = path.join(testPath, 'factories');
  const fixturesPath = path.join(testPath, 'fixtures');
  const mocksPath = path.join(testPath, 'mocks');
  const utilsPath = path.join(testPath, 'utils');

  await ensureDir(factoriesPath);
  await ensureDir(fixturesPath);
  await ensureDir(mocksPath);
  await ensureDir(utilsPath);

  // Base factory class
  const baseFactoryContent = renderTemplateSync('recipes/test-factories/base.factory.ts.hbs');
  await writeFile(path.join(factoriesPath, 'base.factory.ts'), baseFactoryContent);

  // Example user factory
  const exampleFactoryContent = renderTemplateSync('recipes/test-factories/example.factory.ts.hbs');
  await writeFile(path.join(factoriesPath, 'example.factory.ts'), exampleFactoryContent);

  // Test data builder pattern
  const builderContent = renderTemplateSync('recipes/test-factories/builder.ts.hbs');
  await writeFile(path.join(factoriesPath, 'builder.ts'), builderContent);

  // Database fixture utilities
  const fixtureUtilsContent = renderTemplateSync('recipes/test-factories/fixture.utils.ts.hbs');
  await writeFile(path.join(fixturesPath, 'fixture.utils.ts'), fixtureUtilsContent);

  // Example fixtures
  const exampleFixturesContent = renderTemplateSync(
    'recipes/test-factories/example.fixtures.ts.hbs',
  );
  await writeFile(path.join(fixturesPath, 'example.fixtures.ts'), exampleFixturesContent);

  // Mock utilities
  const mockUtilsContent = renderTemplateSync('recipes/test-factories/mock.utils.ts.hbs');
  await writeFile(path.join(mocksPath, 'mock.utils.ts'), mockUtilsContent);

  // Test setup utilities
  const testSetupContent = renderTemplateSync('recipes/test-factories/test-setup.utils.ts.hbs');
  await writeFile(path.join(utilsPath, 'test-setup.utils.ts'), testSetupContent);

  // Index exports
  const factoriesIndexContent = renderTemplateSync('recipes/test-factories/factories/index.ts.hbs');
  await writeFile(path.join(factoriesPath, 'index.ts'), factoriesIndexContent);

  const fixturesIndexContent = `export * from "./fixture.utils";
export * from "./example.fixtures";
`;
  await writeFile(path.join(fixturesPath, 'index.ts'), fixturesIndexContent);

  const mocksIndexContent = `export * from "./mock.utils";
`;
  await writeFile(path.join(mocksPath, 'index.ts'), mocksIndexContent);

  const utilsIndexContent = `export * from "./test-setup.utils";
`;
  await writeFile(path.join(utilsPath, 'index.ts'), utilsIndexContent);

  // Main test index
  const mainIndexContent = renderTemplateSync('recipes/test-factories/index.ts.hbs');
  await writeFile(path.join(testPath, 'index.ts'), mainIndexContent);

  console.log(chalk.green('  ✓ Base factory class with state support'));
  console.log(chalk.green('  ✓ Example factories (User, Post) with fluent API'));
  console.log(chalk.green('  ✓ Test data builder pattern'));
  console.log(chalk.green('  ✓ Database fixture manager with dependencies'));
  console.log(
    chalk.green('  ✓ Mock utilities (Repository, QueryBuilder, Prisma, Request/Response)'),
  );
  console.log(chalk.green('  ✓ Test setup utilities (createTestApp, cleanup, waitFor, retry)'));
}

async function applyApiVersioningRecipe(basePath: string) {
  const platformFolder = platformRoot(basePath);
  const versioningPath = path.join(platformFolder, 'versioning');

  await ensureDir(versioningPath);
  await ensureDir(path.join(versioningPath, 'decorators'));
  await ensureDir(path.join(versioningPath, 'interceptors'));

  // Version configuration
  const versionConfigContent = renderTemplateSync('recipes/api-versioning/version.config.ts.hbs');
  await writeFile(path.join(versioningPath, 'version.config.ts'), versionConfigContent);

  // Version decorator
  const versionDecoratorContent = renderTemplateSync(
    'recipes/api-versioning/decorators/version.decorator.ts.hbs',
  );
  await writeFile(
    path.join(versioningPath, 'decorators/version.decorator.ts'),
    versionDecoratorContent,
  );

  // Version interceptor
  const versionInterceptorContent = renderTemplateSync(
    'recipes/api-versioning/interceptors/version-header.interceptor.ts.hbs',
  );
  await writeFile(
    path.join(versioningPath, 'interceptors/version-header.interceptor.ts'),
    versionInterceptorContent,
  );

  // Version guard
  const versionGuardContent = renderTemplateSync(
    'recipes/api-versioning/guards/version.guard.ts.hbs',
  );
  await writeFile(path.join(versioningPath, 'guards/version.guard.ts'), versionGuardContent);

  // Versioning module
  const versioningModuleContent = renderTemplateSync(
    'recipes/api-versioning/versioning.module.ts.hbs',
  );
  await writeFile(path.join(versioningPath, 'versioning.module.ts'), versioningModuleContent);

  // Version migration helper
  const migrationHelperContent = renderTemplateSync(
    'recipes/api-versioning/migration.helper.ts.hbs',
  );
  await writeFile(path.join(versioningPath, 'migration.helper.ts'), migrationHelperContent);

  // Create guards directory and index
  await ensureDir(path.join(versioningPath, 'guards'));
  const guardsIndexContent = `export * from "./version.guard";
`;
  await writeFile(path.join(versioningPath, 'guards/index.ts'), guardsIndexContent);

  // Index exports
  const indexContent = renderTemplateSync('recipes/api-versioning/index.ts.hbs');
  await writeFile(path.join(versioningPath, 'index.ts'), indexContent);

  // Decorators index
  const decoratorsIndexContent = `export * from "./version.decorator";
`;
  await writeFile(path.join(versioningPath, 'decorators/index.ts'), decoratorsIndexContent);

  // Interceptors index
  const interceptorsIndexContent = `export * from "./version-header.interceptor";
`;
  await writeFile(path.join(versioningPath, 'interceptors/index.ts'), interceptorsIndexContent);

  console.log(chalk.green('  ✓ Version configuration (URI/Header/MediaType/Query support)'));
  console.log(chalk.green('  ✓ Version decorators (@ApiVersion, @DeprecatedVersion, @MinVersion)'));
  console.log(chalk.green('  ✓ Version guard with sunset support'));
  console.log(chalk.green('  ✓ Version header interceptor (Deprecation, Sunset, Warning headers)'));
  console.log(chalk.green('  ✓ Migration helper for version transformations'));
}

async function applyHealthRecipe(basePath: string) {
  const platformFolder = platformRoot(basePath);
  const healthPath = path.join(platformFolder, 'health');
  const loggingPath = path.join(platformFolder, 'logging');

  await ensureDir(healthPath);
  await ensureDir(loggingPath);

  // Health controller
  const healthControllerContent = renderTemplateSync('recipes/health/health.controller.ts.hbs');
  await writeFile(path.join(healthPath, 'health.controller.ts'), healthControllerContent);

  // Health module
  const healthModuleContent = renderTemplateSync('recipes/health/health.module.ts.hbs');
  await writeFile(path.join(healthPath, 'health.module.ts'), healthModuleContent);

  // Custom health indicator example
  const customIndicatorContent = renderTemplateSync('recipes/health/custom.indicators.ts.hbs');
  await writeFile(path.join(healthPath, 'custom.indicators.ts'), customIndicatorContent);

  // Logging configuration
  const loggingConfigContent = renderTemplateSync('recipes/health/logger.config.ts.hbs');
  await writeFile(path.join(loggingPath, 'logger.config.ts'), loggingConfigContent);

  // Logging module
  const loggingModuleContent = renderTemplateSync('recipes/health/logging.module.ts.hbs');
  await writeFile(path.join(loggingPath, 'logging.module.ts'), loggingModuleContent);

  // Request context
  const requestContextContent = renderTemplateSync('recipes/health/request-context.ts.hbs');
  await writeFile(path.join(loggingPath, 'request-context.ts'), requestContextContent);

  // Metrics utility
  const metricsContent = renderTemplateSync('recipes/health/metrics.service.ts.hbs');
  await writeFile(path.join(loggingPath, 'metrics.service.ts'), metricsContent);

  // Index exports
  const healthIndexContent = renderTemplateSync('recipes/health/index.ts.hbs');
  await writeFile(path.join(healthPath, 'index.ts'), healthIndexContent);

  const loggingIndexContent = renderTemplateSync('recipes/health/logging/index.ts.hbs');
  await writeFile(path.join(loggingPath, 'index.ts'), loggingIndexContent);

  console.log(chalk.green('  ✓ Health controller (/health, /health/ready, /health/live)'));
  console.log(chalk.green('  ✓ Custom health indicators (Redis, External Services)'));
  console.log(chalk.green('  ✓ Pino logging with redaction'));
  console.log(chalk.green('  ✓ Request context with AsyncLocalStorage'));
  console.log(chalk.green('  ✓ Metrics service with percentiles'));
}

async function applyRateLimitingRecipe(basePath: string) {
  const platformFolder = platformRoot(basePath);
  const rateLimitPath = path.join(platformFolder, 'rate-limit');

  await ensureDir(rateLimitPath);
  await ensureDir(path.join(rateLimitPath, 'guards'));
  await ensureDir(path.join(rateLimitPath, 'decorators'));

  // Custom throttler decorator
  const throttleDecoratorContent = renderTemplateSync(
    'recipes/rate-limiting/decorators/throttle.decorator.ts.hbs',
  );
  await writeFile(
    path.join(rateLimitPath, 'decorators/throttle.decorator.ts'),
    throttleDecoratorContent,
  );

  // Custom throttler guard
  const throttlerGuardContent = renderTemplateSync(
    'recipes/rate-limiting/guards/throttler.guard.ts.hbs',
  );
  await writeFile(path.join(rateLimitPath, 'guards/throttler.guard.ts'), throttlerGuardContent);

  // Redis throttler storage
  const redisStorageContent = renderTemplateSync(
    'recipes/rate-limiting/redis-throttler.storage.ts.hbs',
  );
  await writeFile(path.join(rateLimitPath, 'redis-throttler.storage.ts'), redisStorageContent);

  // Rate limit module
  const moduleContent = renderTemplateSync('recipes/rate-limiting/rate-limit.module.ts.hbs');
  await writeFile(path.join(rateLimitPath, 'rate-limit.module.ts'), moduleContent);

  // Index exports
  const indexContent = renderTemplateSync('recipes/rate-limiting/index.ts.hbs');
  await writeFile(path.join(rateLimitPath, 'index.ts'), indexContent);

  // Decorators index
  const decoratorsIndexContent = `export * from "./throttle.decorator";
`;
  await writeFile(path.join(rateLimitPath, 'decorators/index.ts'), decoratorsIndexContent);

  // Guards index
  const guardsIndexContent = `export * from "./throttler.guard";
`;
  await writeFile(path.join(rateLimitPath, 'guards/index.ts'), guardsIndexContent);

  console.log(
    chalk.green('  ✓ Rate limit decorators (@RateLimit, @StrictRateLimit, @RateLimitByUser)'),
  );
  console.log(chalk.green('  ✓ Custom throttler guard with IP/User tracking'));
  console.log(chalk.green('  ✓ Redis-based throttler storage'));
  console.log(chalk.green('  ✓ Rate limit module'));
}

async function applyFilteringRecipe(basePath: string) {
  const platformFolder = platformRoot(basePath);
  const filterPath = path.join(platformFolder, 'filtering');

  await ensureDir(filterPath);

  // Filter operators and types
  const filterTypesContent = renderTemplateSync('recipes/filtering/filter.types.ts.hbs');
  await writeFile(path.join(filterPath, 'filter.types.ts'), filterTypesContent);

  // TypeORM Query Builder
  const typeormBuilderContent = renderTemplateSync(
    'recipes/filtering/typeorm-query-builder.ts.hbs',
  );
  await writeFile(path.join(filterPath, 'typeorm-query-builder.ts'), typeormBuilderContent);

  // Prisma Query Builder
  const prismaBuilderContent = renderTemplateSync('recipes/filtering/prisma-query-builder.ts.hbs');
  await writeFile(path.join(filterPath, 'prisma-query-builder.ts'), prismaBuilderContent);

  // Index exports
  const indexContent = renderTemplateSync('recipes/filtering/index.ts.hbs');
  await writeFile(path.join(filterPath, 'index.ts'), indexContent);

  console.log(chalk.green('  ✓ Filter types and interfaces'));
  console.log(chalk.green('  ✓ TypeORM query builder utilities'));
  console.log(chalk.green('  ✓ Prisma query builder utilities'));
}

export function listRecipes() {
  console.log(chalk.blue('\n📚 Available Recipes:\n'));

  Object.entries(AVAILABLE_RECIPES).forEach(([key, value]) => {
    console.log(chalk.cyan(`  ${key.padEnd(34)}`), '-', value.description);
    if (value.dependencies.length > 0) {
      console.log(
        chalk.gray(`  ${''.padEnd(34)}   Dependencies: ${value.dependencies.join(', ')}`),
      );
    }
  });

  console.log(chalk.yellow('\nUsage: ddd recipe <recipe-name> [--install-deps]'));
}
