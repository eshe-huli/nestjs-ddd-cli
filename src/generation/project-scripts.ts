import * as path from 'path';
import * as fs from 'fs-extra';
import chalk from 'chalk';
import { spawnSync } from 'child_process';
import { detectPackageManager, type PackageManager } from '../utils/dependency.utils';
import { dddScripts } from './project-skeleton';

/**
 * Adds the DDD scripts a project from an earlier release lacks, leaving scripts it already
 * has as they are; returns the package manager that runs them.
 */
export async function ensureDddScripts(basePath: string, names: string[]): Promise<PackageManager> {
  const packageManager = await detectPackageManager(basePath);
  const manifestPath = path.join(basePath, 'package.json');
  const manifest = (await fs.readJson(manifestPath)) as { scripts?: Record<string, string> };
  const available = dddScripts(packageManager);
  const scripts = manifest.scripts ?? {};
  const added = names.filter(
    (name) => scripts[name] === undefined && available[name] !== undefined,
  );
  if (added.length > 0) {
    manifest.scripts = {
      ...scripts,
      ...Object.fromEntries(added.map((name) => [name, available[name] as string])),
    };
    await fs.writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    console.log(chalk.green(`  added scripts ${added.join(', ')} to package.json`));
  }
  return packageManager;
}

export interface ScriptResult {
  status: number;
  /** What the script printed, stdout then stderr. */
  output: string;
}

/** Runs a package.json script in the project, shows what it printed and returns it. */
export function runScript(
  basePath: string,
  packageManager: PackageManager,
  script: string,
  args: string[] = [],
): ScriptResult {
  // npm needs `--` before the script's own arguments; Bun passes them through as they are.
  const argv =
    packageManager === 'bun'
      ? ['run', script, ...args]
      : ['run', script, ...(args.length ? ['--', ...args] : [])];
  const result = spawnSync(packageManager, argv, {
    cwd: basePath,
    encoding: 'utf8',
    stdio: ['inherit', 'pipe', 'pipe'],
  });
  if (result.error) throw result.error;
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  return { status: result.status ?? 1, output: `${result.stdout}${result.stderr}` };
}
