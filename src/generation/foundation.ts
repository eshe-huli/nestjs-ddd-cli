import * as fs from 'fs-extra';
import * as path from 'path';
import { randomUUID } from 'crypto';
import chalk from 'chalk';
import { BUILT_IN_TEMPLATES, emit, emitOnce } from './render';
import { Project } from './project';
import { importIntoAppModule } from './wiring';

/** Packages the kernel and platform import. */
/** Kernel and platform files, by their path under src/templates/foundation. */
async function templatesUnder(root: string): Promise<string[]> {
  const base = path.join(BUILT_IN_TEMPLATES, root);
  const found: string[] = [];
  async function walk(folder: string): Promise<void> {
    for (const entry of await fs.readdir(folder, { withFileTypes: true })) {
      const full = path.join(folder, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else if (entry.name.endsWith('.ts.hbs')) {
        found.push(path.relative(BUILT_IN_TEMPLATES, full));
      }
    }
  }
  await walk(base);
  return found.sort();
}

/**
 * Writes the shared kernel (src/shared) and the platform (src/platform) the
 * generated modules build on, and imports PlatformModule into AppModule.
 * Existing files are kept; the operation-key namespace is never rewritten.
 */
export async function generateFoundation(project: Project): Promise<void> {
  const namespace = randomUUID();
  for (const template of await templatesUnder('foundation/shared')) {
    const relative = template.slice('foundation/shared/'.length).replace(/\.hbs$/, '');
    await emit(project, path.join(project.roots.shared, relative), template, {});
  }
  for (const template of await templatesUnder('foundation/platform')) {
    const relative = template.slice('foundation/platform/'.length).replace(/\.hbs$/, '');
    const target = path.join(project.roots.platform, relative);
    if (relative === 'crypto/operation-key.namespace.ts') {
      await emitOnce(project, target, template, { namespace });
    } else {
      await emit(project, target, template, {});
    }
  }
  await emitFoundationMigration(project, 'create-operation-receipts');
  await importIntoAppModule(project, 'PlatformModule', '@platform/platform.module');
}

async function emitFoundationMigration(project: Project, name: string): Promise<void> {
  await emitMigrationOnce(project, name, `foundation/migrations/${name}.ts.hbs`);
}

/** Writes a table's migration once; a project that has it under any timestamp keeps it. */
export async function emitMigrationOnce(
  project: Project,
  name: string,
  template: string,
): Promise<void> {
  const suffix = `-${name}.ts`;
  if (await fs.pathExists(project.roots.migrations)) {
    const existing = (await fs.readdir(project.roots.migrations)).find((file) =>
      file.endsWith(suffix),
    );
    if (existing !== undefined) {
      console.log(
        chalk.gray(
          `  kept      ${path.relative(project.roots.base, path.join(project.roots.migrations, existing))}`,
        ),
      );
      return;
    }
  }
  const timestamp = Date.now();
  await emitOnce(project, path.join(project.roots.migrations, `${timestamp}${suffix}`), template, {
    timestamp,
  });
}

/**
 * Writes the foundation when a generator needs it and it is not complete:
 * a new project gets all of it, and a project from an earlier 4.x release
 * gets the files added since, without touching the ones it has.
 */
/** Platform pieces added after 4.0.0, and how an existing project wires each one in. */
const PLATFORM_UPGRADES = [
  {
    marker: 'operations/operations.module.ts',
    wiring:
      'operation receipts: OperationsModule in platform.module.ts, the `operation` field in ExecutionContext',
  },
  {
    marker: 'health/health.module.ts',
    wiring: 'health probes: HealthModule in platform.module.ts',
  },
  {
    marker: 'http/middleware/access-log.middleware.ts',
    wiring:
      'access log: AccessLogMiddleware next to CorrelationIdMiddleware in http.module.ts, in place of LoggingInterceptor',
  },
];

export async function ensureFoundation(project: Project): Promise<void> {
  const exists = (marker: string) => fs.pathExists(path.join(project.roots.platform, marker));
  if (!(await exists('platform.module.ts'))) {
    console.log(chalk.blue('Writing the shared kernel and platform this code builds on...'));
    await generateFoundation({ ...project, force: false });
    return;
  }
  const missing = [];
  for (const upgrade of PLATFORM_UPGRADES) {
    if (!(await exists(upgrade.marker))) {
      missing.push(upgrade);
    }
  }
  if (missing.length === 0) {
    return;
  }
  console.log(
    chalk.yellow(
      'This project predates parts of the platform: writing the new kernel and platform files.\n' +
        '  Your existing files are kept, so wire the new parts in:\n' +
        missing.map((upgrade) => `  - ${upgrade.wiring}\n`).join('') +
        '  or run `ddd shared --force` if you never changed those files.',
    ),
  );
  await generateFoundation({ ...project, force: false });
}
