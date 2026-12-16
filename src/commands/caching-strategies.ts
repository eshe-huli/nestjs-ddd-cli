/**
 * Advanced Caching Strategies Generator
 * Cache-aside, write-through, invalidation patterns
 */

import * as fs from 'fs';
import * as path from 'path';
import chalk from 'chalk';
import { platformDir } from '../layout/layout';
import { renderTemplateSync, writeOnceSync } from '../generation/render';

export interface CachingOptions {
  path?: string;
}

export async function setupCachingStrategies(
  basePath: string,
  _options: CachingOptions = {},
): Promise<void> {
  console.log(chalk.bold.blue('\n💾 Setting up Advanced Caching Strategies\n'));

  const sharedPath = platformDir(basePath, 'caching');

  if (!fs.existsSync(sharedPath)) {
    fs.mkdirSync(sharedPath, { recursive: true });
  }

  writeOnceSync(path.join(sharedPath, 'cache.service.ts'), generateCacheService());

  writeOnceSync(path.join(sharedPath, 'cache-strategies.ts'), generateCacheStrategies());

  writeOnceSync(path.join(sharedPath, 'cache-invalidation.ts'), generateCacheInvalidation());

  writeOnceSync(path.join(sharedPath, 'cache.decorator.ts'), generateCacheDecorator());

  writeOnceSync(path.join(sharedPath, 'distributed-cache.ts'), generateDistributedCache());

  writeOnceSync(path.join(sharedPath, 'cache.module.ts'), generateCacheModule());

  console.log(chalk.bold.green('\n✅ Caching strategies ready!\n'));
}

function generateCacheService(): string {
  return renderTemplateSync('platform/caching/cache.service.ts.hbs');
}

function generateCacheStrategies(): string {
  return renderTemplateSync('platform/caching/cache-strategies.ts.hbs');
}

function generateCacheInvalidation(): string {
  return renderTemplateSync('platform/caching/cache-invalidation.ts.hbs');
}

function generateCacheDecorator(): string {
  return renderTemplateSync('platform/caching/cache.decorator.ts.hbs');
}

function generateDistributedCache(): string {
  return renderTemplateSync('platform/caching/distributed-cache.ts.hbs');
}

function generateCacheModule(): string {
  return renderTemplateSync('platform/caching/cache.module.ts.hbs');
}
