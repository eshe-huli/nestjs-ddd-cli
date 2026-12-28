import * as fs from 'fs-extra';
import * as path from 'path';
import Handlebars from 'handlebars';
import chalk from 'chalk';
import ts from 'typescript';
import { Project } from './project';
import { projectImport } from './import-path';
import { fileExists, writeGeneratedFile } from '../utils/file.utils';
import { projectPackages } from '../utils/dependency.utils';
import { loadConfigSync } from '../utils/config.utils';

/** Templates shipped with the CLI, laid out like the generated service. */
export const BUILT_IN_TEMPLATES = path.join(__dirname, '..', 'templates');

const DEFAULT_OVERRIDE_FOLDER = '.ddd/templates';

const compiled = new Map<string, Handlebars.TemplateDelegate>();
const PARTIALS_FOLDER = 'modules/partials';
type Partials = Record<string, Handlebars.TemplateDelegate>;
const projectPartials = new WeakMap<Project, Partials>();

function overrides(project: Project): string {
  return path.resolve(
    project.roots.base,
    project.config.templates.custom ?? DEFAULT_OVERRIDE_FOLDER,
  );
}

/** Keep partial overrides local to their project, even for concurrent generation. */
async function partialsFor(project: Project): Promise<Partials> {
  const existing = projectPartials.get(project);
  if (existing) return existing;
  const partials: Partials = {};
  const folder = path.join(BUILT_IN_TEMPLATES, PARTIALS_FOLDER);
  for (const file of await fs.readdir(folder)) {
    if (!file.endsWith('.hbs')) {
      continue;
    }
    const source = await fs.readFile(
      await resolveTemplate(project, `${PARTIALS_FOLDER}/${file}`),
      'utf-8',
    );
    const name = file
      .replace(/\.hbs$/, '')
      .replace(/-([a-z])/g, (_match, letter: string) => letter.toUpperCase());
    partials[name] = Handlebars.compile(source, { noEscape: true, strict: false });
  }
  projectPartials.set(project, partials);
  return partials;
}

/**
 * Resolves a template by its path under src/templates, preferring the
 * project's override folder (.dddrc.json templates.custom, default
 * .ddd/templates) laid out the same way.
 */
export async function resolveTemplate(project: Project, relativePath: string): Promise<string> {
  const override = path.join(overrides(project), relativePath);
  if (await fs.pathExists(override)) {
    return override;
  }
  const builtIn = path.join(BUILT_IN_TEMPLATES, relativePath);
  if (!(await fs.pathExists(builtIn))) {
    throw new Error(`Template not found: ${relativePath}`);
  }
  return builtIn;
}

/** A project-owned template at the original path wins over a portable alternative. */
export async function projectTemplate(
  project: Project,
  original: string,
  alternative: string,
): Promise<string> {
  return (await fs.pathExists(path.join(overrides(project), original))) ? original : alternative;
}

function sourcePath(project: Project, specifier: string): string | undefined {
  const [alias, ...parts] = specifier.split('/');
  if (alias !== '@shared' && alias !== '@platform') return;
  const root = alias === '@shared' ? project.roots.shared : project.roots.platform;
  return path.join(root, ...parts);
}

/** Check declarations as well as installed packages so a clean checkout can generate offline. */
export async function missingProjectImports(
  project: Project,
  imports: readonly string[],
  planned: ReadonlySet<string> = new Set(),
): Promise<string[]> {
  if (project.config.foundation !== 'project') return [];
  const { manifestRoot, directories } = await projectPackages(project.roots.base);
  const manifest = path.join(manifestRoot, 'package.json');
  const pkg = (await fs.pathExists(manifest)) ? await fs.readJson(manifest) : {};
  const dependencies = { ...pkg.dependencies, ...pkg.devDependencies, ...pkg.peerDependencies };
  async function installed(name: string): Promise<boolean> {
    for (const directory of directories) {
      if (await fs.pathExists(path.join(directory, 'node_modules', name, 'package.json'))) {
        return true;
      }
    }
    return false;
  }
  const missing: string[] = [];
  for (const name of new Set(imports)) {
    const source = sourcePath(project, name);
    if (source) {
      const file = `${source}.ts`;
      if (
        !planned.has(file) &&
        !(await fs.pathExists(file)) &&
        !(await fs.pathExists(path.join(source, 'index.ts')))
      ) {
        missing.push(name);
      }
    } else if (!dependencies[name] && !(await installed(name))) {
      missing.push(name);
    }
  }
  return missing.sort();
}

export async function assertProjectImports(
  project: Project,
  imports: readonly string[],
  planned?: ReadonlySet<string>,
): Promise<void> {
  const missing = await missingProjectImports(project, imports, planned);
  if (missing.length) {
    throw new Error(
      `Missing project imports: ${missing.join(', ')}. Supply them or override the affected templates. Project-owned foundations are not installed automatically.`,
    );
  }
}

export interface TemplateFile {
  filePath: string;
  template: string;
  data: object;
  once?: boolean;
}

/** Check the selected templates together, before creating even the first module or vocabulary. */
export async function preflightTemplates(
  project: Project,
  files: readonly (Omit<TemplateFile, 'filePath'> & { filePath?: string })[],
  required: readonly string[] = [],
): Promise<void> {
  if (project.config.foundation !== 'project') return;
  const imports = [...required];
  const planned = new Set<string>();
  for (const { template, data, filePath, once } of files) {
    if (filePath) {
      planned.add(filePath);
      if ((once || !project.force) && (await fileExists(filePath))) continue;
    }
    const output = await renderTemplate(project, template, data);
    if ((await resolveTemplate(project, template)) !== path.join(BUILT_IN_TEMPLATES, template))
      continue;
    for (const { fileName } of ts.preProcessFile(output).importedFiles) {
      if (fileName === 'express') imports.push('@types/express');
      if (
        /^@(shared|platform|nestjs)\/|^(?:class-transformer|class-validator|typeorm|uuid)$/.test(
          fileName,
        )
      ) {
        imports.push(fileName);
      }
    }
  }
  await assertProjectImports(project, imports, planned);
}

export async function emitTemplates(
  project: Project,
  files: readonly TemplateFile[],
): Promise<void> {
  for (const { filePath, template, data, once } of files) {
    await (once ? emitOnce : emit)(project, filePath, template, data);
  }
}

export async function renderTemplate(
  project: Project,
  relativePath: string,
  data: object,
): Promise<string> {
  const partials = await partialsFor(project);
  const templatePath = await resolveTemplate(project, relativePath);
  let template = compiled.get(templatePath);
  if (!template) {
    const source = await fs.readFile(templatePath, 'utf-8');
    template = Handlebars.compile(source, { noEscape: true, strict: false });
    compiled.set(templatePath, template);
  }
  return tidy(template(data, { partials }));
}

let projectOverrideRoot: string | null = null;
const compiledVerbatim = new Map<string, Handlebars.TemplateDelegate>();

/**
 * Points renderTemplateSync at the project's override folder
 * (.dddrc.json templates.custom, default .ddd/templates). The CLI calls it
 * once per command with the command's --path.
 */
export function useProjectTemplates(basePath: string): void {
  const config = loadConfigSync(basePath);
  projectOverrideRoot = path.resolve(basePath, config.templates?.custom ?? DEFAULT_OVERRIDE_FOLDER);
  compiledVerbatim.clear();
}

/**
 * Renders a template from src/templates exactly as written: each value is
 * inserted as text and nothing is tidied. The project's override, laid out
 * the same way, wins when present.
 */
export function renderTemplateSync(
  relativePath: string,
  data: Record<string, unknown> = {},
): string {
  const override =
    projectOverrideRoot === null ? null : path.join(projectOverrideRoot, relativePath);
  const templatePath =
    override !== null && fs.pathExistsSync(override)
      ? override
      : path.join(BUILT_IN_TEMPLATES, relativePath);
  let template = compiledVerbatim.get(templatePath);
  if (!template) {
    if (!fs.pathExistsSync(templatePath)) {
      throw new Error(`Template not found: ${relativePath}`);
    }
    template = Handlebars.compile(fs.readFileSync(templatePath, 'utf-8'), {
      noEscape: true,
      strict: false,
    });
    compiledVerbatim.set(templatePath, template);
  }
  const text: Record<string, string> = {};
  for (const [key, value] of Object.entries(data)) {
    text[key] = String(value);
  }
  return template(text);
}

/** Collapses the blank lines that template conditionals leave behind. */
function tidy(content: string): string {
  return `${content.replace(/\n{3,}/g, '\n\n').trimEnd()}\n`;
}

export type EmitResult = 'created' | 'overwritten' | 'kept';

/**
 * Writes a rendered template. An existing file is kept unless --force, so a
 * second run never overwrites code someone has changed.
 */
export async function emit(
  project: Project,
  filePath: string,
  template: string,
  data: object,
): Promise<EmitResult> {
  const exists = await fileExists(filePath);
  if (exists && !project.force) {
    console.log(chalk.gray(`  kept      ${path.relative(project.roots.base, filePath)}`));
    return 'kept';
  }
  let content = await renderTemplate(project, template, data);
  if (
    project.config.foundation === 'project' &&
    filePath.endsWith('.ts') &&
    (await resolveTemplate(project, template)) === path.join(BUILT_IN_TEMPLATES, template)
  ) {
    for (const ref of ts.preProcessFile(content).importedFiles.reverse()) {
      const specifier = projectImport(project, filePath, ref.fileName);
      if (specifier !== ref.fileName) {
        content = content.slice(0, ref.pos + 1) + specifier + content.slice(ref.end + 1);
      }
    }
  }
  await writeGeneratedFile(filePath, content, project.dryRun);
  console.log(
    chalk.green(
      `  ${exists ? 'overwrote' : 'created  '} ${path.relative(project.roots.base, filePath)}`,
    ),
  );
  return exists ? 'overwritten' : 'created';
}

/**
 * Writes a file a command generates once, synchronously. An existing file is
 * kept, so running the command again never overwrites code someone changed;
 * delete the file to regenerate it.
 */
export function writeOnceSync(filePath: string, content: string): EmitResult {
  const shown = path.relative(process.cwd(), filePath) || filePath;
  if (fs.pathExistsSync(filePath)) {
    console.log(chalk.gray(`  kept      ${shown}`));
    return 'kept';
  }
  fs.outputFileSync(filePath, content);
  console.log(chalk.green(`  created   ${shown}`));
  return 'created';
}

/** Writes a file only when it does not exist yet, whatever --force says. */
export async function emitOnce(
  project: Project,
  filePath: string,
  template: string,
  data: object,
): Promise<EmitResult> {
  if (await fileExists(filePath)) {
    console.log(chalk.gray(`  kept      ${path.relative(project.roots.base, filePath)}`));
    return 'kept';
  }
  return emit(project, filePath, template, data);
}
