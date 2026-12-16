/**
 * Audit Logging & Compliance Framework Generator
 * Generates comprehensive audit trail infrastructure
 */

import * as fs from 'fs';
import * as path from 'path';
import chalk from 'chalk';
import { platformDir } from '../layout/layout';
import { renderTemplateSync, writeOnceSync } from '../generation/render';

export interface AuditLoggingOptions {
  path?: string;
}

export async function setupAuditLogging(
  basePath: string,
  options: AuditLoggingOptions = {},
): Promise<void> {
  console.log(chalk.bold.blue('\n📝 Setting up Audit Logging Framework\n'));

  const sharedPath = platformDir(basePath, 'audit');

  if (!fs.existsSync(sharedPath)) {
    fs.mkdirSync(sharedPath, { recursive: true });
  }

  // Generate audit module
  const moduleContent = generateAuditModule();
  writeOnceSync(path.join(sharedPath, 'audit.module.ts'), moduleContent);

  // Generate audit service
  const serviceContent = generateAuditService(options);
  writeOnceSync(path.join(sharedPath, 'audit.service.ts'), serviceContent);

  // Generate audit interceptor
  const interceptorContent = generateAuditInterceptor();
  writeOnceSync(path.join(sharedPath, 'audit.interceptor.ts'), interceptorContent);

  // Generate audit entity
  const entityContent = generateAuditEntity();
  writeOnceSync(path.join(sharedPath, 'audit-log.entity.ts'), entityContent);

  // Generate audit decorators
  const decoratorContent = generateAuditDecorators();
  writeOnceSync(path.join(sharedPath, 'audit.decorators.ts'), decoratorContent);

  // Generate compliance reporter
  const reporterContent = generateComplianceReporter();
  writeOnceSync(path.join(sharedPath, 'compliance.reporter.ts'), reporterContent);

  console.log(chalk.bold.green('\n✅ Audit logging framework ready!\n'));
}

function generateAuditModule(): string {
  return renderTemplateSync('platform/audit/audit.module.ts.hbs');
}

function generateAuditService(_options: AuditLoggingOptions): string {
  return renderTemplateSync('platform/audit/audit.service.ts.hbs');
}

function generateAuditInterceptor(): string {
  return renderTemplateSync('platform/audit/audit.interceptor.ts.hbs');
}

function generateAuditEntity(): string {
  return renderTemplateSync('platform/audit/audit-log.entity.ts.hbs');
}

function generateAuditDecorators(): string {
  return renderTemplateSync('platform/audit/audit.decorators.ts.hbs');
}

function generateComplianceReporter(): string {
  return renderTemplateSync('platform/audit/compliance.reporter.ts.hbs');
}
