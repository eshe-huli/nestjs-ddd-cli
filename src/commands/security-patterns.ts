/**
 * Comprehensive Security Patterns Generator
 * RBAC, encryption, OWASP protections, secret management
 */

import * as fs from 'fs';
import * as path from 'path';
import chalk from 'chalk';
import { platformDir } from '../layout/layout';
import { renderTemplateSync } from '../generation/render';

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

  fs.writeFileSync(path.join(sharedPath, 'encryption.service.ts'), generateEncryptionService());
  console.log(chalk.green(`  ✓ Created encryption service`));

  fs.writeFileSync(path.join(sharedPath, 'rbac.service.ts'), generateRbacService());
  console.log(chalk.green(`  ✓ Created RBAC service`));

  fs.writeFileSync(path.join(sharedPath, 'rbac.decorator.ts'), generateRbacDecorator());
  console.log(chalk.green(`  ✓ Created RBAC decorator`));

  fs.writeFileSync(path.join(sharedPath, 'owasp.middleware.ts'), generateOwaspMiddleware());
  console.log(chalk.green(`  ✓ Created OWASP middleware`));

  fs.writeFileSync(path.join(sharedPath, 'secret-vault.service.ts'), generateSecretVault());
  console.log(chalk.green(`  ✓ Created secret vault`));

  fs.writeFileSync(path.join(sharedPath, 'input-sanitizer.ts'), generateInputSanitizer());
  console.log(chalk.green(`  ✓ Created input sanitizer`));

  fs.writeFileSync(path.join(sharedPath, 'security.module.ts'), generateSecurityModule());
  console.log(chalk.green(`  ✓ Created security module`));

  fs.writeFileSync(path.join(sharedPath, 'cors.config.ts'), generateCorsConfig());
  console.log(chalk.green(`  ✓ Created CORS configuration`));

  fs.writeFileSync(path.join(sharedPath, 'cookie.config.ts'), generateCookieConfig());
  console.log(chalk.green(`  ✓ Created cookie security configuration`));

  fs.writeFileSync(path.join(sharedPath, 'jwt.security.ts'), generateJwtSecurity());
  console.log(chalk.green(`  ✓ Created JWT security service`));

  fs.writeFileSync(
    path.join(sharedPath, 'security-headers.config.ts'),
    generateSecurityHeadersConfig(),
  );
  console.log(chalk.green(`  ✓ Created security headers configuration`));

  console.log(chalk.bold.green('\n✅ Security patterns ready!\n'));
}

function generateEncryptionService(): string {
  return renderTemplateSync('platform/security/encryption.service.ts.hbs');
}

function generateRbacService(): string {
  return renderTemplateSync('platform/security/rbac.service.ts.hbs');
}

function generateRbacDecorator(): string {
  return renderTemplateSync('platform/security/rbac.decorator.ts.hbs');
}

function generateOwaspMiddleware(): string {
  return renderTemplateSync('platform/security/owasp.middleware.ts.hbs');
}

function generateSecretVault(): string {
  return renderTemplateSync('platform/security/secret-vault.service.ts.hbs');
}

function generateInputSanitizer(): string {
  return renderTemplateSync('platform/security/input-sanitizer.ts.hbs');
}

function generateCorsConfig(): string {
  return renderTemplateSync('platform/security/cors.config.ts.hbs');
}

function generateCookieConfig(): string {
  return renderTemplateSync('platform/security/cookie.config.ts.hbs');
}

function generateJwtSecurity(): string {
  return renderTemplateSync('platform/security/jwt.security.ts.hbs');
}

function generateSecurityHeadersConfig(): string {
  return renderTemplateSync('platform/security/security-headers.config.ts.hbs');
}

function generateSecurityModule(): string {
  return renderTemplateSync('platform/security/security.module.ts.hbs');
}
