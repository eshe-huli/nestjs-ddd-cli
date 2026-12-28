import * as fs from 'fs-extra';
import { platformDir } from '../layout/layout';
import { writeFile } from '../utils/file.utils';
import ts from 'typescript';
import { addImports, importedNames, insertIntoArrayProperty, memberName, moduleSlot } from './edit';

export interface AuthModuleBinding {
  /** The import statement of the module that provides the binding. */
  importStatement: string;
  /** The module to add to AuthModule's imports. */
  moduleName: string;
  /** When set, PERMISSION_CHECKER is bound to this provider of the imported module. */
  permissionChecker?: string;
}

/**
 * Wires an authentication or authorization recipe into the platform's
 * AuthModule (src/platform/auth/auth.module.ts), the one place every route's
 * guard and permission checker are bound.
 */
export async function bindIntoAuthModule(
  basePath: string,
  binding: AuthModuleBinding,
): Promise<string> {
  const file = platformDir(basePath, 'auth', 'auth.module.ts');
  if (!(await fs.pathExists(file))) {
    throw new Error('src/platform/auth/auth.module.ts is missing: run "ddd shared" first.');
  }
  const original = await fs.readFile(file, 'utf-8');
  const imported = addImports(original, [binding.importStatement]);
  let content = insertIntoArrayProperty(
    imported.content,
    'imports',
    binding.moduleName,
    imported.bindings,
  );
  if (binding.permissionChecker) {
    const checker = imported.bindings.get(binding.permissionChecker) ?? binding.permissionChecker;
    content = bindPermissionChecker(content, checker);
  }
  if (content !== original) await writeFile(file, content);
  return file;
}

/** Change only the generated provider, never a lookalike in a comment or another object. */
function bindPermissionChecker(content: string, checker: string): string {
  const { metadata, array } = moduleSlot(content, 'providers');
  const imports = importedNames(metadata.getSourceFile()).filter((entry) => !entry.typeOnly);
  const token =
    imports.find(
      (entry) =>
        entry.exported === 'PERMISSION_CHECKER' &&
        entry.path === '@shared/application/ports/permission-checker.port',
    )?.local ?? 'PERMISSION_CHECKER';
  const providers =
    array?.elements
      .filter(ts.isObjectLiteralExpression)
      .filter((object) =>
        object.properties.some(
          (member) =>
            ts.isPropertyAssignment(member) &&
            memberName(member) === 'provide' &&
            ts.isIdentifier(member.initializer) &&
            member.initializer.text === token,
        ),
      ) ?? [];
  const provider = providers[0];
  const binding = provider?.properties.find(
    (member) => memberName(member) === 'useClass' || memberName(member) === 'useExisting',
  );
  if (
    providers.length !== 1 ||
    provider?.properties.length !== 2 ||
    !binding ||
    !ts.isPropertyAssignment(binding) ||
    !ts.isIdentifier(binding.initializer)
  ) {
    throw new Error(
      `AuthModule does not bind PERMISSION_CHECKER the generated way; bind it to ${checker} by hand.`,
    );
  }
  if (memberName(binding) === 'useExisting' && binding.initializer.text === checker) return content;
  const next =
    content.slice(0, binding.name.getStart()) +
    'useExisting' +
    content.slice(binding.name.end, binding.initializer.getStart()) +
    checker +
    content.slice(binding.initializer.end);

  // Drop the generated fallback import only when nothing else needs its local name.
  const fallback = imports.find(
    (entry) =>
      entry.exported === 'DenyAllPermissionCheckerAdapter' &&
      entry.path === '@platform/auth/deny-all-permission-checker.adapter',
  );
  const statement = fallback?.statement;
  const names = statement?.importClause?.namedBindings;
  if (
    !fallback ||
    !statement ||
    statement.end > binding.getStart() ||
    statement.importClause?.name ||
    !names ||
    !ts.isNamedImports(names) ||
    names.elements.length !== 1 ||
    /\/\/|\/\*/.test(statement.getText())
  ) {
    return next;
  }
  const withoutFallback =
    next.slice(0, statement.getStart()) + next.slice(statement.end).replace(/^\r?\n/, '');
  return withoutFallback.includes(fallback.local) ? next : withoutFallback;
}
