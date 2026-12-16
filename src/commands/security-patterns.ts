/**
 * Comprehensive Security Patterns Generator
 * RBAC, encryption, OWASP protections, secret management
 */

import * as fs from 'fs';
import * as path from 'path';
import chalk from 'chalk';
import { platformDir } from '../layout/layout';
import { renderTemplateSync, writeOnceSync } from '../generation/render';

export interface SecurityPatternsOptions {
  path?: string;
  includeRbac?: boolean;
  includeEncryption?: boolean;
  includeOwasp?: boolean;
}

export async function setupSecurityPatterns(
  basePath: string,
  options: SecurityPatternsOptions = {},
): Promise<void> {
  console.log(chalk.bold.blue('\n🔐 Setting up Security Patterns\n'));

  const sharedPath = platformDir(basePath, 'security');

  if (!fs.existsSync(sharedPath)) {
    fs.mkdirSync(sharedPath, { recursive: true });
  }

  const include = {
    rbac: options.includeRbac !== false,
    encryption: options.includeEncryption !== false,
    owasp: options.includeOwasp !== false,
  };
  const write = (file: string, template: string, data: Record<string, unknown> = {}) =>
    writeOnceSync(
      path.join(sharedPath, file),
      renderTemplateSync(`platform/security/${template}`, data),
    );

  if (include.encryption) {
    write('encryption.service.ts', 'encryption.service.ts.hbs');
  }
  if (include.rbac) {
    write('rbac.service.ts', 'rbac.service.ts.hbs');
    write('rbac-permission-checker.adapter.ts', 'rbac-permission-checker.adapter.ts.hbs');
  }
  if (include.owasp) {
    write('owasp.middleware.ts', 'owasp.middleware.ts.hbs');
    write('input-sanitizer.ts', 'input-sanitizer.ts.hbs');
  }
  write('jwt.security.ts', 'jwt.security.ts.hbs');
  write('cors.config.ts', 'cors.config.ts.hbs');
  write('cookie.config.ts', 'cookie.config.ts.hbs');
  write('security-headers.config.ts', 'security-headers.config.ts.hbs');
  // Handlebars sees strings: an empty one is false.
  write('security.module.ts', 'security.module.ts.hbs', {
    rbac: include.rbac ? 'yes' : '',
    encryption: include.encryption ? 'yes' : '',
    owasp: include.owasp ? 'yes' : '',
  });
  if (include.rbac) {
    console.log(
      chalk.gray(
        '  Local roles: provide RbacPermissionCheckerAdapter as PERMISSION_CHECKER in src/platform/auth/auth.module.ts and bind ROLE_SOURCE.',
      ),
    );
  }

  console.log(chalk.bold.green('\n✅ Security patterns ready!\n'));
}
