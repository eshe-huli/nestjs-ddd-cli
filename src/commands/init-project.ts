import { execFile } from 'child_process';
import * as fs from 'fs-extra';
import * as path from 'path';
import { promisify } from 'util';
import chalk from 'chalk';
import { createDefaultConfig, loadConfig } from '../utils/config.utils';
import { toKebabCase } from '../utils/naming.utils';
import type { PackageManager } from '../utils/dependency.utils';
import { pathAliases } from '../layout/layout';
import { generateFoundation } from '../generation/foundation';
import { projectSkeleton } from '../generation/project-skeleton';
import { loadProject } from '../generation/project';

const execFileAsync = promisify(execFile);

export interface InitProjectOptions {
  path?: string;
  skipInstall?: boolean;
  /** Accepted for older scripts; init no longer checks for updates. */
  skipUpdate?: boolean;
  withDdd?: boolean;
  packageManager?: PackageManager;
  /** Nest 12 is the default; Nest 11 is the previous supported major. */
  nestMajor?: string;
  /** Accepted for older scripts; init no longer runs Nest schematics. */
  collection?: string;
}

export function resolveProjectDirectory(projectName: string, parentPath = process.cwd()): string {
  return path.resolve(parentPath, toKebabCase(projectName));
}

/**
 * Writes a new project from the CLI's own templates: no global Nest CLI, no
 * network until the install, and the same files on every machine.
 */
export async function initProject(projectName: string, options: InitProjectOptions): Promise<void> {
  const packageManager = options.packageManager ?? 'npm';
  if (packageManager !== 'npm' && packageManager !== 'bun') {
    throw new Error('Initialization package manager must be npm or bun');
  }
  const selectedMajor = options.nestMajor ?? '12';
  if (selectedMajor !== '11' && selectedMajor !== '12') {
    throw new Error('Initialization Nest major must be 11 or 12');
  }
  const nestMajor = Number(selectedMajor) as 11 | 12;
  const ddd = options.withDdd !== false;
  const name = toKebabCase(projectName);
  const projectDir = resolveProjectDirectory(projectName, options.path);
  if ((await fs.pathExists(projectDir)) && (await fs.readdir(projectDir)).length > 0) {
    throw new Error(`${projectDir} already exists and is not empty`);
  }
  if (options.collection) {
    console.log(
      chalk.yellow('  --collection is ignored: init writes the project from its own templates.'),
    );
  }

  console.log(chalk.blue(`Creating ${name} in ${projectDir}...`));
  await fs.ensureDir(projectDir);
  if (ddd) {
    await createDefaultConfig(projectDir);
  }
  const aliases = pathAliases(await loadConfig(projectDir));
  for (const { file, content } of await projectSkeleton({
    name,
    packageManager,
    ddd,
    aliases,
    nestMajor,
  })) {
    await fs.outputFile(path.join(projectDir, file), content);
  }

  if (ddd) {
    console.log(chalk.cyan('  Writing the shared kernel and platform...'));
    for (const folder of ['src/modules', 'src/connectors', 'src/migrations']) {
      await fs.ensureDir(path.join(projectDir, folder));
    }
    await generateFoundation(await loadProject({ path: projectDir }));
  }

  if (!options.skipInstall) {
    console.log(chalk.blue(`Installing dependencies with ${packageManager}...`));
    await execFileAsync(packageManager, ['install'], { cwd: projectDir });
  }

  const run = packageManager === 'bun' ? 'bun run' : 'npm run';
  console.log(chalk.green(`\n✅ ${name} is ready.`));
  console.log(chalk.blue('\nNext steps:'));
  console.log(chalk.blue(`  cd ${path.relative(process.cwd(), projectDir) || '.'}`));
  if (options.skipInstall) {
    console.log(chalk.blue(`  ${packageManager} install`));
  }
  if (ddd) {
    console.log(chalk.blue('  Point DATABASE_URL in .env at your PostgreSQL database'));
    console.log(chalk.blue(`  ${run} migration:run`));
  }
  console.log(chalk.blue(`  ${run} start:dev`));
  if (ddd) {
    console.log(chalk.blue('\nThen add a module:'));
    console.log(
      chalk.blue(
        '  ddd scaffold Invoice -m billing --fields "amount:money reference:string:unique"',
      ),
    );
  }
}
