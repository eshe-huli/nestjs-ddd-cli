import * as fs from 'fs-extra';
import * as path from 'path';
import chalk from 'chalk';
import { ModuleLayout, REGISTRIES, RegistryKey } from '../layout/layout';
import { addDryRunFile, updateBarrelFile, writeGeneratedFile } from '../utils/file.utils';
import { Project } from './project';
import { projectImport } from './import-path';
import { addImports, insertIntoArrayProperty, registryArray } from './edit';

export {
  ensureImport,
  insertIntoArrayProperty,
  insertIntoArrayConstant,
  insertIntoObjectConstant,
} from './edit';

export interface RegistryEntry {
  /** Import statements the registry index needs for this entry. */
  imports: string[];
  /** The array item: a class name or a provider object. */
  item: string;
}

/** Check every participating registry before the generator emits any files. */
export async function preflightRegistries(
  project: Project,
  layout: ModuleLayout,
  keys: readonly RegistryKey[],
): Promise<void> {
  const content = (await fs.pathExists(layout.moduleFile))
    ? await fs.readFile(layout.moduleFile, 'utf-8')
    : undefined;
  for (const key of new Set(keys)) {
    const { indexFile, spec } = layout.registry(key);
    if (await fs.pathExists(indexFile)) {
      registryArray(await fs.readFile(indexFile, 'utf-8'), spec.arrayName);
    }
    // Resolve conflicting registrations before writing a handler or updating its barrel.
    if (content !== undefined) wireRegistry(content, layout, key, project);
  }
}

/**
 * Adds items to a role folder's registry array (index.ts) and makes sure the
 * module file spreads that registry once (SHAPE).
 */
export async function addToRegistry(
  project: Project,
  layout: ModuleLayout,
  key: RegistryKey,
  entries: RegistryEntry[],
): Promise<void> {
  const { spec, indexFile } = layout.registry(key);
  const module = await moduleRegistryEdit(project, layout, key);
  await updateBarrelFile(indexFile, {
    importRoot: `${layout.importRoot}/${spec.folder}`,
    resolveImport: (specifier) => projectImport(project, indexFile, specifier),
    imports: entries.flatMap((entry) => entry.imports),
    arrayName: spec.arrayName,
    arrayItems: entries.map((entry) => entry.item),
    dryRun: project.dryRun,
  });
  if (module !== undefined) await writeGeneratedFile(layout.moduleFile, module, project.dryRun);
}

export async function ensureModuleRegistry(
  project: Project,
  layout: ModuleLayout,
  key: RegistryKey,
): Promise<void> {
  await preflightRegistries(project, layout, [key]);
  const module = await moduleRegistryEdit(project, layout, key);
  if (module !== undefined) await writeGeneratedFile(layout.moduleFile, module, project.dryRun);
}

async function moduleRegistryEdit(
  project: Project,
  layout: ModuleLayout,
  key: RegistryKey,
): Promise<string | undefined> {
  if (!(await fs.pathExists(layout.moduleFile))) {
    if (project.dryRun) {
      addDryRunFile(layout.moduleFile, 'update');
      return;
    }
    throw new Error(
      `Module file not found: ${layout.moduleFile}. Run "ddd generate module ${layout.name}" first.`,
    );
  }
  const content = await fs.readFile(layout.moduleFile, 'utf-8');
  const next = wireRegistry(content, layout, key, project);
  return next === content ? undefined : next;
}

function wireRegistry(
  content: string,
  layout: ModuleLayout,
  key: RegistryKey,
  project: Project,
): string {
  const spec = REGISTRIES[key];
  const imports = [`import { ${spec.arrayName} } from "${layout.registryImport(key)}";`];
  if (spec.slot === 'orm-entities')
    imports.push('import { TypeOrmModule } from "@nestjs/typeorm";');
  const imported = addImports(content, imports, layout.importRoot, (specifier) =>
    projectImport(project, layout.moduleFile, specifier),
  );
  return insertIntoArrayProperty(
    imported.content,
    spec.slot === 'orm-entities' ? 'imports' : spec.slot,
    spec.slot === 'orm-entities'
      ? `TypeOrmModule.forFeature([...${spec.arrayName}])`
      : `...${spec.arrayName}`,
    imported.bindings,
  );
}

/** Adds a value to the module's exports, such as a published port's token. */
export async function exportFromModule(
  project: Project,
  layout: ModuleLayout,
  importLine: string,
  item: string,
): Promise<void> {
  if (!(await fs.pathExists(layout.moduleFile))) {
    return;
  }
  const content = await fs.readFile(layout.moduleFile, 'utf-8');
  const imported = addImports(content, [importLine], layout.importRoot, (specifier) =>
    projectImport(project, layout.moduleFile, specifier),
  );
  const next = insertIntoArrayProperty(imported.content, 'exports', item, imported.bindings);
  if (next !== content) {
    await writeGeneratedFile(layout.moduleFile, next, project.dryRun);
  }
}

/** Imports a feature module into AppModule, once. */
export async function importIntoAppModule(
  project: Project,
  className: string,
  importPath: string,
): Promise<void> {
  const appModule = path.join(project.roots.src, 'app.module.ts');
  if (!(await fs.pathExists(appModule))) {
    console.log(
      chalk.yellow(
        `  Add ${className} to your root module's imports (no src/app.module.ts found).`,
      ),
    );
    return;
  }
  const content = await fs.readFile(appModule, 'utf-8');
  const relative = (dir: string) =>
    './' + path.relative(project.roots.src, dir).split(path.sep).join('/');
  const aliases = new Map([
    ['@modules', relative(project.roots.modules)],
    ['@platform', relative(project.roots.platform)],
  ]);
  const imported = addImports(content, [`import { ${className} } from "${importPath}";`], aliases);
  const next = insertIntoArrayProperty(imported.content, 'imports', className, imported.bindings);
  if (next !== content) {
    await writeGeneratedFile(appModule, next, project.dryRun);
    console.log(chalk.green(`  updated   ${path.relative(project.roots.base, appModule)}`));
  }
}
