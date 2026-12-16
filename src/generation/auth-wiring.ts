import * as fs from 'fs-extra';
import { platformDir } from '../layout/layout';
import { writeFile } from '../utils/file.utils';
import { ensureImport, insertIntoArrayProperty } from './wiring';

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
  let content = await fs.readFile(file, 'utf-8');
  content = ensureImport(content, binding.importStatement);
  if (!/\bimports\s*:\s*\[/.test(content)) {
    content = content.replace(/@Module\(\{\n/, '@Module({\n  imports: [],\n');
  }
  content = insertIntoArrayProperty(content, 'imports', binding.moduleName);
  if (binding.permissionChecker) {
    const bindingPattern =
      /\{\s*provide:\s*PERMISSION_CHECKER,\s*use(?:Class|Existing):\s*\w+\s*\}/;
    if (!bindingPattern.test(content)) {
      throw new Error(
        `AuthModule does not bind PERMISSION_CHECKER the generated way; bind it to ${binding.permissionChecker} by hand.`,
      );
    }
    content = content.replace(
      bindingPattern,
      `{ provide: PERMISSION_CHECKER, useExisting: ${binding.permissionChecker} }`,
    );
    const withoutDenyAll = content.replace(
      /^import \{ DenyAllPermissionCheckerAdapter \} from [^\n]+\n/m,
      '',
    );
    if (!withoutDenyAll.includes('DenyAllPermissionCheckerAdapter')) {
      content = withoutDenyAll;
    }
  }
  await writeFile(file, content);
  return file;
}
