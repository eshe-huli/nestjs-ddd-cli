import * as fs from 'fs-extra';
import * as path from 'path';
import { createHash, randomUUID } from 'crypto';
import chalk from 'chalk';
import { BUILT_IN_TEMPLATES, emitOnce, renderTemplate } from './render';
import { FOUNDATION_4_0_0 } from './foundation-releases';
import { Project } from './project';
import { importIntoAppModule } from './wiring';
import { writeGeneratedFile } from '../utils/file.utils';

/** What the CLI last wrote for each kernel and platform file: key to SHA-256. */
const LOCK_FILE = path.join('.ddd', 'foundation.lock.json');

/** Where this release's version of a file changed in the project goes, to merge by hand. */
const UPGRADE_FOLDER = path.join('.ddd', 'upgrade');

/** The namespace operation keys derive from: written once and never replaced. */
const NAMESPACE_KEY = 'platform/crypto/operation-key.namespace.ts';

export interface FoundationOptions {
  /** Print only what changes, for generators that check the foundation before writing. */
  quiet?: boolean;
}

/**
 * A kernel or platform file. Its key is its path under the kernel or platform
 * root (shared/... or platform/...), whatever roots the project configures.
 */
interface FoundationFile {
  key: string;
  target: string;
  template: string;
}

async function filesUnder(folder: string, suffix: string): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await fs.readdir(folder, { withFileTypes: true })) {
    const full = path.join(folder, entry.name);
    if (entry.isDirectory()) {
      found.push(...(await filesUnder(full, suffix)));
    } else if (entry.name.endsWith(suffix)) {
      found.push(full);
    }
  }
  return found;
}

function targetOf(project: Project, key: string): string {
  const [root, ...rest] = key.split('/');
  return path.join(root === 'shared' ? project.roots.shared : project.roots.platform, ...rest);
}

async function foundationFiles(project: Project): Promise<FoundationFile[]> {
  const files: FoundationFile[] = [];
  for (const root of ['shared', 'platform']) {
    const folder = path.join(BUILT_IN_TEMPLATES, 'foundation', root);
    for (const file of (await filesUnder(folder, '.ts.hbs')).sort()) {
      const relative = path
        .relative(folder, file)
        .replace(/\.hbs$/, '')
        .split(path.sep);
      const key = [root, ...relative].join('/');
      files.push({
        key,
        target: targetOf(project, key),
        template: path.relative(BUILT_IN_TEMPLATES, file),
      });
    }
  }
  return files;
}

/** SHA-256 of a file's text, line endings normalized so a CRLF checkout still matches. */
function fingerprint(content: string): string {
  return createHash('sha256').update(content.replace(/\r\n/g, '\n')).digest('hex');
}

async function fingerprintOf(file: string): Promise<string | undefined> {
  return (await fs.pathExists(file)) ? fingerprint(await fs.readFile(file, 'utf-8')) : undefined;
}

/** The lock, or nothing when it is missing or unreadable: every file then counts as changed. */
async function readLock(project: Project): Promise<Record<string, string>> {
  try {
    const lock = (await fs.readJson(path.join(project.roots.base, LOCK_FILE))) as {
      files?: Record<string, string>;
    };
    return lock.files ?? {};
  } catch {
    return {};
  }
}

async function writeLock(
  project: Project,
  previous: Record<string, string>,
  files: Record<string, string>,
): Promise<void> {
  const sorted = Object.fromEntries(Object.entries(files).sort(([a], [b]) => (a < b ? -1 : 1)));
  if (project.dryRun || JSON.stringify(sorted) === JSON.stringify(previous)) {
    return;
  }
  await fs.outputJson(path.join(project.roots.base, LOCK_FILE), { files: sorted }, { spaces: 2 });
}

/** Whether a TypeScript file under src imports the given file. */
async function isImported(project: Project, file: string): Promise<boolean> {
  const name = path.basename(file, '.ts').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const specifier = new RegExp(`from\\s+["'][^"']*/${name}["']`);
  for (const source of await filesUnder(project.roots.src, '.ts')) {
    if (source !== file && specifier.test(await fs.readFile(source, 'utf-8'))) {
      return true;
    }
  }
  return false;
}

/** Removes a file, then each folder it leaves empty, up to the kernel or platform root. */
async function removeWithEmptyFolders(file: string, root: string): Promise<void> {
  await fs.remove(file);
  for (let folder = path.dirname(file); folder.startsWith(root + path.sep); ) {
    if ((await fs.readdir(folder)).length > 0) {
      return;
    }
    await fs.remove(folder);
    folder = path.dirname(folder);
  }
}

/**
 * Writes the shared kernel (src/shared) and the platform (src/platform) the
 * generated modules build on, and imports PlatformModule into AppModule.
 *
 * A missing file is created. A file still as the CLI last wrote it is brought
 * to this release. A file changed in the project is kept; when this release
 * changes it too, the new version goes to .ddd/upgrade/ to merge by hand. A
 * file the platform no longer has is removed when unchanged and unused.
 * --force overwrites every file; the operation-key namespace is never rewritten.
 */
export async function generateFoundation(
  project: Project,
  options: FoundationOptions = {},
): Promise<void> {
  const lock = await readLock(project);
  const lastWritten = (key: string) => lock[key] ?? FOUNDATION_4_0_0[key];
  const shown = (file: string) => path.relative(project.roots.base, file);
  const files = await foundationFiles(project);
  const next: Record<string, string> = {};
  const toMerge: Array<{ file: string; incoming: string }> = [];

  for (const { key, target, template } of files) {
    if (key === NAMESPACE_KEY) {
      if (!options.quiet || !(await fs.pathExists(target))) {
        await emitOnce(project, target, template, { namespace: randomUUID() });
      }
      continue;
    }
    const content = await renderTemplate(project, template, {});
    const incoming = fingerprint(content);
    const existing = await fingerprintOf(target);
    next[key] = incoming;
    const unchangedByRelease =
      !project.force && existing !== undefined && lastWritten(key) === incoming;
    if (existing === incoming || unchangedByRelease) {
      // Current, or changed here while this release has nothing new for it.
      if (!options.quiet) {
        console.log(chalk.gray(`  kept      ${shown(target)}`));
      }
    } else if (existing === undefined || project.force || existing === lastWritten(key)) {
      await writeGeneratedFile(target, content, project.dryRun);
      const verb = existing === undefined ? 'created  ' : project.force ? 'overwrote' : 'upgraded ';
      console.log(chalk.green(`  ${verb} ${shown(target)}`));
    } else {
      const copy = path.join(project.roots.base, UPGRADE_FOLDER, ...key.split('/'));
      await writeGeneratedFile(copy, content, project.dryRun);
      toMerge.push({ file: target, incoming: copy });
    }
  }

  const current = new Set(files.map((file) => file.key));
  for (const key of new Set([...Object.keys(lock), ...Object.keys(FOUNDATION_4_0_0)])) {
    const target = targetOf(project, key);
    if (current.has(key) || (await fingerprintOf(target)) !== lastWritten(key)) {
      continue; // still part of the platform, gone, or changed here and so the project's own
    }
    if (await isImported(project, target)) {
      // Removed on a later run, once the merged file that imports it no longer does.
      if (!options.quiet) {
        console.log(
          chalk.yellow(`  kept      ${shown(target)}: unused by the platform, imported here`),
        );
      }
    } else {
      if (!project.dryRun) {
        const root = key.startsWith('shared/') ? project.roots.shared : project.roots.platform;
        await removeWithEmptyFolders(target, root);
      }
      console.log(chalk.green(`  removed   ${shown(target)}`));
    }
  }

  await emitMigrationOnce(
    project,
    'create-operation-receipts',
    'foundation/migrations/create-operation-receipts.ts.hbs',
    options,
  );
  await importIntoAppModule(project, 'PlatformModule', '@platform/platform.module');
  await writeLock(project, lock, next);
  if (toMerge.length > 0) {
    console.log(
      chalk.yellow(
        'Changed in this project, so kept; this release changes them too. Merge each by hand:\n' +
          toMerge
            .map(({ file, incoming }) => `  ${shown(file)}  <-  ${shown(incoming)}\n`)
            .join('') +
          '  then delete .ddd/upgrade/. `ddd shared --force` takes every file as released instead.',
      ),
    );
  }
}

/** Writes a table's migration once; a project that has it under any timestamp keeps it. */
export async function emitMigrationOnce(
  project: Project,
  name: string,
  template: string,
  options: FoundationOptions = {},
): Promise<void> {
  const suffix = `-${name}.ts`;
  if (await fs.pathExists(project.roots.migrations)) {
    const existing = (await fs.readdir(project.roots.migrations)).find((file) =>
      file.endsWith(suffix),
    );
    if (existing !== undefined) {
      if (!options.quiet) {
        console.log(
          chalk.gray(
            `  kept      ${path.relative(project.roots.base, path.join(project.roots.migrations, existing))}`,
          ),
        );
      }
      return;
    }
  }
  const timestamp = Date.now();
  await emitOnce(project, path.join(project.roots.migrations, `${timestamp}${suffix}`), template, {
    timestamp,
  });
}

/**
 * Brings the kernel and platform to this release before a generator writes
 * code on them: a new project gets all of it, an earlier one the changes.
 */
export async function ensureFoundation(project: Project): Promise<void> {
  if (project.config.foundation === 'project') return;
  if (!(await fs.pathExists(path.join(project.roots.platform, 'platform.module.ts')))) {
    console.log(chalk.blue('Writing the shared kernel and platform this code builds on...'));
  }
  await generateFoundation({ ...project, force: false }, { quiet: true });
}
