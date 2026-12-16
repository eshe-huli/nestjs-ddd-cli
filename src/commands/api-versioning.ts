/**
 * API Versioning & Backward Compatibility Engine
 * Generates versioned APIs with deprecation handling
 */

import * as fs from 'fs';
import * as path from 'path';
import chalk from 'chalk';
import { platformDir } from '../layout/layout';
import { renderTemplateSync, writeOnceSync } from '../generation/render';

export interface ApiVersioningOptions {
  path?: string;
  module?: string;
  strategy?: 'uri' | 'header' | 'query';
  currentVersion?: string;
}

export async function setupApiVersioning(
  basePath: string,
  options: ApiVersioningOptions = {},
): Promise<void> {
  console.log(chalk.bold.blue('\n📦 Setting up API Versioning\n'));

  const sharedPath = platformDir(basePath, 'versioning');

  if (!fs.existsSync(sharedPath)) {
    fs.mkdirSync(sharedPath, { recursive: true });
  }

  // Generate versioning module
  const moduleContent = generateVersioningModule(options);
  writeOnceSync(path.join(sharedPath, 'versioning.module.ts'), moduleContent);

  // Generate version interceptor
  const interceptorContent = generateVersionInterceptor();
  writeOnceSync(path.join(sharedPath, 'version.interceptor.ts'), interceptorContent);

  // Generate deprecation handler
  const deprecationContent = generateDeprecationHandler();
  writeOnceSync(path.join(sharedPath, 'deprecation.handler.ts'), deprecationContent);

  // Generate versioned controller decorator
  const decoratorContent = generateVersionedDecorator();
  writeOnceSync(path.join(sharedPath, 'versioned.decorator.ts'), decoratorContent);

  // Generate DTO migrator
  const migratorContent = generateDtoMigrator();
  writeOnceSync(path.join(sharedPath, 'dto-migrator.ts'), migratorContent);

  // Generate version registry
  const registryContent = generateVersionRegistry();
  writeOnceSync(path.join(sharedPath, 'version.registry.ts'), registryContent);

  console.log(chalk.bold.green('\n✅ API versioning setup complete!\n'));
}

function generateVersioningModule(options: ApiVersioningOptions): string {
  const strategy = options.strategy || 'uri';
  const version = options.currentVersion || '1';

  return renderTemplateSync('platform/versioning/versioning.module.ts.hbs', { strategy, version });
}

function generateVersionInterceptor(): string {
  return renderTemplateSync('platform/versioning/version.interceptor.ts.hbs');
}

function generateDeprecationHandler(): string {
  return renderTemplateSync('platform/versioning/deprecation.handler.ts.hbs');
}

function generateVersionedDecorator(): string {
  return renderTemplateSync('platform/versioning/versioned.decorator.ts.hbs');
}

function generateDtoMigrator(): string {
  return renderTemplateSync('platform/versioning/dto-migrator.ts.hbs');
}

function generateVersionRegistry(): string {
  return renderTemplateSync('platform/versioning/version.registry.ts.hbs');
}

// Helper functions
