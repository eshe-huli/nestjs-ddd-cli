/**
 * Rate Limiting & Throttling Framework Generator
 * Generates comprehensive rate limiting infrastructure
 */

import * as fs from 'fs';
import * as path from 'path';
import chalk from 'chalk';
import { platformDir } from '../layout/layout';
import { renderTemplateSync, writeOnceSync } from '../generation/render';

export interface RateLimitingOptions {
  path?: string;
}

export async function setupRateLimiting(
  basePath: string,
  options: RateLimitingOptions = {},
): Promise<void> {
  console.log(chalk.bold.blue('\n⏱️ Setting up Rate Limiting Framework\n'));

  const sharedPath = platformDir(basePath, 'rate-limiting');

  if (!fs.existsSync(sharedPath)) {
    fs.mkdirSync(sharedPath, { recursive: true });
  }

  // Generate rate limiting module
  const moduleContent = generateRateLimitingModule(options);
  writeOnceSync(path.join(sharedPath, 'rate-limiting.module.ts'), moduleContent);

  // Generate rate limiter service
  const serviceContent = generateRateLimiterService(options);
  writeOnceSync(path.join(sharedPath, 'rate-limiter.service.ts'), serviceContent);

  // Generate rate limit guard
  const guardContent = generateRateLimitGuard();
  writeOnceSync(path.join(sharedPath, 'rate-limit.guard.ts'), guardContent);

  // Generate throttle decorator
  const decoratorContent = generateThrottleDecorator();
  writeOnceSync(path.join(sharedPath, 'throttle.decorator.ts'), decoratorContent);

  // Generate quota manager
  const quotaContent = generateQuotaManager();
  writeOnceSync(path.join(sharedPath, 'quota-manager.ts'), quotaContent);

  // Generate metrics collector
  const metricsContent = generateMetricsCollector();
  writeOnceSync(path.join(sharedPath, 'metrics.collector.ts'), metricsContent);

  console.log(chalk.bold.green('\n✅ Rate limiting framework ready!\n'));
}

function generateRateLimitingModule(_options: RateLimitingOptions): string {
  return renderTemplateSync('platform/rate-limiting/rate-limiting.module.ts.hbs');
}

function generateRateLimiterService(_options: RateLimitingOptions): string {
  return renderTemplateSync('platform/rate-limiting/rate-limiter.service.ts.hbs');
}

function generateRateLimitGuard(): string {
  return renderTemplateSync('platform/rate-limiting/rate-limit.guard.ts.hbs');
}

function generateThrottleDecorator(): string {
  return renderTemplateSync('platform/rate-limiting/throttle.decorator.ts.hbs');
}

function generateQuotaManager(): string {
  return renderTemplateSync('platform/rate-limiting/quota-manager.ts.hbs');
}

function generateMetricsCollector(): string {
  return renderTemplateSync('platform/rate-limiting/metrics.collector.ts.hbs');
}
