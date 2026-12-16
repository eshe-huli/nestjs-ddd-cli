import * as fs from 'fs-extra';
import * as path from 'path';
import chalk from 'chalk';
import { ModuleLayout, REGISTRIES, RegistryKey } from '../layout/layout';
import { Project } from './project';
import { addDryRunFile, updateBarrelFile, writeGeneratedFile } from '../utils/file.utils';

export interface RegistryEntry {
  /** Import statements the registry index needs for this entry. */
  imports: string[];
  /** The array item: a class name or a provider object. */
  item: string;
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
  await updateBarrelFile(indexFile, {
    imports: entries.flatMap((entry) => entry.imports),
    arrayName: spec.arrayName,
    arrayItems: entries.map((entry) => entry.item),
    dryRun: project.dryRun,
  });
  await ensureModuleRegistry(project, layout, key);
}

export async function ensureModuleRegistry(
  project: Project,
  layout: ModuleLayout,
  key: RegistryKey,
): Promise<void> {
  const spec = REGISTRIES[key];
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
  let next = ensureImport(
    content,
    `import { ${spec.arrayName} } from "${layout.registryImport(key)}";`,
  );
  if (spec.slot === 'orm-entities') {
    next = ensureImport(next, 'import { TypeOrmModule } from "@nestjs/typeorm";');
    next = insertIntoArrayProperty(
      next,
      'imports',
      `TypeOrmModule.forFeature([...${spec.arrayName}])`,
    );
  } else {
    next = insertIntoArrayProperty(next, spec.slot, `...${spec.arrayName}`);
  }
  if (next !== content) {
    await writeGeneratedFile(layout.moduleFile, next, project.dryRun);
  }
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
  const next = insertIntoArrayProperty(ensureImport(content, importLine), 'exports', item);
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
  const next = insertIntoArrayProperty(
    ensureImport(content, `import { ${className} } from "${importPath}";`),
    'imports',
    className,
  );
  if (next !== content) {
    await writeGeneratedFile(appModule, next, project.dryRun);
    console.log(chalk.green(`  updated   ${path.relative(project.roots.base, appModule)}`));
  }
}

/** Adds an import statement after the last one, unless it is already there. */
export function ensureImport(content: string, statement: string): string {
  if (content.includes(statement)) {
    return content;
  }
  const imports = [...content.matchAll(/^import [^;]+;[ \t]*$/gm)];
  const last = imports[imports.length - 1];
  if (last === undefined || last.index === undefined) {
    return `${statement}\n${content}`;
  }
  const end = last.index + last[0].length;
  return `${content.slice(0, end)}\n${statement}${content.slice(end)}`;
}

/**
 * Adds an item to the first `<property>: [ ... ]` array of a decorator or
 * object literal, keeping one item per line.
 */
export function insertIntoArrayProperty(content: string, property: string, item: string): string {
  return insertIntoArray(content, new RegExp(`\\b${property}\\s*:\\s*\\[`), `${property}: [`, item);
}

/** Adds an item to `const <name> = [ ... ]`, keeping one item per line. */
export function insertIntoArrayConstant(content: string, name: string, item: string): string {
  return insertIntoArray(
    content,
    new RegExp(`\\bconst ${name}\\s*=\\s*\\[`),
    `const ${name} = [`,
    item,
  );
}

/** Adds a member to `const <name> = { ... }`, keeping one member per line. */
export function insertIntoObjectConstant(content: string, name: string, member: string): string {
  return insertIntoArray(
    content,
    new RegExp(`\\bconst ${name}\\s*=\\s*\\{`),
    `const ${name} = {`,
    member,
  );
}

function insertIntoArray(content: string, opening: RegExp, label: string, item: string): string {
  const match = opening.exec(content);
  if (!match) {
    throw new Error(`Could not find "${label}" to add ${item}`);
  }
  const open = match.index + match[0].length - 1;
  const close = matchingBracket(content, open);
  const body = content.slice(open + 1, close);
  if (containsItem(body, item)) {
    return content;
  }
  const lineStart = content.lastIndexOf('\n', match.index) + 1;
  const indent = /^\s*/.exec(content.slice(lineStart, match.index))?.[0] ?? '';
  const itemIndent = `${indent}  `;
  const items = body
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join(' ');
  const existing = items.length === 0 ? [] : splitTopLevel(items);
  const next = [...existing, item].map((entry) => `${itemIndent}${entry},`).join('\n');
  return `${content.slice(0, open + 1)}\n${next}\n${indent}${content.slice(close)}`;
}

function matchingBracket(content: string, open: number): number {
  let depth = 0;
  for (let index = open; index < content.length; index += 1) {
    const character = content[index];
    if (character === '[' || character === '(' || character === '{') depth += 1;
    if (character === ']' || character === ')' || character === '}') {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  throw new Error('Unbalanced brackets in module file');
}

/** Splits "a, b({ c, d }), e" at top-level commas. */
function splitTopLevel(items: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (const character of items) {
    if (character === '[' || character === '(' || character === '{') depth += 1;
    if (character === ']' || character === ')' || character === '}') depth -= 1;
    if (character === ',' && depth === 0) {
      if (current.trim().length > 0) parts.push(current.trim());
      current = '';
      continue;
    }
    current += character;
  }
  if (current.trim().length > 0) parts.push(current.trim());
  return parts;
}

function containsItem(body: string, item: string): boolean {
  const normalizedBody = body.replace(/\s+/g, '');
  return splitTopLevel(normalizedBody).includes(item.replace(/\s+/g, ''));
}
