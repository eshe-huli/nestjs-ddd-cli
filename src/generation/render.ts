import * as fs from 'fs-extra';
import * as path from 'path';
import Handlebars from 'handlebars';
import chalk from 'chalk';
import { Project } from './project';
import { fileExists, writeGeneratedFile } from '../utils/file.utils';
import { loadConfigSync } from '../utils/config.utils';

/** Templates shipped with the CLI, laid out like the generated service. */
export const BUILT_IN_TEMPLATES = path.join(__dirname, '..', 'templates');

const DEFAULT_OVERRIDE_FOLDER = '.ddd/templates';

const compiled = new Map<string, Handlebars.TemplateDelegate>();
const PARTIALS_FOLDER = 'modules/partials';
let partialsRegistered = false;

/** Registers modules/partials/<name>.hbs as {{> camelCaseName}}, overrides first. */
async function registerPartials(project: Project): Promise<void> {
  if (partialsRegistered) {
    return;
  }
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
    Handlebars.registerPartial(name, source);
  }
  partialsRegistered = true;
}

/**
 * Resolves a template by its path under src/templates, preferring the
 * project's override folder (.dddrc.json templates.custom, default
 * .ddd/templates) laid out the same way.
 */
export async function resolveTemplate(project: Project, relativePath: string): Promise<string> {
  const overrideRoot = path.resolve(
    project.roots.base,
    project.config.templates.custom ?? DEFAULT_OVERRIDE_FOLDER,
  );
  const override = path.join(overrideRoot, relativePath);
  if (await fs.pathExists(override)) {
    return override;
  }
  const builtIn = path.join(BUILT_IN_TEMPLATES, relativePath);
  if (!(await fs.pathExists(builtIn))) {
    throw new Error(`Template not found: ${relativePath}`);
  }
  return builtIn;
}

export async function renderTemplate(
  project: Project,
  relativePath: string,
  data: object,
): Promise<string> {
  await registerPartials(project);
  const templatePath = await resolveTemplate(project, relativePath);
  let template = compiled.get(templatePath);
  if (!template) {
    const source = await fs.readFile(templatePath, 'utf-8');
    template = Handlebars.compile(source, { noEscape: true, strict: false });
    compiled.set(templatePath, template);
  }
  return tidy(template(data));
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
  const content = await renderTemplate(project, template, data);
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
