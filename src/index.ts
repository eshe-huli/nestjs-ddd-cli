#!/usr/bin/env node

import { Command, Option } from 'commander';
import chalk from 'chalk';
import { generateModule } from './commands/generate-module';
import { generateEntity } from './commands/generate-entity';
import { generateUseCase } from './commands/generate-usecase';
import { generateService } from './commands/generate-service';
import { generateController } from './commands/generate-controller';
import { generateDto } from './commands/generate-dto';
import { generateEvent } from './commands/generate-event';
import { generateQuery } from './commands/generate-query';
import { generateAll } from './commands/generate-all';
import { initProject } from './commands/init-project';
import { updateCli } from './commands/update-cli';
import { updateDeps } from './commands/update-deps';
import { applyRecipe, listRecipes, HEALTH_IS_PLATFORM } from './commands/recipe';
import { generateShared } from './commands/generate-shared';
import { runDoctor } from './commands/doctor';
import { interactiveScaffold } from './commands/interactive-scaffold';
import { generateFromSchema, createSampleSchema } from './commands/generate-from-schema';
import { generateDeployment } from './commands/generate-deployment';
import { generateMigrationDeployment } from './commands/generate-migration-deployment';
import { getCurrentPackageVersion } from './utils/dependency.utils';
import { notifyOfUpdate } from './utils/update-notifier';
import { initConfig } from './commands/init-config';
import { runEnhancedDoctor } from './commands/doctor-enhanced';
import { exportOpenApi } from './commands/openapi-export';
import { createMigration, diffMigration, generateMigration } from './commands/migration';
import { generateGraphQLTypes } from './commands/graphql-types';
import { analyzeDependencies } from './commands/dependency-graph';
import {
  listPlugins,
  installPluginCommand,
  uninstallPluginCommand,
  runPluginCommand,
  scaffoldPlugin,
} from './commands/recipe-plugin';
import { debugTemplate } from './commands/template-debug';
import { perf } from './utils/performance.utils';
import { analyzeCode } from './commands/code-analyzer';
import { batchGenerate, createBatchSchema } from './commands/batch-generate';
import { setupMultiDatabase } from './commands/multi-database';
import { initEnvManager, validateEnvCommand } from './commands/env-manager';
import { analyzePerformance } from './commands/perf-analyzer';
import { initMonorepo, addWorkspace } from './commands/monorepo';
import { generateFilterDSL } from './commands/filter-dsl';
import { setupEventSourcingFramework } from './commands/event-sourcing-full';
import { setupTestInfrastructure } from './commands/test-factory-full';
import { generateValueObject, setupValueObjects } from './commands/generate-value-object';
import { generateRepository, setupRepositoryInfrastructure } from './commands/generate-repository';
import {
  generateDomainService,
  setupDomainServiceInfrastructure,
} from './commands/generate-domain-service';
import { generateOrchestrator } from './commands/generate-orchestrator';
import { addProvider, generatePort } from './commands/provider';
import { setupApiVersioning } from './commands/api-versioning';
import { setupRateLimiting } from './commands/rate-limiting';
import { setupAuditLogging } from './commands/audit-logging';
import { setupI18n } from './commands/i18n-setup';
import { setupAggregateValidator } from './commands/aggregate-validator';
import { setupApiContracts } from './commands/api-contracts';
import { setupResiliencePatterns } from './commands/resilience-patterns';
import { setupObservability } from './commands/observability-tracing';
import { setupFeatureFlags } from './commands/feature-flags';
import { setupCachingStrategies } from './commands/caching-strategies';
import { setupSecurityPatterns } from './commands/security-patterns';
import { setupDbOptimization } from './commands/db-optimization';
import { setupDatabaseSeeding } from './commands/database-seeding';
import { setupMetricsPrometheus } from './commands/metrics-prometheus';
import { setupGraphQLSubscriptions } from './commands/graphql-subscriptions';
import { getDryRunFiles, resetDryRunFiles } from './utils/file.utils';
import { useProjectTemplates } from './generation/render';

const program = new Command();

/** Runs a command action and turns any failure into one error line and exit code 1. */
function run<TArgs extends unknown[]>(action: (...args: TArgs) => Promise<void>) {
  return async (...args: TArgs): Promise<void> => {
    try {
      await action(...args);
    } catch (error) {
      console.error(chalk.red('Error:'), (error as Error).message);
      process.exit(1);
    }
  };
}

/** A command that no longer exists: hidden from help, it names what replaced it. */
function retire(name: string, message: string): void {
  program
    .command(name, { hidden: true })
    .allowUnknownOption()
    .allowExcessArguments()
    .action(
      run(async () => {
        throw new Error(message);
      }),
    );
}

// Every command renders templates from the project at --path, overrides first.
program.hook('preAction', (_program, action) => {
  if (['migrate', 'impact'].includes(action.name())) return;
  const { path: basePath } = action.opts<{ path?: string }>();
  useProjectTemplates(basePath ?? process.cwd());
});

program
  .name('ddd')
  .description('Generate, migrate and explore NestJS DDD projects')
  .version(getCurrentPackageVersion());

// Tell the user about a newer release found by an earlier check; never waits on the network.
if (!['migrate', 'impact'].includes(process.argv[2] ?? ''))
  notifyOfUpdate(getCurrentPackageVersion());

program
  .command('impact [query...]')
  .description('Explore callers, dependencies and side effects without running the application')
  .option('-p, --path <directory>', 'Project root', process.cwd())
  .option('--service <name>', 'Service name for this source scan')
  .option('--input <graph>', 'Load an exported JSON graph instead of reading source')
  .addOption(
    new Option('-f, --format <type>', 'Output format').choices([
      'text',
      'json',
      'mermaid',
      'dot',
      'plantuml',
      'svg',
      'html',
    ]),
  )
  .addOption(
    new Option('--level <level>', 'Presentation detail').choices([
      'function',
      'class',
      'module',
      'service',
    ]),
  )
  .option('--depth <hops>', 'Maximum number of links from the starting node')
  .option('--json', 'Print machine-readable output')
  .option('--full', 'Expand the default display limits')
  .option('-o, --output <file>', 'Write a new file, inferring its format from the extension')
  .option('--before <graph>', 'Compare against an exported graph with diff')
  .option('--since <revision>', 'Compare a Git revision to this checkout for diff or tests')
  .option('--observed <file>', 'Use local calls or OTLP JSON for trace or sequence')
  .option(
    '--strict',
    "Return a failure for definite contract or trace violations, and for rules that can't be confirmed",
  )
  .addHelpText(
    'after',
    `
Queries:
  ddd impact                               Project summary
  ddd impact find Orders                   Find full IDs for ambiguous names
  ddd impact OrdersService.submit          Incoming and outgoing calls
  ddd impact used-by table:orders          Follow callers upstream
  ddd impact needs 'POST /orders'          Follow dependencies downstream
  ddd impact path 'POST /orders' table:orders
  ddd impact sequence 'POST /orders' -o calls.mmd
  ddd impact graph --json -o orders.json
  ddd impact merge orders.json billing.json -o services.json
  ddd impact open --input services.json    Write an offline HTML explorer
  ddd impact init -o src/impact.contracts.ts
  ddd impact check [subject]               Check explicit declarations and module limits
  ddd impact rules [subject]               Check the order things happen in, such as no
                                           network call inside a transaction
  ddd impact nest [dist/app.module.js]     Compare with the graph of the built service's NestJS
  ddd impact trace calls.json              Compare recorded calls with source
  ddd impact diff --since HEAD             Compare source dependencies
  ddd impact tests --since HEAD            Suggest tests for changed files
  ddd impact unused                        Find possible missing callers

Use module:name or a full node ID for an exact scope. Static paths are possibilities.
The existing deps command remains available for the module import graph.`,
  )
  .action(
    run(async (query: string[], options) => {
      const { impact } = await import('./commands/impact');
      impact(query, options);
    }),
  );

program
  .command('migrate')
  .description(
    'Preview or apply a source layout migration to DDD 4. Does not run database migrations.',
  )
  .option('-p, --path <directory>', 'Project root', process.cwd())
  .option('--modules <directory>', 'Project-relative modules directory')
  .option(
    '--adopt <directory=name>',
    'Bring an existing feature into modules (repeatable)',
    (value: string, previous: string[]) => [...previous, value],
    [] as string[],
  )
  .option(
    '--map <file>',
    'JSON object mapping ambiguous module files to project-relative destinations',
  )
  .addOption(
    new Option('--foundation <policy>', 'Who maintains infrastructure after migration').choices([
      'project',
      'managed',
    ]),
  )
  .option('--dry-run', 'Preview without writing (default)')
  .option('--apply', 'Apply the complete plan or restore the original files on error')
  .option('--expect <id>', 'Apply only the reviewed source and plan')
  .option('--full', 'Show all moves and warnings')
  .option('--json', 'Print the complete plan as JSON')
  .addOption(new Option('--format <format>').choices(['text', 'json']))
  .action(
    run(async (options) => {
      const { migrate } = await import('./commands/migrate');
      migrate(options);
    }),
  );

program
  .command('generate <type> <name>')
  .alias('g')
  .description(
    'Generate one item in its place (types: module, entity, controller, usecase, command, query, event, service, dto, value-object, port, all)',
  )
  .option('-m, --module <module>', 'Owning module')
  .option('--kind <kind>', 'DTO kind (request, response, filter)', 'request')
  .option('-p, --path <path>', 'Base path for generation', process.cwd())
  .option(
    '-f, --fields <fields>',
    'Fields (for example: "amount:money status:enum:pending,paid tenantId:uuid:serverOwned")',
  )
  .option(
    '--public-id',
    'Add a UUIDv4 publicId shown outside; the UUIDv7 primary key stays internal',
    false,
  )
  .option('--no-delete', 'Omit the delete route, command, use case and repository method')
  .option('--shared', 'Value objects: write it to the shared kernel instead of a module', false)
  .option(
    '--owner',
    'Ports: a port to one company owner service instead of a gateway to providers',
    false,
  )
  .addOption(new Option('--with-graphql').hideHelp())
  .option('--force', 'Overwrite files that already exist', false)
  .option('--dry-run', 'Preview files that would be generated without writing', false)
  .option('--install-deps', 'Install required dependencies', false)
  .action(
    run(async (type, name, options) => {
      if (options.dryRun) {
        resetDryRunFiles();
      }

      switch (type.toLowerCase()) {
        case 'module':
          await generateModule(name, options);
          break;
        case 'entity':
          await generateEntity(name, options);
          break;
        case 'controller':
          await generateController(name, options);
          break;
        case 'usecase':
        case 'use-case':
        case 'command':
          await generateUseCase(name, { ...options, command: type.toLowerCase() === 'command' });
          break;
        case 'value-object':
        case 'vo':
          await generateValueObject(name, options);
          break;
        case 'port':
          await generatePort(name, options);
          break;
        case 'service':
          await generateService(name, options);
          break;
        case 'event':
          await generateEvent(name, options);
          break;
        case 'query':
          await generateQuery(name, options);
          break;
        case 'dto':
          await generateDto(name, options);
          break;
        case 'all':
          await generateAll(name, options);
          break;
        default:
          console.error(chalk.red(`Unknown type: ${type}`));
          console.log(
            chalk.yellow(
              'Available types: module, entity, controller, usecase, command, query, event, service, dto, value-object, port, all',
            ),
          );
          process.exit(1);
      }

      if (options.dryRun && type.toLowerCase() !== 'all') {
        const plannedFiles = getDryRunFiles();
        console.log(chalk.yellow('\nDry run: no files were written.'));
        for (const change of plannedFiles) {
          console.log(chalk.gray(`  ${change.action}: ${change.filePath}`));
        }
      }
    }),
  );

program
  .command('scaffold <entityName>')
  .alias('s')
  .description('Generate complete aggregate scaffolding for an entity')
  .option('-m, --module <module>', 'Module name (will be created if not exists)')
  .option('-p, --path <path>', 'Base path for generation', process.cwd())
  .option(
    '-f, --fields <fields>',
    'Entity fields (for example: "amount:money tenantId:uuid:serverOwned")',
  )
  .option(
    '--public-id',
    'Add a UUIDv4 publicId shown outside; the UUIDv7 primary key stays internal',
    false,
  )
  .option('--no-delete', 'Omit the delete route, command, use case and repository method')
  .addOption(new Option('-o, --orm <orm>').hideHelp())
  .addOption(new Option('--with-graphql').hideHelp())
  .option('--force', 'Overwrite files that already exist', false)
  .option('--dry-run', 'Preview files that would be generated without writing', false)
  .option('--install-deps', 'Install required dependencies', false)
  .action(
    run(async (entityName, options) => {
      await generateAll(entityName, options);
    }),
  );

// Interactive scaffold wizard
program
  .command('wizard')
  .alias('w')
  .description('Interactive scaffold wizard - guided entity and module creation')
  .option('-p, --path <path>', 'Base path for generation', process.cwd())
  .action(
    run(async (options) => {
      await interactiveScaffold(options);
    }),
  );

// Generate from schema file
program
  .command('from-schema <schemaPath>')
  .alias('fs')
  .description('Generate entities from a JSON/YAML schema file')
  .option('-p, --path <path>', 'Base path for generation', process.cwd())
  .option('--with-tests', 'Generate test files', false)
  .option('--install-deps', 'Install required dependencies', false)
  .action(
    run(async (schemaPath, options) => {
      await generateFromSchema(schemaPath, options);
    }),
  );

// Create sample schema file
program
  .command('schema-init [outputPath]')
  .description('Create a sample schema file for reference')
  .option('-p, --path <path>', 'Base path for the file', process.cwd())
  .action(
    run(async (outputPath = 'ddd-schema.json', options) => {
      await createSampleSchema(outputPath, options);
    }),
  );

// Initialize a new NestJS project with DDD structure
program
  .command('init <projectName>')
  .description(
    'Create a NestJS service: strict TypeScript, the shared kernel, platform and migrations',
  )
  .option('-p, --path <path>', 'Path where the project will be created')
  .option('--skip-install', 'Write the files without installing dependencies')
  .option('--package-manager <manager>', 'npm (runs on Node) or bun (runs on Bun)', 'npm')
  .option('--no-with-ddd', 'Create a plain project without the DDD kernel, platform and folders')
  .addOption(new Option('--skip-update').hideHelp())
  .addOption(new Option('--collection <collection>').hideHelp())
  .action(
    run(async (projectName, options) => {
      await initProject(projectName, options);
    }),
  );

// Update the CLI to the latest version
program
  .command('update')
  .description('Update the CLI to the latest version')
  .option('-f, --force', 'Force update even if already on latest version')
  .action(
    run(async (options) => {
      await updateCli(options);
    }),
  );

// Update project dependencies
program
  .command('update-deps')
  .description('Check and update project dependencies')
  .option('-p, --path <path>', 'Path to the project', process.cwd())
  .option('-a, --all', 'Update all outdated dependencies without prompting')
  .action(
    run(async (options) => {
      await updateDeps(options);
    }),
  );

// Apply a recipe (common patterns)
program
  .command('recipe [recipeName]')
  .description(
    'Apply a selectable common pattern recipe; run without a recipe name to list available recipes',
  )
  .option('-p, --path <path>', 'Path to the project', process.cwd())
  .option(
    '--dry-run',
    'Preview supported recipe output without writes or dependency installation',
    false,
  )
  .option(
    '--migration-timestamp <timestamp>',
    'Explicit 13-digit migration timestamp required by recipes that emit migrations',
  )
  .option('--install-deps', 'Install required dependencies', false)
  .action(
    run(async (recipeName, options) => {
      if (!recipeName) {
        listRecipes();
      } else {
        await applyRecipe(recipeName, options);
      }
    }),
  );

// Generate shared module
program
  .command('shared')
  .description(
    'Write the shared kernel (src/shared) and the platform (src/platform), or bring them to this release',
  )
  .option('-p, --path <path>', 'Path to the project', process.cwd())
  .option(
    '--force',
    'Take every file as released, over changes made in the project (the operation-key namespace is never rewritten)',
    false,
  )
  .option('--dry-run', 'Preview files that would be generated without writing', false)
  .option('--install-deps', 'Install required dependencies', false)
  .action(
    run(async (options) => {
      await generateShared(options);
    }),
  );

// Generate deployment configurations
program
  .command('deploy')
  .description('Generate deployment configurations (Docker, CI/CD, Kubernetes)')
  .option('-p, --path <path>', 'Path to the project', process.cwd())
  .option('--no-docker', 'Skip Dockerfile generation')
  .option('--no-compose', 'Skip docker-compose.yml generation')
  .option('--ci <type>', 'CI/CD pipeline type (github, gitlab, none)', 'github')
  .option('--kubernetes', 'Generate Kubernetes manifests', false)
  .action(
    run(async (options) => {
      await generateDeployment(options);
    }),
  );

program
  .command('deploy-migrations')
  .description('Generate a TypeORM migration runner and immutable-image Argo PreSync Job')
  .option('-p, --path <path>', 'Path to the project', process.cwd())
  .requiredOption('--image <image>', 'Application image pinned by sha256 digest')
  .option('--app-name <name>', 'Kubernetes application name; defaults to package name')
  .option('--database-secret <name>', 'Secret containing DATABASE_URL')
  .option('--database-url-key <key>', 'Database URL key in the Secret', 'DATABASE_URL')
  .option('--config-map <name>', 'ConfigMap containing DATABASE_SSL')
  .option('--database-ssl-key <key>', 'Database SSL key in the ConfigMap', 'DATABASE_SSL')
  .option('--database-ssl-ca-secret <name>', 'Secret containing a trusted database CA')
  .option('--database-ssl-ca-key <key>', 'Database CA key in the Secret')
  .option(
    '--database-ssl-insecure-skip-verify',
    'Explicitly disable database certificate verification',
    false,
  )
  .option('--image-pull-secret <name>', 'Registry pull Secret')
  .option('--dry-run', 'Preview generated files without writing', false)
  .action(async (options) => {
    try {
      await generateMigrationDeployment(options);
    } catch (error) {
      console.error(chalk.red('Error:'), (error as Error).message);
      process.exitCode = 1;
    }
  });

// Health check
program
  .command('doctor')
  .description('Check project health and validate DDD structure')
  .option('-p, --path <path>', 'Path to the project', process.cwd())
  .option('--app <workspace>', 'NestJS app workspace path or name inside a monorepo')
  .option('--enhanced', 'Run enhanced doctor with DDD pattern checks', false)
  .option('--fix', 'Auto-fix issues where possible', false)
  .option('-v, --verbose', 'Show detailed output', false)
  .action(
    run(async (options) => {
      if (options.enhanced) {
        await runEnhancedDoctor(options.path || process.cwd(), {
          app: options.app,
          fix: options.fix,
          verbose: options.verbose,
        });
      } else {
        const healthy = await runDoctor(options);
        if (!healthy) process.exitCode = 1;
      }
    }),
  );

// Configuration
program
  .command('config')
  .description('Write .dddrc.json with the settings the generators read, at their defaults')
  .option('-p, --path <path>', 'Path to the project', process.cwd())
  .option('-f, --force', 'Overwrite an existing .dddrc.json', false)
  .action(
    run(async (options) => {
      await initConfig({ path: options.path, force: options.force });
    }),
  );

// OpenAPI export
program
  .command('openapi')
  .description(
    'Write the OpenAPI description the service builds from its decorators, without a database',
  )
  .option('-p, --path <path>', 'Path to the project', process.cwd())
  .option('-o, --output <file>', 'Output file, relative to the project', 'openapi.json')
  .action(
    run(async (options) => {
      await exportOpenApi(options.path || process.cwd(), { output: options.output });
    }),
  );

// Migrations
program
  .command('migration <action> [name]')
  .description(
    'Migrations: `create <name>` writes an empty one; `generate <name>` asks TypeORM for the SQL that brings the database in line with the entities',
  )
  .option('-p, --path <path>', 'Path to the project', process.cwd())
  .option('--migration-path <path>', 'Directory for `create`, relative to the project')
  .option('--dry-run', 'Preview `create` without writing', false)
  .action(
    run(async (action, name, options) => {
      const basePath = options.path || process.cwd();
      if (action !== 'create' && action !== 'generate') {
        throw new Error(`Unknown action ${action}: use create or generate`);
      }
      if (!name)
        throw new Error(`A migration name is required: ddd migration ${action} add-invoice-notes`);
      if (action === 'create') {
        await createMigration(basePath, {
          name,
          path: options.migrationPath,
          dryRun: options.dryRun,
        });
      } else {
        await generateMigration(basePath, name);
      }
    }),
  );

// GraphQL types generator
program
  .command('graphql-types')
  .description('Generate GraphQL input/output types from entities')
  .option('-p, --path <path>', 'Path to the project', process.cwd())
  .option('-m, --module <module>', 'Specific module to generate types for')
  .action(
    run(async (options) => {
      await generateGraphQLTypes(options.path || process.cwd(), { module: options.module });
    }),
  );

// Dependency graph analyzer
program
  .command('deps')
  .description('Analyze module dependencies and detect circular references')
  .option('-p, --path <path>', 'Path to the project', process.cwd())
  .option('-f, --format <format>', 'Output format (text, json, mermaid, dot)', 'text')
  .option('-o, --output <file>', 'Output file for graph export')
  .option('--circular', 'Show circular dependencies only', false)
  .action(
    run(async (options) => {
      await analyzeDependencies(options.path || process.cwd(), {
        format: options.format,
        output: options.output,
        showCircular: options.circular,
      });
    }),
  );

// Plugin management
program
  .command('plugin <action> [name]')
  .description('Manage recipe plugins (actions: list, install, uninstall, run, create)')
  .option('-p, --path <path>', 'Path to the project', process.cwd())
  .action(
    run(async (action, name, options) => {
      const basePath = options.path || process.cwd();
      switch (action) {
        case 'list':
          await listPlugins(basePath);
          break;
        case 'install':
          if (!name) {
            console.error(chalk.red('Plugin source is required'));
            process.exit(1);
          }
          await installPluginCommand(basePath, name);
          break;
        case 'uninstall':
          if (!name) {
            console.error(chalk.red('Plugin name is required'));
            process.exit(1);
          }
          await uninstallPluginCommand(basePath, name);
          break;
        case 'run':
          if (!name) {
            console.error(chalk.red('Plugin name is required'));
            process.exit(1);
          }
          await runPluginCommand(basePath, name);
          break;
        case 'create':
          if (!name) {
            console.error(chalk.red('Plugin name is required'));
            process.exit(1);
          }
          await scaffoldPlugin(basePath, name);
          break;
        default:
          console.error(chalk.red(`Unknown action: ${action}`));
          console.log(chalk.yellow('Available actions: list, install, uninstall, run, create'));
      }
    }),
  );

// Template debugger
program
  .command('template [action]')
  .description('Debug and validate Handlebars templates')
  .option('-p, --path <path>', 'Path to the project', process.cwd())
  .option('-t, --template <file>', 'Template file to validate/preview')
  .option('-d, --data <file>', 'JSON data file for preview')
  .option('-o, --output <file>', 'Output file for preview result')
  .option('--helpers', 'List available template helpers', false)
  .action(
    run(async (action, options) => {
      await debugTemplate(options.path || process.cwd(), {
        template: options.template,
        data: options.data,
        output: options.output,
        validate: action === 'validate',
        listHelpers: options.helpers || action === 'helpers',
      });
    }),
  );

// Code analyzer
program
  .command('analyze')
  .description('Run static code analysis for DDD violations')
  .option('-p, --path <path>', 'Path to the project', process.cwd())
  .option('-r, --rules <rules>', 'Rules to check (comma-separated)', 'all')
  .option('-o, --output <file>', 'Output file for report')
  .option('-f, --format <format>', 'Output format (text, json, html)', 'text')
  .action(
    run(async (options) => {
      await analyzeCode(options.path || process.cwd(), {
        rules: options.rules === 'all' ? undefined : options.rules.split(','),
        output: options.output,
        format: options.format,
      });
    }),
  );

// Batch generation
program
  .command('batch <scriptPath>')
  .description('Generate multiple entities from a YAML/JSON script')
  .option('-p, --path <path>', 'Path to the project', process.cwd())
  .option('--dry-run', 'Preview without generating files', false)
  .action(
    run(async (scriptPath, options) => {
      await batchGenerate(scriptPath, {
        path: options.path || process.cwd(),
        dryRun: options.dryRun,
      });
    }),
  );

// Batch script sample
program
  .command('batch-init [outputPath]')
  .description('Create a sample batch generation script')
  .option('-p, --path <path>', 'Base path for the file', process.cwd())
  .action(
    run(async (outputPath = 'ddd-batch.yaml', options) => {
      await createBatchSchema(outputPath, { path: options.path });
    }),
  );

retire(
  'test-scaffold',
  'test-scaffold wrote tests for the 3.x layout and is retired. `ddd test-infra` adds factories, fixtures and a test module builder; aggregates and use cases are plain classes to test directly.',
);

// Multi-database setup
program
  .command('multi-db')
  .description('Set up multi-database support with connection manager')
  .option('-p, --path <path>', 'Path to the project', process.cwd())
  .action(
    run(async (options) => {
      await setupMultiDatabase(options.path || process.cwd(), {});
    }),
  );

retire(
  'api-docs',
  'api-docs read controllers with regular expressions and is retired. The service serves its API description at /docs, and `ddd openapi` writes it to openapi.json.',
);

// Environment manager
program
  .command('env <action>')
  .description('Manage environment configuration (actions: init, validate)')
  .option('-p, --path <path>', 'Path to the project', process.cwd())
  .action(
    run(async (action, options) => {
      const basePath = options.path || process.cwd();
      if (action === 'init') {
        await initEnvManager(basePath);
      } else if (action === 'validate') {
        await validateEnvCommand(basePath);
      } else {
        console.error(chalk.red(`Unknown action: ${action}`));
        console.log(chalk.yellow('Available actions: init, validate'));
      }
    }),
  );

// Performance analyzer
program
  .command('perf')
  .description('Analyze code for performance issues (N+1, memory leaks, etc.)')
  .option('-p, --path <path>', 'Path to the project', process.cwd())
  .option('-o, --output <file>', 'Output file for report')
  .action(
    run(async (options) => {
      await analyzePerformance(options.path || process.cwd(), {
        output: options.output,
      });
    }),
  );

// Monorepo initialization
program
  .command('monorepo <action> [name]')
  .description('Initialize or manage a monorepo workspace')
  .option('-p, --path <path>', 'Path for the project')
  .option('-m, --package-manager <pm>', 'Package manager (npm, yarn, pnpm)', 'npm')
  .option('-t, --type <type>', 'Workspace type for add action (app, lib)', 'lib')
  .action(
    run(async (action, name, options) => {
      if (action === 'init') {
        if (!name) {
          console.error(chalk.red('Project name is required'));
          process.exit(1);
        }
        await initMonorepo(name, {
          path: options.path,
          packageManager: options.packageManager,
        });
      } else if (action === 'add') {
        if (!name) {
          console.error(chalk.red('Workspace name is required'));
          process.exit(1);
        }
        await addWorkspace(options.path || process.cwd(), options.type, name);
      } else {
        console.error(chalk.red(`Unknown action: ${action}`));
        console.log(chalk.yellow('Available actions: init, add'));
      }
    }),
  );

retire(
  'ai',
  'ai sent a fixed prompt with none of your code and is retired. Point your coding agent at the CLAUDE.md and docs/conventions.md the CLI writes: it then generates with `ddd` and keeps to the rules.',
);

// Schema drift
program
  .command('migration-diff')
  .description(
    'Show the SQL that would bring the database in line with the ORM entities; --check fails when they differ',
  )
  .option('-p, --path <path>', 'Path to the project', process.cwd())
  .option('--check', 'Exit non-zero when a migration is missing (for CI)', false)
  .action(
    run(async (options) => {
      await diffMigration(options.path || process.cwd(), { check: options.check });
    }),
  );

// Filter DSL generator
program
  .command('filter-dsl')
  .description('Generate type-safe filter DSL with specification pattern')
  .option('-p, --path <path>', 'Path to the project', process.cwd())
  .action(
    run(async (options) => {
      await generateFilterDSL(options.path || process.cwd(), {});
    }),
  );

// Event sourcing framework
program
  .command('event-sourcing')
  .description('Set up event sourcing infrastructure with aggregates and projections')
  .option('-p, --path <path>', 'Path to the project', process.cwd())
  .option('--snapshot-threshold <threshold>', 'Events between snapshots', '100')
  .action(
    run(async (options) => {
      await setupEventSourcingFramework(options.path || process.cwd(), {
        snapshotThreshold: parseInt(options.snapshotThreshold, 10),
      });
    }),
  );

// Test infrastructure
program
  .command('test-infra')
  .description('Generate comprehensive test infrastructure with factories and fixtures')
  .option('-p, --path <path>', 'Path to the project', process.cwd())
  .action(
    run(async (options) => {
      await setupTestInfrastructure(options.path || process.cwd(), {});
    }),
  );

// Value object generator
program
  .command('value-object <name>')
  .description('Generate a value object in a module (-m) or in the shared kernel (--shared)')
  .option('-p, --path <path>', 'Path to the project', process.cwd())
  .option('-m, --module <module>', 'Owning module')
  .option('-f, --fields <fields>', 'Fields (default "value:string")')
  .option('--shared', 'Write it to src/shared/domain/value-objects', false)
  .option('--force', 'Overwrite files that already exist', false)
  .option('--dry-run', 'Preview files that would be generated without writing', false)
  .action(
    run(async (name, options) => {
      await generateValueObject(name, options);
    }),
  );

// Value objects infrastructure
program
  .command('value-objects-infra')
  .description('Set up value objects infrastructure with base classes')
  .option('-p, --path <path>', 'Path to the project', process.cwd())
  .action(
    run(async (options) => {
      await setupValueObjects(options.path || process.cwd());
    }),
  );

// Repository generator
program
  .command('repository <entityName>')
  .description(
    "Generate an aggregate's repository port, TypeORM adapter, ORM entity, mapper and migration",
  )
  .option('-p, --path <path>', 'Path to the project', process.cwd())
  .option('-m, --module <module>', 'Owning module')
  .option('-f, --fields <fields>', 'Fields of the aggregate')
  .option('--public-id', 'Add a UUIDv4 publicId shown outside', false)
  .option('--no-delete', 'Omit the delete method')
  .option('--force', 'Overwrite files that already exist', false)
  .option('--dry-run', 'Preview files that would be generated without writing', false)
  .action(
    run(async (entityName, options) => {
      await generateRepository(entityName, options);
    }),
  );

// Repository infrastructure
program
  .command('repository-infra')
  .description('Set up repository infrastructure with specification pattern')
  .option('-p, --path <path>', 'Path to the project', process.cwd())
  .action(
    run(async (options) => {
      await setupRepositoryInfrastructure(options.path || process.cwd());
    }),
  );

// Domain service generator
program
  .command('domain-service <name>')
  .description('Generate a domain service: a rule that belongs to no single aggregate')
  .option('-p, --path <path>', 'Path to the project', process.cwd())
  .option('-m, --module <module>', 'Owning module')
  .option('--force', 'Overwrite files that already exist', false)
  .option('--dry-run', 'Preview files that would be generated without writing', false)
  .action(
    run(async (name, options) => {
      await generateDomainService(name, options);
    }),
  );

// Domain service infrastructure
program
  .command('domain-service-infra')
  .description('Set up domain service infrastructure with saga pattern')
  .option('-p, --path <path>', 'Path to the project', process.cwd())
  .action(
    run(async (options) => {
      await setupDomainServiceInfrastructure(options.path || process.cwd());
    }),
  );

// Provider connector and adapter
program
  .command('provider <name>')
  .description(
    'Connect a module to an outside system: the connector in src/connectors/<name>/ once, and the module adapter and mapper',
  )
  .option('-p, --path <path>', 'Path to the project', process.cwd())
  .option('-m, --module <module>', 'Module whose port the adapter implements')
  .option('--port <port>', 'The domain port the adapter implements (create it with ddd g port)')
  .option(
    '--capability <capability>',
    'Adapter and mapper name (default: the port name without its role word)',
  )
  .option('--webhooks', 'Also write a signed webhook route for this module', false)
  .option(
    '--force',
    'Overwrite the module adapter and mapper (the connector is never rewritten)',
    false,
  )
  .option('--dry-run', 'Preview files that would be generated without writing', false)
  .action(
    run(async (name, options) => {
      await addProvider(name, options);
    }),
  );

// Orchestrator generator
program
  .command('orchestrator <name>')
  .description(
    'Generate a process orchestrator and its state vocabulary in application/orchestrators',
  )
  .option('-p, --path <path>', 'Path to the project', process.cwd())
  .option('-m, --module <module>', 'Owning module')
  .option('--force', 'Overwrite files that already exist', false)
  .option('--dry-run', 'Preview files that would be generated without writing', false)
  .action(
    run(async (name, options) => {
      await generateOrchestrator(name, options);
    }),
  );

// API versioning
program
  .command('api-versioning')
  .description('Set up API versioning with deprecation handling')
  .option('-p, --path <path>', 'Path to the project', process.cwd())
  .option('-s, --strategy <strategy>', 'Versioning strategy (uri, header, query)', 'uri')
  .option('-v, --version <version>', 'Current API version', '1')
  .action(
    run(async (options) => {
      await setupApiVersioning(options.path || process.cwd(), {
        strategy: options.strategy,
        currentVersion: options.version,
      });
    }),
  );

// Rate limiting
program
  .command('rate-limiting')
  .description('Set up rate limiting and throttling framework')
  .option('-p, --path <path>', 'Path to the project', process.cwd())
  .action(
    run(async (options) => {
      await setupRateLimiting(options.path || process.cwd(), {});
    }),
  );

// Audit logging
program
  .command('audit-logging')
  .description('Set up audit logging and compliance framework')
  .option('-p, --path <path>', 'Path to the project', process.cwd())
  .action(
    run(async (options) => {
      await setupAuditLogging(options.path || process.cwd(), {});
    }),
  );

// i18n setup
program
  .command('i18n')
  .description('Set up internationalization infrastructure')
  .option('-p, --path <path>', 'Path to the project', process.cwd())
  .option('-d, --default-locale <locale>', 'Default locale', 'en')
  .option('-l, --locales <locales>', 'Supported locales (comma-separated)', 'en,fr,es')
  .action(
    run(async (options) => {
      await setupI18n(options.path || process.cwd(), {
        defaultLocale: options.defaultLocale,
        supportedLocales: options.locales.split(','),
      });
    }),
  );

// Aggregate validator
program
  .command('aggregate-validator')
  .description('Set up aggregate validation framework with invariants')
  .option('-p, --path <path>', 'Path to the project', process.cwd())
  .action(
    run(async (options) => {
      await setupAggregateValidator(options.path || process.cwd());
    }),
  );

// API contracts
program
  .command('api-contracts')
  .description('Set up API contract testing framework')
  .option('-p, --path <path>', 'Path to the project', process.cwd())
  .action(
    run(async (options) => {
      await setupApiContracts(options.path || process.cwd(), {});
    }),
  );

// Resilience patterns
program
  .command('resilience')
  .description('Set up resilience patterns (circuit breaker, retry, timeout, fallback)')
  .option('-p, --path <path>', 'Path to the project', process.cwd())
  .action(
    run(async (options) => {
      await setupResiliencePatterns(options.path || process.cwd(), {});
    }),
  );

// Observability tracing
program
  .command('tracing')
  .description('Set up distributed tracing with OpenTelemetry')
  .option('-p, --path <path>', 'Path to the project', process.cwd())
  .option('--service-name <name>', 'Service name for traces')
  .action(
    run(async (options) => {
      await setupObservability(options.path || process.cwd(), {
        serviceName: options.serviceName,
      });
    }),
  );

// Feature flags
program
  .command('feature-flags')
  .description('Set up feature flag management with A/B testing')
  .option('-p, --path <path>', 'Path to the project', process.cwd())
  .action(
    run(async (options) => {
      await setupFeatureFlags(options.path || process.cwd(), {});
    }),
  );

// Caching strategies
program
  .command('caching')
  .description('Set up advanced caching strategies (cache-aside, write-through, etc.)')
  .option('-p, --path <path>', 'Path to the project', process.cwd())
  .action(
    run(async (options) => {
      await setupCachingStrategies(options.path || process.cwd(), {});
    }),
  );

// Security patterns
program
  .command('security')
  .description('Set up comprehensive security patterns (RBAC, ABAC, encryption, OWASP)')
  .option('-p, --path <path>', 'Path to the project', process.cwd())
  .option('--no-rbac', 'Leave out RBAC (role-based access control)')
  .option('--no-encryption', 'Leave out encryption service')
  .option('--no-owasp', 'Leave out the OWASP protections')
  .action(
    run(async (options) => {
      await setupSecurityPatterns(options.path || process.cwd(), {
        includeRbac: options.rbac,
        includeEncryption: options.encryption,
        includeOwasp: options.owasp,
      });
    }),
  );

// Database optimization
program
  .command('db-optimize')
  .description('Set up database optimization (DataLoader, query analyzer, connection pool)')
  .option('-p, --path <path>', 'Path to the project', process.cwd())
  .option('-m, --module <module>', 'Module name', 'shared')
  .option('-o, --orm <orm>', 'ORM type (typeorm, prisma, mikro-orm)', 'typeorm')
  .option('--no-dataloader', 'Leave out the DataLoader for N+1 prevention')
  .option('--no-analyzer', 'Leave out query analyzer')
  .action(
    run(async (options) => {
      await setupDbOptimization(options.path || process.cwd(), {
        module: options.module,
        orm: options.orm,
        includeDataLoader: options.dataloader,
        includeQueryAnalyzer: options.analyzer,
      });
    }),
  );

// Database seeding
program
  .command('seeding')
  .description('Set up database seeding infrastructure with fixtures')
  .option('-p, --path <path>', 'Path to the project', process.cwd())
  .option('-m, --module <module>', 'Module name', 'shared')
  .option('-o, --orm <orm>', 'ORM type (typeorm, prisma, mikro-orm)', 'typeorm')
  .option('-e, --entities <entities>', 'Entity names (comma-separated)')
  .action(
    run(async (options) => {
      await setupDatabaseSeeding(options.path || process.cwd(), {
        module: options.module,
        orm: options.orm,
        entities: options.entities ? options.entities.split(',') : undefined,
      });
    }),
  );

retire('health-probes', HEALTH_IS_PLATFORM);

// Prometheus metrics
program
  .command('metrics')
  .description('Set up Prometheus metrics with custom business metrics')
  .option('-p, --path <path>', 'Path to the project', process.cwd())
  .option('-m, --module <module>', 'Module name', 'shared')
  .option('--no-default-metrics', 'Leave out the default Node.js metrics')
  .action(
    run(async (options) => {
      await setupMetricsPrometheus(options.path || process.cwd(), {
        module: options.module,
        includeDefaultMetrics: options.defaultMetrics,
      });
    }),
  );

// GraphQL subscriptions
program
  .command('graphql-subscriptions')
  .description('Set up GraphQL subscriptions with real-time events')
  .option('-p, --path <path>', 'Path to the project', process.cwd())
  .requiredOption('-m, --module <module>', 'Module whose events subscribers follow')
  .option('-e, --events <events>', 'Event types (comma-separated)', 'created,updated,deleted')
  .option(
    '--permission <permission>',
    'Permission callers need (default <module>.events.subscribe)',
  )
  .option('--no-redis', 'Use in-memory pub/sub instead of Redis')
  .option('--force', 'Overwrite files that already exist', false)
  .option('--dry-run', 'Preview files that would be generated without writing', false)
  .action(
    run(async (options) => {
      await setupGraphQLSubscriptions(options.path || process.cwd(), {
        module: options.module,
        events: options.events.split(','),
        useRedis: options.redis,
        permission: options.permission,
        force: options.force,
        dryRun: options.dryRun,
      });
    }),
  );

// Performance profiling flag
program.option('--profile', 'Enable performance profiling');

// Enable profiling if requested
if (process.argv.includes('--profile')) {
  perf.enable();
}

// Actions are async: report only once the command has finished.
void program.parseAsync().then(() => {
  if (perf.isEnabled()) {
    perf.printReport();
  }
});
