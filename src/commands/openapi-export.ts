import * as path from 'path';
import * as fs from 'fs-extra';
import chalk from 'chalk';
import { loadProject } from '../generation/project';
import { emitOnce } from '../generation/render';
import { ensureDddScripts, runScript } from '../generation/project-scripts';

export interface OpenApiExportOptions {
  output?: string;
}

/**
 * Writes the OpenAPI description the service itself builds from its decorators: the project's
 * `openapi` script boots the app module in preview mode, which needs no database or secrets.
 */
export async function exportOpenApi(
  basePath: string,
  options: OpenApiExportOptions = {},
): Promise<void> {
  const project = await loadProject({ path: basePath });
  const base = project.roots.base;
  await emitOnce(
    project,
    path.join(project.roots.platform, 'http/openapi.document.ts'),
    'foundation/platform/http/openapi.document.ts.hbs',
    {},
  );
  const manifest = (await fs.readJson(path.join(base, 'package.json'))) as { name?: string };
  const packageManager = await ensureDddScripts(base, ['openapi']);
  await emitOnce(project, path.join(base, 'src/openapi.ts'), 'project/openapi.ts.hbs', {
    projectName: manifest.name ?? path.basename(base),
    run: packageManager === 'bun' ? 'bun run' : 'npm run',
  });
  if (project.dryRun) return;
  const { status } = runScript(base, packageManager, 'openapi', [options.output ?? 'openapi.json']);
  if (status !== 0) {
    throw new Error(`The openapi script failed (exit ${status}); the output above shows why.`);
  }
  console.log(chalk.gray('  The same description is served at /docs outside production.'));
}
