import * as fs from 'fs-extra';
import * as path from 'path';
import { randomUUID } from 'crypto';
import chalk from 'chalk';
import { BUILT_IN_TEMPLATES, emit, emitOnce } from './render';
import { Project } from './project';
import { importIntoAppModule } from './wiring';

/** Packages the kernel and platform import. */
export const FOUNDATION_DEPENDENCIES = [
  '@nestjs/cqrs',
  '@nestjs/swagger',
  '@nestjs/typeorm',
  'typeorm',
  'pg',
  'class-validator',
  'class-transformer',
  'uuid@^11',
];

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
  await importIntoAppModule(project, 'PlatformModule', '@platform/platform.module');
}

/** Writes the foundation when a generator needs it and it is not there yet. */
export async function ensureFoundation(project: Project): Promise<void> {
  const marker = path.join(project.roots.platform, 'platform.module.ts');
  if (await fs.pathExists(marker)) {
    return;
  }
  console.log(chalk.blue('Writing the shared kernel and platform this code builds on...'));
  await generateFoundation({ ...project, force: false });
}
