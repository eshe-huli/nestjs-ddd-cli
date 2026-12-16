import chalk from 'chalk';
import { ensureFoundation } from '../generation/foundation';
import { ensureModule } from '../generation/module-skeleton';
import { loadProject } from '../generation/project';
import { emit } from '../generation/render';
import { addToRegistry } from '../generation/wiring';
import { toKebabCase } from '../utils/naming.utils';

export interface OrchestratorOptions {
  module?: string;
  path?: string;
  dryRun?: boolean;
  force?: boolean;
}

/**
 * A process that spans steps which fail independently:
 * application/orchestrators/<name>.orchestrator.ts and <name>.state.ts (EFFECT).
 */
export async function generateOrchestrator(
  name: string,
  options: OrchestratorOptions,
): Promise<void> {
  if (!options.module) {
    throw new Error('Name the owning module with -m <module>.');
  }
  const project = await loadProject(options);
  const layout = project.module(options.module);
  await ensureFoundation(project);
  await ensureModule(project, layout);
  const kebab = toKebabCase(name).replace(/-orchestrator$/, '');
  const a = {
    orchestrator: layout.artifact('orchestrator', kebab),
    state: layout.artifact('orchestratorState', kebab),
  };
  const data = { a, label: kebab.replace(/-/g, ' '), operation: `${layout.name}.${kebab}` };
  await emit(project, a.state.filePath, 'modules/application/orchestrators/state.ts.hbs', data);
  await emit(
    project,
    a.orchestrator.filePath,
    'modules/application/orchestrators/orchestrator.ts.hbs',
    data,
  );
  await addToRegistry(project, layout, 'orchestrators', [
    {
      imports: [
        `import { ${a.orchestrator.className} } from "./${a.orchestrator.fileName.replace(/\.ts$/, '')}";`,
      ],
      item: a.orchestrator.className,
    },
  ]);
  console.log(chalk.green(`Generated ${a.orchestrator.className}`));
}
