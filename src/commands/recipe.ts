import * as path from 'node:path';
import chalk from 'chalk';
import { ensureDir, writeFileOnce } from '../utils/file.utils';
import { installDependencies } from '../utils/dependency.utils';

// Import recipe implementations from separate files
import { applyWebSocketRecipe } from './recipes/websocket.recipe';
import { applyMessageQueueRecipe } from './recipes/message-queue.recipe';
import { applyElasticsearchRecipe } from './recipes/elasticsearch.recipe';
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
import { platformRoot } from '../layout/layout';
import { applyBoundedJsonHttpRecipe } from './recipes/bounded-json-http.recipe';
import { emitOnce, renderTemplateSync } from '../generation/render';
import { emitMigrationOnce } from '../generation/foundation';
import { loadProject } from '../generation/project';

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
  'file-upload': {
    name: 'File Upload',
    description:
      'Uploads behind a storage port: local disk or S3-compatible, safe keys, content checks',
    dependencies: [
      '@nestjs/platform-express',
      'multer',
      '@aws-sdk/client-s3',
      '@aws-sdk/s3-request-presigner',
    ],
    devDependencies: ['@types/multer'],
  },
  notifications: {
    name: 'Notifications',
    description:
      'Notification outbox: typed templates, sent once per operation, retries, SMTP e-mail; SMS and push as adapters',
    dependencies: ['nodemailer'],
    devDependencies: ['@types/nodemailer'],
  },
  webhooks: {
    name: 'Webhooks',
    description:
      'Outgoing webhooks: an outbox in the caller transaction, Standard Webhooks signatures, retries, SSRF guard',
    dependencies: [],
    devDependencies: [],
  },
  websocket: {
    name: 'WebSocket & Real-Time',
    description: 'Socket.IO gateway, rooms, presence tracking, and real-time events',
    dependencies: ['@nestjs/websockets', '@nestjs/platform-socket.io', 'socket.io'],
    devDependencies: [],
  },
  'message-queue': {
    name: 'Message Queue (RabbitMQ)',
    description:
      'RabbitMQ events: confirmed publishes, @Subscribe consumers, timed retries, dead-letter queues',
    dependencies: ['amqplib', 'amqp-connection-manager'],
    devDependencies: ['@types/amqplib'],
  },
  elasticsearch: {
    name: 'Elasticsearch Search',
    description: 'Elasticsearch 9: field allowlists, tenant scope, bulk indexing, autocomplete',
    dependencies: ['@elastic/elasticsearch'],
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

/** Shared with `ddd health-probes`, which this replaces. */
export const HEALTH_IS_PLATFORM =
  'Health is part of the platform: GET /health (liveness) and GET /health/ready (readiness, checks the database) in src/platform/observability/health, open to probes. `ddd deploy --kubernetes` wires both. The access log and correlation IDs live in src/platform/http.';

const SIGN_IN_IS_THE_IDENTITY_PROVIDERS =
  'Sign-in belongs to the identity provider. APIs verify its tokens with `ddd recipe oidc-resource-server`, which sets the principal before the permission guard runs; browser apps use `ddd recipe oidc-bff-session`.';

/** Recipes whose concept the 4.0 kernel or platform already owns (SHAPE: one home per concept). */
const OWNED_BY_FOUNDATION: Record<string, string> = {
  pagination:
    'Pagination is part of the kernel: PageRequest and Page in src/shared/application/pagination, PageQueryDto in src/platform/http/dto.',
  'soft-delete':
    'Deletion is generated per aggregate: soft delete by default, --no-delete for none (ddd scaffold / ddd g entity).',
  'joi-env':
    'Settings are validated at boot by src/platform/config/env.schema.ts; connectors validate their own with validateSettings().',
  health: HEALTH_IS_PLATFORM,
  'service-foundation':
    'The service foundation is `ddd shared`: settings validated at boot, health probes, error mapping, authentication, operation receipts and the access log. Add versioning, rate limiting or filtering with `ddd api-versioning`, `ddd rate-limiting` and `ddd filter-dsl`.',
  'auth-jwt': SIGN_IN_IS_THE_IDENTITY_PROVIDERS,
  oauth2: SIGN_IN_IS_THE_IDENTITY_PROVIDERS,
  'multi-tenancy':
    'The tenant comes from verified credentials, never from a header the caller chooses: ExecutionContext.tenantId, read with requireTenantId(); repositories scope every query by it.',
  'audit-log':
    'Audit logging is `ddd audit-logging` (one implementation per concept; this recipe wrote over the same files).',
  caching: 'Caching is `ddd caching` (one implementation per concept).',
  filtering:
    'Filtering is `ddd filter-dsl` (one implementation per concept; this recipe wrote over the same files).',
  'rate-limiting': 'Rate limiting is `ddd rate-limiting` (one implementation per concept).',
  'api-versioning':
    'API versioning is `ddd api-versioning` (one implementation per concept; this recipe wrote over the same files).',
  'test-factories':
    'Test factories and fixtures are `ddd test-infra` (one implementation per concept; this recipe wrote over the same files).',
  'event-sourcing':
    'Event sourcing is `ddd event-sourcing` (one implementation per concept; this recipe wrote over the same files).',
  middleware:
    'Correlation IDs, the access log and the permission guard are part of the platform (src/platform/http, src/platform/auth); whether the caller may act on a record is decided in the use case, against the execution context.',
};

export async function applyRecipe(recipeName: string, options: RecipeOptions) {
  const ownedBy = Object.prototype.hasOwnProperty.call(OWNED_BY_FOUNDATION, recipeName)
    ? OWNED_BY_FOUNDATION[recipeName]
    : undefined;
  if (ownedBy) {
    throw new Error(`Recipe '${recipeName}' is retired. ${ownedBy}`);
  }

  const recipe = AVAILABLE_RECIPES[recipeName as keyof typeof AVAILABLE_RECIPES];

  if (!Object.keys(AVAILABLE_RECIPES).includes(recipeName)) {
    console.log(chalk.yellow('Available recipes:'));
    Object.entries(AVAILABLE_RECIPES).forEach(([key, value]) => {
      console.log(chalk.cyan(`  ${key.padEnd(34)} - ${value.description}`));
    });
    throw new Error(`Unknown recipe: ${recipeName}`);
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
    'file-upload': applyFileUploadRecipe,
    notifications: applyNotificationsRecipe,
    webhooks: applyWebhooksRecipe,
    websocket: applyWebSocketRecipe,
    'message-queue': applyMessageQueueRecipe,
    elasticsearch: applyElasticsearchRecipe,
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

async function applyFileUploadRecipe(basePath: string) {
  const platformFolder = platformRoot(basePath);
  const uploadPath = path.join(platformFolder, 'upload');

  await ensureDir(uploadPath);
  await ensureDir(path.join(uploadPath, 'strategies'));

  // Storage interface
  const storageInterfaceContent = renderTemplateSync(
    'recipes/file-upload/storage.interface.ts.hbs',
  );
  await writeFileOnce(path.join(uploadPath, 'storage.interface.ts'), storageInterfaceContent);

  // Local storage strategy
  const localStorageContent = renderTemplateSync(
    'recipes/file-upload/strategies/local.strategy.ts.hbs',
  );
  await writeFileOnce(path.join(uploadPath, 'strategies/local.strategy.ts'), localStorageContent);

  // S3 storage strategy
  const s3StorageContent = renderTemplateSync('recipes/file-upload/strategies/s3.strategy.ts.hbs');
  await writeFileOnce(path.join(uploadPath, 'strategies/s3.strategy.ts'), s3StorageContent);

  // Upload service
  const uploadServiceContent = renderTemplateSync('recipes/file-upload/upload.service.ts.hbs');
  await writeFileOnce(path.join(uploadPath, 'upload.service.ts'), uploadServiceContent);

  await writeFileOnce(
    path.join(uploadPath, 'upload.module.ts'),
    renderTemplateSync('recipes/file-upload/upload.module.ts.hbs'),
  );

  // Index exports
  const indexContent = renderTemplateSync('recipes/file-upload/index.ts.hbs');
  await writeFileOnce(path.join(uploadPath, 'index.ts'), indexContent);

  console.log(
    chalk.gray(
      '  Import UploadModule once. STORAGE_TYPE=local|s3; for s3 set S3_BUCKET, and S3_ENDPOINT for MinIO, Garage or R2.',
    ),
  );
}

async function applyNotificationsRecipe(basePath: string) {
  const project = await loadProject({ path: basePath });
  const target = path.join(project.roots.platform, 'notifications');
  for (const file of [
    'notification-channel.port',
    'notification.orm-entity',
    'notification.templates',
    'notification.settings',
    'smtp-email.channel',
    'notification.dispatcher',
    'notification.worker',
    'notification.service',
    'notifications.module',
    'index',
  ]) {
    await emitOnce(
      project,
      path.join(target, `${file}.ts`),
      `recipes/notifications/${file}.ts.hbs`,
      {},
    );
  }
  await emitMigrationOnce(
    project,
    'create-notifications',
    'recipes/notifications/create-notifications.migration.ts.hbs',
  );
  console.log(
    chalk.gray(
      '  Import NotificationsModule and set NOTIFICATION_SMTP_URL and NOTIFICATION_EMAIL_FROM. Queue with\n' +
        '  notifications.notify(channel, recipient, template, data, operationKey) inside the use case;\n' +
        '  add SMS or push as NotificationChannel adapters in NotificationsModule.',
    ),
  );
}

async function applyWebhooksRecipe(basePath: string) {
  const project = await loadProject({ path: basePath });
  const target = path.join(project.roots.platform, 'webhook-delivery');
  for (const file of [
    'webhook-endpoint.orm-entity',
    'webhook-delivery.orm-entity',
    'webhook-signature',
    'webhook-url.policy',
    'webhook-secret.box',
    'webhook-http.client',
    'webhook.settings',
    'webhook.dispatcher',
    'webhook-delivery.worker',
    'webhook.service',
    'webhook-delivery.module',
    'index',
  ]) {
    await emitOnce(project, path.join(target, `${file}.ts`), `recipes/webhooks/${file}.ts.hbs`, {});
  }
  await emitMigrationOnce(
    project,
    'create-webhooks',
    'recipes/webhooks/create-webhooks.migration.ts.hbs',
  );
  console.log(
    chalk.gray(
      '  Import WebhookDeliveryModule and set WEBHOOK_SECRETS_KEY (openssl rand -base64 32). Enqueue with\n' +
        '  webhooks.enqueue(type, data, operationKey) inside the use case, so the event leaves only if it commits.\n' +
        '  Receivers verify with verifyWebhook() or any Standard Webhooks library.',
    ),
  );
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
