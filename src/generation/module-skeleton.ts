import * as path from 'node:path';
import { projectImport } from './import-path';
import * as fs from 'fs-extra';
import chalk from 'chalk';
import { ModuleLayout } from '../layout/layout';
import { emit, preflightTemplates } from './render';
import { Project } from './project';
import { importIntoAppModule } from './wiring';

/**
 * A module starts as its door (index.ts), its contracts and its module file;
 * role folders appear with the first item of their role.
 */
export async function ensureModule(project: Project, layout: ModuleLayout): Promise<void> {
  if (await fs.pathExists(layout.moduleFile)) {
    return;
  }
  console.log(chalk.blue(`Creating module ${layout.name}...`));
  const data = {
    module: {
      name: layout.name,
      pascal: layout.pascal,
      camel: layout.camel,
      label: layout.name.replace(/-/g, ' '),
    },
  };
  await preflightTemplates(project, [
    { template: 'modules/module.ts.hbs', data, filePath: layout.moduleFile },
    { template: 'modules/index.ts.hbs', data, filePath: layout.indexFile },
    { template: 'modules/contracts/index.ts.hbs', data, filePath: layout.contractsIndexFile },
  ]);
  await emit(project, layout.moduleFile, 'modules/module.ts.hbs', data);
  await emit(project, layout.indexFile, 'modules/index.ts.hbs', data);
  await emit(project, layout.contractsIndexFile, 'modules/contracts/index.ts.hbs', data);
  await importIntoAppModule(
    project,
    layout.moduleClass,
    projectImport(project, path.join(project.roots.src, 'app.module.ts'), layout.importRoot),
  );
}
