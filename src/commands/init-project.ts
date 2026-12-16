import * as path from 'path';
import inquirer from 'inquirer';
import chalk from 'chalk';
import {
  createNestJSProject,
  installDependencies,
  checkForCliUpdate,
  updatePackageGlobally,
} from '../utils/dependency.utils';
import { writeFile, generateFromTemplate, ensureDir } from '../utils/file.utils';
import { createDefaultConfig, loadConfig } from '../utils/config.utils';
import { toKebabCase } from '../utils/naming.utils';
import { pathAliases } from '../layout/layout';
import { FOUNDATION_DEPENDENCIES, generateFoundation } from '../generation/foundation';
import { loadProject } from '../generation/project';
import { renderTemplate } from '../generation/render';

export interface InitProjectOptions {
  path?: string;
  skipInstall?: boolean;
  skipUpdate?: boolean;
  withDdd?: boolean;
  packageManager?: 'npm' | 'bun';
  collection?: string;
}

export function resolveProjectDirectory(projectName: string, parentPath = process.cwd()): string {
  return path.resolve(parentPath, toKebabCase(projectName));
}

export async function initProject(projectName: string, options: InitProjectOptions) {
  try {
    if (!['npm', 'bun'].includes(options.packageManager ?? 'npm')) {
      throw new Error('Initialization package manager must be npm or bun');
    }
    // First, check for CLI updates if not skipped
    if (!options.skipUpdate) {
      const { needsUpdate, latestVersion, currentVersion } = await checkForCliUpdate();
      if (needsUpdate) {
        console.log(
          chalk.yellow(
            `You are using nestjs-ddd-cli version ${currentVersion}, but version ${latestVersion} is available.`,
          ),
        );

        const { shouldUpdate } = await inquirer.prompt<{ shouldUpdate: boolean }>([
          {
            type: 'confirm',
            name: 'shouldUpdate',
            message: 'Would you like to update the CLI before continuing?',
            default: true,
          },
        ]);

        if (shouldUpdate) {
          await updatePackageGlobally('nestjs-ddd-cli');
          console.log(chalk.green('CLI updated successfully! Please run your command again.'));
          process.exit(0);
        }
      }
    }

    // Determine the project directory
    const projectDir = resolveProjectDirectory(projectName, options.path);

    // Create a new NestJS project
    await createNestJSProject(projectName, {
      directory: projectDir,
      skipInstall: options.skipInstall,
      packageManager: options.packageManager,
      collection: options.collection,
    });

    // If withDdd option is enabled, install DDD-related dependencies
    if (options.withDdd) {
      if (!options.skipInstall) {
        await installDependencies(
          projectDir,
          FOUNDATION_DEPENDENCIES,
          false,
          options.packageManager,
        );
      }

      // Create DDD folder structure
      console.log(chalk.blue('Setting up DDD folder structure...'));

      // Create directories
      await ensureDir(path.join(projectDir, 'src/modules'));
      await ensureDir(path.join(projectDir, 'src/connectors'));
      await ensureDir(path.join(projectDir, 'src/migrations'));

      // Create .dddrc.json config file
      console.log(chalk.cyan('  Creating configuration file...'));
      await createDefaultConfig(projectDir);

      // Create AI context files
      console.log(chalk.cyan('  Creating AI context files...'));
      await createAiContextFiles(projectDir, projectName);

      // Create tsconfig paths for module aliases
      await updateTsConfig(projectDir);

      // Kernel, platform and a main.ts that reads validated configuration
      console.log(chalk.cyan('  Writing the shared kernel and platform...'));
      const project = await loadProject({ path: projectDir });
      await generateFoundation(project);
      await writeFile(
        path.join(projectDir, 'src/main.ts'),
        await renderTemplate(project, 'project/main.ts.hbs', {
          projectName: toKebabCase(projectName),
        }),
      );

      console.log(chalk.green('✅ DDD folder structure set up successfully!'));
    }

    console.log(chalk.green(`\n✅ Project ${projectName} initialized successfully!`));
    console.log(chalk.blue(`\nNext steps:`));
    console.log(chalk.blue(`  1. cd ${projectDir}`));
    console.log(
      chalk.blue(`  2. ${options.packageManager === 'bun' ? 'bun' : 'npm'} run start:dev`),
    );

    if (options.withDdd) {
      console.log(chalk.blue(`\nTo generate DDD components, use:`));
      console.log(
        chalk.blue(`  ddd scaffold user -m users --fields "name:string email:string:unique"`),
      );
      console.log(chalk.blue(`  ddd generate module <module-name>`));
      console.log(chalk.blue(`  ddd generate entity <entity-name> -m <module-name>`));
      console.log(chalk.blue(`  ddd generate usecase <usecase-name> -m <module-name>`));
      console.log(chalk.blue(`  ddd provider <provider> -m <module-name> --port <port>`));
    }
  } catch (error) {
    console.error(chalk.red('Error:'), (error as Error).message);
    process.exit(1);
  }
}

async function createAiContextFiles(projectDir: string, projectName: string) {
  const templateData = { projectName };

  // Create CLAUDE.md (AI context file for Claude Code and similar tools)
  const claudeTemplatePath = path.join(__dirname, '../templates/ai-context/CLAUDE.md.hbs');
  const claudeOutputPath = path.join(projectDir, 'CLAUDE.md');
  await generateFromTemplate(claudeTemplatePath, claudeOutputPath, templateData as any);

  // Create conventions.md
  const conventionsTemplatePath = path.join(
    __dirname,
    '../templates/ai-context/conventions.md.hbs',
  );
  const conventionsOutputPath = path.join(projectDir, 'docs/conventions.md');
  await ensureDir(path.join(projectDir, 'docs'));
  await generateFromTemplate(conventionsTemplatePath, conventionsOutputPath, templateData as any);
}

async function updateTsConfig(projectDir: string) {
  const tsconfigPath = path.join(projectDir, 'tsconfig.json');

  try {
    const tsconfig = require(tsconfigPath);

    // Add path aliases
    tsconfig.compilerOptions = tsconfig.compilerOptions || {};
    tsconfig.compilerOptions.paths = {
      ...pathAliases(await loadConfig(projectDir)),
      ...(tsconfig.compilerOptions.paths || {}),
    };

    await writeFile(tsconfigPath, JSON.stringify(tsconfig, null, 2));
  } catch (error) {
    // If we can't update tsconfig, that's okay - continue with the setup
    console.log(
      chalk.yellow(
        '  Note: Could not update tsconfig.json paths. You may need to add them manually.',
      ),
    );
  }
}
