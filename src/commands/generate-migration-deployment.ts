import * as fs from 'fs-extra';
import * as path from 'node:path';
import chalk from 'chalk';
import { ensureDir, fileExists, writeGeneratedFile } from '../utils/file.utils';
import { resolveMigrationOutputPath } from './migration';
import { loadConfig } from '../utils/config.utils';
import { renderTemplateSync } from '../generation/render';

export interface MigrationDeploymentOptions {
  path?: string;
  appName?: string;
  image?: string;
  databaseSecret?: string;
  databaseUrlKey?: string;
  configMap?: string;
  databaseSslKey?: string;
  databaseSslCaSecret?: string;
  databaseSslCaKey?: string;
  databaseSslInsecureSkipVerify?: boolean;
  imagePullSecret?: string;
  dryRun?: boolean;
}

interface ResolvedMigrationDeploymentOptions {
  basePath: string;
  appName: string;
  image: string;
  databaseSecret: string;
  databaseUrlKey: string;
  configMap?: string;
  databaseSslKey: string;
  databaseSslCaSecret?: string;
  databaseSslCaKey: string;
  databaseSslInsecureSkipVerify: boolean;
  imagePullSecret?: string;
  migrationRuntimeDirectory: string;
  dryRun: boolean;
}

const DNS_LABEL = /^[a-z0-9](?:[-a-z0-9]*[a-z0-9])?$/;
const SECRET_KEY = /^[A-Za-z_][A-Za-z0-9_.-]*$/;
const IMMUTABLE_IMAGE = /^[A-Za-z0-9][A-Za-z0-9._/:-]*@sha256:[a-f0-9]{64}$/;

export async function generateMigrationDeployment(
  options: MigrationDeploymentOptions,
): Promise<void> {
  const resolved = await resolveOptions(options);
  const runnerPath = path.join(resolved.basePath, 'src', 'migration-runner.ts');
  const jobPath = path.join(resolved.basePath, 'k8s', 'migration-job.yaml');

  await assertSafeOutput(runnerPath, resolved.dryRun);
  await assertSafeOutput(jobPath, resolved.dryRun);
  if (!resolved.dryRun) {
    await ensureDir(path.dirname(runnerPath));
    await ensureDir(path.dirname(jobPath));
  }

  await writeGeneratedFile(
    runnerPath,
    renderMigrationRunner(resolved.migrationRuntimeDirectory),
    resolved.dryRun,
  );
  await writeGeneratedFile(jobPath, renderMigrationJob(resolved), resolved.dryRun);

  const verb = resolved.dryRun ? 'Would generate' : 'Generated';
  console.log(chalk.green(`  ✓ ${verb} src/migration-runner.ts`));
  console.log(chalk.green(`  ✓ ${verb} k8s/migration-job.yaml`));
}

async function resolveOptions(
  options: MigrationDeploymentOptions,
): Promise<ResolvedMigrationDeploymentOptions> {
  const basePath = path.resolve(options.path ?? process.cwd());
  const packageJsonPath = path.join(basePath, 'package.json');
  const packageJson = (await fs.readJson(packageJsonPath)) as { name?: unknown };
  const appName =
    options.appName ?? (typeof packageJson.name === 'string' ? packageJson.name : undefined);

  if (!appName || !isDnsLabel(appName)) {
    throw new Error('Migration deployment requires a DNS-label-safe --app-name');
  }

  if (!options.image || !IMMUTABLE_IMAGE.test(options.image)) {
    throw new Error('Migration deployment --image must be pinned by sha256 digest');
  }

  const databaseSecret = options.databaseSecret ?? `${appName}-secrets`;
  validateDnsLabel(databaseSecret, '--database-secret');

  const databaseUrlKey = options.databaseUrlKey ?? 'DATABASE_URL';
  validateSecretKey(databaseUrlKey, '--database-url-key');

  const databaseSslKey = options.databaseSslKey ?? 'DATABASE_SSL';
  validateSecretKey(databaseSslKey, '--database-ssl-key');

  if (options.configMap) {
    validateDnsLabel(options.configMap, '--config-map');
  }

  if (options.imagePullSecret) {
    validateDnsLabel(options.imagePullSecret, '--image-pull-secret');
  }

  const databaseSslCaSecret = options.databaseSslCaSecret;
  const databaseSslCaKey = options.databaseSslCaKey ?? 'DATABASE_SSL_CA';
  if (databaseSslCaSecret) {
    validateDnsLabel(databaseSslCaSecret, '--database-ssl-ca-secret');
    validateSecretKey(databaseSslCaKey, '--database-ssl-ca-key');
  } else if (options.databaseSslCaKey) {
    throw new Error('--database-ssl-ca-key requires --database-ssl-ca-secret');
  }

  const databaseSslInsecureSkipVerify = options.databaseSslInsecureSkipVerify ?? false;
  if (databaseSslCaSecret && databaseSslInsecureSkipVerify) {
    throw new Error(
      '--database-ssl-ca-secret cannot be combined with --database-ssl-insecure-skip-verify',
    );
  }
  if ((databaseSslCaSecret || databaseSslInsecureSkipVerify) && !options.configMap) {
    throw new Error(
      '--config-map is required when configuring a database CA or insecure TLS opt-in',
    );
  }

  const config = await loadConfig(basePath);
  const configuredMigrationPath: unknown = config.paths?.migrations;
  if (
    typeof configuredMigrationPath !== 'string' ||
    configuredMigrationPath.trim().length === 0 ||
    /[\0*?{}[\]]/.test(configuredMigrationPath)
  ) {
    throw new Error('.dddrc.json paths.migrations must be a non-empty directory path');
  }

  const migrationSourceDirectory = resolveMigrationOutputPath(
    basePath,
    configuredMigrationPath,
    'src/migrations',
  );
  const migrationRuntimeDirectory = resolveCompiledMigrationRuntimeDirectory(
    basePath,
    migrationSourceDirectory,
  );

  return {
    basePath,
    appName,
    image: options.image,
    databaseSecret,
    databaseUrlKey,
    configMap: options.configMap,
    databaseSslKey,
    databaseSslCaSecret,
    databaseSslCaKey,
    databaseSslInsecureSkipVerify,
    imagePullSecret: options.imagePullSecret,
    migrationRuntimeDirectory,
    dryRun: options.dryRun ?? false,
  };
}

function resolveCompiledMigrationRuntimeDirectory(
  basePath: string,
  migrationSourceDirectory: string,
): string {
  const sourceRoot = findOwningSourceRoot(migrationSourceDirectory);
  if (!sourceRoot) {
    throw new Error('.dddrc.json paths.migrations must be inside a source directory named "src"');
  }

  const compiledMigrationDirectory = path.join(
    path.dirname(sourceRoot),
    'dist',
    path.relative(sourceRoot, migrationSourceDirectory),
  );
  const compiledRunnerDirectory = path.join(basePath, 'dist');
  const relativeRuntimeDirectory = path.relative(
    compiledRunnerDirectory,
    compiledMigrationDirectory,
  );

  return (relativeRuntimeDirectory || '.').split(path.sep).join('/');
}

function findOwningSourceRoot(migrationSourceDirectory: string): string | undefined {
  let current = path.resolve(migrationSourceDirectory);

  while (true) {
    if (path.basename(current) === 'src') {
      return current;
    }

    const parent = path.dirname(current);
    if (parent === current) {
      return undefined;
    }
    current = parent;
  }
}

function isDnsLabel(value: string): boolean {
  return value.length <= 63 && DNS_LABEL.test(value);
}

function validateDnsLabel(value: string, optionName: string): void {
  if (!isDnsLabel(value)) {
    throw new Error(`${optionName} must be a valid Kubernetes DNS label`);
  }
}

function validateSecretKey(value: string, optionName: string): void {
  if (value.length > 253 || !SECRET_KEY.test(value)) {
    throw new Error(`${optionName} must be a valid Kubernetes Secret or ConfigMap key`);
  }
}

async function assertSafeOutput(filePath: string, dryRun: boolean): Promise<void> {
  if (!dryRun && (await fileExists(filePath))) {
    throw new Error(`Refusing to overwrite existing migration deployment file: ${filePath}`);
  }
}

function renderMigrationRunner(migrationRuntimeDirectory: string): string {
  const serializedRuntimeDirectory = JSON.stringify(migrationRuntimeDirectory);

  return renderTemplateSync('deployment/migrations/migration-runner.hbs', {
    serializedRuntimeDirectory,
    value: '${name}',
    value2: '${message}',
  });
}

function renderMigrationJob(options: ResolvedMigrationDeploymentOptions): string {
  const pullSecret = options.imagePullSecret
    ? `      imagePullSecrets:\n        - name: ${options.imagePullSecret}\n`
    : '';
  const sslSource = options.configMap
    ? `            - name: DATABASE_SSL\n              valueFrom:\n                configMapKeyRef:\n                  name: ${options.configMap}\n                  key: ${options.databaseSslKey}\n`
    : `            - name: DATABASE_SSL\n              value: 'false'\n`;
  const caSource = options.databaseSslCaSecret
    ? `            - name: DATABASE_SSL_CA\n              valueFrom:\n                secretKeyRef:\n                  name: ${options.databaseSslCaSecret}\n                  key: ${options.databaseSslCaKey}\n`
    : '';

  return renderTemplateSync('deployment/migrations/migration-job.hbs', {
    appName: options.appName,
    pullSecret,
    image: options.image,
    databaseSecret: options.databaseSecret,
    databaseUrlKey: options.databaseUrlKey,
    sslSource,
    databaseSslInsecureSkipVerifyText: options.databaseSslInsecureSkipVerify ? 'true' : 'false',
    caSource,
  });
}
