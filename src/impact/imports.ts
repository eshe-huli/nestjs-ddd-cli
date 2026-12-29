import * as fs from 'fs';
import * as path from 'path';
import ts from 'typescript';

/** Every TypeScript file under a folder, without its tests. */
export function typeScriptFiles(directory: string): string[] {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) return typeScriptFiles(full);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts') ? [full] : [];
  });
}

/** The specifiers a file imports from, re-exports from or loads with `import()` and `require()`. */
export function importsOf(file: string): string[] {
  const source = fs.readFileSync(file, 'utf-8');
  return ts.preProcessFile(source, true, true).importedFiles.map((found) => found.fileName);
}

/**
 * The other modules a module's files import, through the `@modules/<name>/` alias
 * or a relative path. Read from the syntax, so a comment that mentions an import
 * does not count and an import split over lines does.
 */
export function modulesImportedBy(
  folder: string,
  moduleName: string,
  modulesPath: string,
): string[] {
  const found = new Set<string>();
  const root = path.resolve(modulesPath);
  for (const file of typeScriptFiles(path.resolve(folder))) {
    for (const specifier of importsOf(file)) {
      let target: string | undefined;
      const alias = /^@modules\/([\w-]+)(\/|$)/.exec(specifier);
      if (alias) target = alias[1];
      else if (specifier.startsWith('.')) {
        const inside = path.relative(root, path.resolve(path.dirname(file), specifier));
        if (!inside.startsWith('..')) target = inside.split(path.sep)[0];
      }
      if (target && target !== moduleName) found.add(target);
    }
  }
  return [...found].sort();
}
