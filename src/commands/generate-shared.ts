import chalk from 'chalk';
import { generateFoundation } from '../generation/foundation';
import { foundationDependencies } from '../generation/stack';
import { loadProject } from '../generation/project';
import { installDependencies } from '../utils/dependency.utils';

export interface GenerateSharedOptions {
  path?: string;
  dryRun?: boolean;
  force?: boolean;
  installDeps?: boolean;
}

/**
 * The shared kernel (src/shared: plain TypeScript primitives and service-wide
 * ports) and the platform (src/platform: configuration, database and unit of
 * work, clock and IDs, crypto, HTTP error boundary, authorization, event bus).
 */
export async function generateShared(options: GenerateSharedOptions = {}): Promise<void> {
  const project = await loadProject(options);
  console.log(chalk.blue('Writing the shared kernel and platform...'));
  await generateFoundation(project);
  if (options.installDeps && !project.dryRun) {
    await installDependencies(project.roots.base, await foundationDependencies(project.roots.base));
  }
  console.log(chalk.green('Kernel in src/shared, platform in src/platform.'));
  console.log(
    chalk.gray(
      '  Every route is closed until authentication sets the caller (ddd recipe oidc-resource-server) and a permission checker is bound (ddd recipe platform-parc-authorization).',
    ),
  );
}
