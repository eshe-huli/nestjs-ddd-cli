import * as fs from 'fs-extra';
import * as path from 'path';
import { DddConfig, loadConfig } from '../utils/config.utils';
import {
  LAYOUT_VERSION,
  LEGACY_MODULE_FOLDERS,
  LayoutRoots,
  LegacyLayoutError,
  ModuleLayout,
  resolveRoots,
} from '../layout/layout';

export { LegacyLayoutError } from '../layout/layout';

/** A target project as the 4.0 generators see it: its configuration and its roots. */
export interface Project {
  config: DddConfig;
  roots: LayoutRoots;
  dryRun: boolean;
  /** Overwrite files that already exist instead of keeping them. */
  force: boolean;
  module(name: string): ModuleLayout;
}

export interface ProjectOptions {
  path?: string;
  dryRun?: boolean;
  force?: boolean;
}

export async function findLegacyModules(roots: LayoutRoots): Promise<string[]> {
  if (!(await fs.pathExists(roots.modules))) {
    return [];
  }
  const entries = await fs.readdir(roots.modules, { withFileTypes: true });
  const legacy: string[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) {
      continue;
    }
    const moduleRoot = path.join(roots.modules, entry.name);
    for (const folder of LEGACY_MODULE_FOLDERS) {
      if (await fs.pathExists(path.join(moduleRoot, folder))) {
        legacy.push(entry.name);
        break;
      }
    }
  }
  return legacy;
}

/**
 * Loads the project and refuses a 3.x layout unless .dddrc.json says the
 * project has moved ("layout": 4).
 */
export async function loadProject(options: ProjectOptions = {}): Promise<Project> {
  const basePath = options.path ?? process.cwd();
  const config = await loadConfig(basePath);
  const roots = resolveRoots(basePath, config);

  if (config.layout !== LAYOUT_VERSION) {
    const legacy = await findLegacyModules(roots);
    if (legacy.length > 0) {
      throw new LegacyLayoutError(legacy);
    }
  }

  return {
    config,
    roots,
    dryRun: options.dryRun ?? false,
    force: options.force ?? false,
    module: (name: string) => new ModuleLayout(roots, name),
  };
}
