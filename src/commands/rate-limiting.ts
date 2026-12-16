/**
 * Rate Limiting & Throttling Framework Generator
 * Generates comprehensive rate limiting infrastructure
 */

import * as fs from 'fs';
import * as path from 'path';
import chalk from 'chalk';
import { platformDir } from '../layout/layout';
import { renderTemplateSync } from '../generation/render';

export interface RateLimitingOptions {
  path?: string;
  strategy?: 'token-bucket' | 'sliding-window' | 'fixed-window';
  storage?: 'memory' | 'redis';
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
  fs.writeFileSync(path.join(sharedPath, 'rate-limiting.module.ts'), moduleContent);
  console.log(chalk.green(`  ✓ Created rate limiting module`));

  // Generate rate limiter service
  const serviceContent = generateRateLimiterService(options);
  fs.writeFileSync(path.join(sharedPath, 'rate-limiter.service.ts'), serviceContent);
  console.log(chalk.green(`  ✓ Created rate limiter service`));

  // Generate rate limit guard
  const guardContent = generateRateLimitGuard();
  fs.writeFileSync(path.join(sharedPath, 'rate-limit.guard.ts'), guardContent);
  console.log(chalk.green(`  ✓ Created rate limit guard`));

  // Generate throttle decorator
  const decoratorContent = generateThrottleDecorator();
  fs.writeFileSync(path.join(sharedPath, 'throttle.decorator.ts'), decoratorContent);
  console.log(chalk.green(`  ✓ Created throttle decorator`));

  // Generate quota manager
  const quotaContent = generateQuotaManager();
  fs.writeFileSync(path.join(sharedPath, 'quota-manager.ts'), quotaContent);
  console.log(chalk.green(`  ✓ Created quota manager`));

  // Generate metrics collector
  const metricsContent = generateMetricsCollector();
  fs.writeFileSync(path.join(sharedPath, 'metrics.collector.ts'), metricsContent);
  console.log(chalk.green(`  ✓ Created metrics collector`));

  console.log(chalk.bold.green('\n✅ Rate limiting framework ready!\n'));
}

function generateRateLimitingModule(options: RateLimitingOptions): string {
  return renderTemplateSync('platform/rate-limiting/rate-limiting.module.ts.hbs');
}

function generateRateLimiterService(options: RateLimitingOptions): string {
  const strategy = options.strategy || 'sliding-window';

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
