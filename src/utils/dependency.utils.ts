import { execFile } from 'child_process';
import { promisify } from 'util';
import * as fs from 'fs-extra';
import * as path from 'path';
import chalk from 'chalk';

const execFileAsync = promisify(execFile);

export type PackageManager = 'npm' | 'bun';

/** A nested Nest app may share its enclosing package and hoisted dependencies. */
export async function projectPackages(base: string) {
  const directories: string[] = [];
  let manifestRoot: string | undefined;
  let current = path.resolve(base);
  while (true) {
    directories.push(current);
    if (!manifestRoot && (await fs.pathExists(path.join(current, 'package.json')))) {
      manifestRoot = current;
    }
    const parent = path.dirname(current);
    if (parent === current || (await fs.pathExists(path.join(current, '.git')))) break;
    current = parent;
  }
  return { manifestRoot: manifestRoot ?? path.resolve(base), directories };
}

/**
 * The project's package manager: its lockfile decides; before the first
 * install, a manifest that runs or types against Bun means Bun.
 */
export async function detectPackageManager(projectPath: string): Promise<PackageManager> {
  const has = (file: string) => fs.pathExists(path.join(projectPath, file));
  if ((await has('bun.lock')) || (await has('bun.lockb'))) {
    return 'bun';
  }
  if (await has('package-lock.json')) {
    return 'npm';
  }
  try {
    const manifest = await fs.readJson(path.join(projectPath, 'package.json'));
    const tooling = { ...manifest.devDependencies, ...manifest.dependencies };
    const scripts: string[] = Object.values(manifest.scripts ?? {});
    if (
      'bun-types' in tooling ||
      '@types/bun' in tooling ||
      scripts.some((script) => /^bun\b/.test(script))
    ) {
      return 'bun';
    }
  } catch {
    // No readable package.json: npm.
  }
  return 'npm';
}

export function isNewerVersion(candidateVersion: string, currentVersion: string): boolean {
  return compareVersions(candidateVersion, currentVersion) > 0;
}

export function compareVersions(leftVersion: string, rightVersion: string): number {
  const left = parseVersion(leftVersion);
  const right = parseVersion(rightVersion);

  for (const index of [0, 1, 2] as const) {
    const difference = left.parts[index] - right.parts[index];
    if (difference !== 0) {
      return difference > 0 ? 1 : -1;
    }
  }

  if (left.preRelease === right.preRelease) {
    return 0;
  }
  if (!left.preRelease) {
    return 1;
  }
  if (!right.preRelease) {
    return -1;
  }

  return left.preRelease.localeCompare(right.preRelease);
}

function parseVersion(version: string): { parts: [number, number, number]; preRelease?: string } {
  const normalized = version.trim().replace(/^v/i, '');
  const [core = '', preRelease] = normalized.split('-', 2);
  const rawParts = core
    .split('.')
    .slice(0, 3)
    .map((part) => Number.parseInt(part, 10));

  return {
    parts: [versionPart(rawParts, 0), versionPart(rawParts, 1), versionPart(rawParts, 2)],
    preRelease,
  };
}

function versionPart(parts: number[], index: number): number {
  const value = parts[index];
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/**
 * Update a package globally
 */
export async function updatePackageGlobally(packageName: string): Promise<void> {
  try {
    console.log(chalk.blue(`Updating ${packageName} globally...`));
    await execFileAsync('npm', ['install', '--global', `${packageName}@latest`]);
    console.log(chalk.green(`✅ ${packageName} updated successfully!`));
  } catch (error) {
    throw new Error(`Failed to update ${packageName}: ${(error as Error).message}`);
  }
}

/**
 * Install dependencies in a project
 */
export async function installDependencies(
  projectPath: string,
  dependencies: readonly string[],
  dev = false,
  packageManager?: PackageManager,
): Promise<void> {
  if (dependencies.length === 0) {
    return;
  }
  const manager = packageManager ?? (await detectPackageManager(projectPath));
  console.log(
    chalk.blue(`Installing ${dev ? 'dev ' : ''}dependencies: ${dependencies.join(', ')}...`),
  );
  try {
    // Package names go to the package manager as arguments, never through a shell.
    if (manager === 'bun') {
      await execFileAsync('bun', ['add', ...(dev ? ['--dev'] : []), ...dependencies], {
        cwd: projectPath,
      });
    } else {
      await execFileAsync('npm', ['install', dev ? '--save-dev' : '--save', ...dependencies], {
        cwd: projectPath,
      });
    }
  } catch (error) {
    throw new Error(`Failed to install dependencies: ${(error as Error).message}`);
  }
  console.log(chalk.green('✅ Dependencies installed successfully!'));
}

/**
 * Check for outdated dependencies in a project
 */
export async function checkOutdatedDependencies(
  projectPath: string,
): Promise<Record<string, { current: string; latest: string; type: string }>> {
  try {
    const { stdout } = await execFileAsync('npm', ['outdated', '--json'], { cwd: projectPath });
    return JSON.parse(stdout || '{}');
  } catch (error) {
    // npm outdated returns exit code 1 if there are outdated packages
    if ((error as any).stdout) {
      try {
        return JSON.parse((error as any).stdout);
      } catch {
        return {};
      }
    }
    return {};
  }
}

/**
 * Update dependencies in a project
 */
export async function updateDependencies(
  projectPath: string,
  dependencies: string[],
): Promise<void> {
  try {
    console.log(chalk.blue(`Updating dependencies: ${dependencies.join(', ')}...`));
    await execFileAsync('npm', ['update', ...dependencies], { cwd: projectPath });
    console.log(chalk.green('✅ Dependencies updated successfully!'));
  } catch (error) {
    throw new Error(`Failed to update dependencies: ${(error as Error).message}`);
  }
}

/**
 * Get the current package version from package.json
 */
export function getCurrentPackageVersion(): string {
  try {
    const packageJsonPath = path.resolve(__dirname, '../../package.json');
    const packageJson = fs.readJsonSync(packageJsonPath);
    return packageJson.version;
  } catch (error) {
    throw new Error(`Failed to get current package version: ${(error as Error).message}`);
  }
}

/**
 * Check if the CLI needs to be updated
 */
export async function checkForCliUpdate(): Promise<{
  needsUpdate: boolean;
  latestVersion: string;
  currentVersion: string;
}> {
  const currentVersion = getCurrentPackageVersion();
  try {
    const { fetchLatestVersion } = await import('./update-notifier');
    const latestVersion = await fetchLatestVersion(5000);
    const needsUpdate = isNewerVersion(latestVersion, currentVersion);
    return { needsUpdate, latestVersion, currentVersion };
  } catch (error) {
    console.warn(
      chalk.yellow(`Warning: Could not check for CLI updates: ${(error as Error).message}`),
    );
    return { needsUpdate: false, latestVersion: currentVersion, currentVersion };
  }
}
