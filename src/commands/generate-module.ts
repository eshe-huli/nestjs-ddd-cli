import chalk from 'chalk';
import { ensureFoundation } from '../generation/foundation';
import { ensureModule } from '../generation/module-skeleton';
import { loadProject } from '../generation/project';

export interface ModuleOptions {
  path?: string;
  dryRun?: boolean;
  force?: boolean;
}

/** A new module: its door (index.ts), contracts/ and its module file, imported by AppModule. */
export async function generateModule(
  moduleName: string,
  options: ModuleOptions = {},
): Promise<void> {
  const project = await loadProject(options);
  const layout = project.module(moduleName);
  await ensureFoundation(project);
  await ensureModule(project, layout);
  console.log(chalk.green(`Module ${layout.name} is in ${layout.root}`));
}
