import * as fs from 'fs';
import * as path from 'path';
import { migrationsDir } from '../layout/layout';
import chalk from 'chalk';
import { ensureDir, writeGeneratedFile } from '../utils/file.utils';
import { renderTemplateSync } from '../generation/render';
import { ensureDddScripts, runScript } from '../generation/project-scripts';
import { toKebabCase, toPascalCase } from '../utils/naming.utils';

export function resolveMigrationOutputPath(
  basePath: string,
  customPath: string | undefined,
  defaultPath: string,
): string {
  const projectPath = path.resolve(basePath);
  const workspacePath = findWorkspaceRoot(projectPath);
  const outputPath = customPath
    ? path.resolve(projectPath, customPath)
    : path.resolve(projectPath, defaultPath);
  const relative = path.relative(workspacePath, outputPath);

  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error('Migration path escapes the project workspace');
  }

  return outputPath;
}

function findWorkspaceRoot(startPath: string): string {
  let current = startPath;

  while (true) {
    if (
      fs.existsSync(path.join(current, '.git')) ||
      fs.existsSync(path.join(current, 'pnpm-workspace.yaml'))
    ) {
      return current;
    }

    const parent = path.dirname(current);
    if (parent === current) {
      return startPath;
    }
    current = parent;
  }
}

export interface MigrationOptions {
  name: string;
  /** Directory for the file, relative to the project; defaults to the layout's migrations folder. */
  path?: string;
  dryRun?: boolean;
}

/** An empty migration to write by hand, named like the ones the generators write. */
export async function createMigration(basePath: string, options: MigrationOptions): Promise<void> {
  const timestamp = Date.now();
  const name = toKebabCase(options.name);
  const migrationsPath = resolveMigrationOutputPath(
    basePath,
    options.path,
    path.relative(path.resolve(basePath), migrationsDir(basePath)),
  );
  if (!options.dryRun) await ensureDir(migrationsPath);
  const className = `${toPascalCase(name)}${timestamp}`;
  const fileName = `${timestamp}-${name}.ts`;
  const content = renderTemplateSync('migrations/migration.ts.hbs', {
    className,
    description: `${name.replace(/-/g, ' ').replace(/^./, (first) => first.toUpperCase())}.`,
  });
  await writeGeneratedFile(path.join(migrationsPath, fileName), content, options.dryRun);
  console.log(
    chalk.green(`✓ ${options.dryRun ? 'Would create' : 'Created'} migration ${fileName}`),
  );
  console.log(chalk.gray(`  in ${migrationsPath}`));
}

function migrationsFolder(basePath: string): string {
  return path.relative(path.resolve(basePath), migrationsDir(basePath)) || 'src/migrations';
}

// TypeORM exits 1 when there is nothing to generate; that is an answer, not a failure.
const NO_CHANGES = 'No changes in database schema were found';

/**
 * Writes a migration with TypeORM's own generator: it compares the ORM entities with the
 * database the data source points at, so that database must be up and migrated.
 */
export async function generateMigration(basePath: string, name: string): Promise<void> {
  const packageManager = await ensureDddScripts(basePath, ['migration:generate']);
  const target = `${migrationsFolder(basePath)}/${toKebabCase(name)}`;
  const { status, output } = runScript(basePath, packageManager, 'migration:generate', [target]);
  if (output.includes(NO_CHANGES)) {
    console.log(chalk.green('Nothing to generate: the database already matches the ORM entities.'));
    return;
  }
  if (status !== 0)
    throw new Error('migration:generate failed: it needs the database running and migrated.');
}

export interface MigrationDiffOptions {
  /** Exit non-zero when the entities and the database differ, without printing the SQL (CI). */
  check?: boolean;
}

/** Shows the SQL that would bring the database in line with the ORM entities. */
export async function diffMigration(
  basePath: string,
  options: MigrationDiffOptions = {},
): Promise<void> {
  const script = options.check ? 'migration:check' : 'migration:generate';
  const packageManager = await ensureDddScripts(basePath, [script]);
  const args = options.check ? [] : [`${migrationsFolder(basePath)}/pending`, '--dryrun'];
  const { status, output } = runScript(basePath, packageManager, script, args);
  if (output.includes(NO_CHANGES) || (options.check && status === 0)) {
    console.log(chalk.green('The database matches the ORM entities.'));
    return;
  }
  if (status !== 0) {
    throw new Error(
      options.check
        ? 'The ORM entities and the database differ: generate a migration for the change.'
        : 'migration:generate failed: it needs the database running and migrated.',
    );
  }
}
