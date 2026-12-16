/**
 * Circuit Breaker & Resilience Patterns Generator
 * Implements retry logic, timeout handling, and fallback strategies
 */

import * as fs from 'fs';
import * as path from 'path';
import chalk from 'chalk';
import { platformDir } from '../layout/layout';
import { renderTemplateSync } from '../generation/render';

export interface ResilienceOptions {
  path?: string;
  includeCircuitBreaker?: boolean;
  includeRetry?: boolean;
  includeTimeout?: boolean;
  includeFallback?: boolean;
  includeBulkhead?: boolean;
}

export async function setupResiliencePatterns(
  basePath: string,
  options: ResilienceOptions = {},
): Promise<void> {
  console.log(chalk.bold.blue('\n🛡️ Setting up Resilience Patterns\n'));

  const sharedPath = platformDir(basePath, 'resilience');

  if (!fs.existsSync(sharedPath)) {
    fs.mkdirSync(sharedPath, { recursive: true });
  }

  // Generate circuit breaker
  fs.writeFileSync(path.join(sharedPath, 'circuit-breaker.ts'), generateCircuitBreaker());
  console.log(chalk.green(`  ✓ Created circuit breaker`));

  // Generate retry strategy
  fs.writeFileSync(path.join(sharedPath, 'retry.strategy.ts'), generateRetryStrategy());
  console.log(chalk.green(`  ✓ Created retry strategy`));

  // Generate timeout handler
  fs.writeFileSync(path.join(sharedPath, 'timeout.handler.ts'), generateTimeoutHandler());
  console.log(chalk.green(`  ✓ Created timeout handler`));

  // Generate fallback decorator
  fs.writeFileSync(path.join(sharedPath, 'fallback.decorator.ts'), generateFallbackDecorator());
  console.log(chalk.green(`  ✓ Created fallback decorator`));

  // Generate bulkhead pattern
  fs.writeFileSync(path.join(sharedPath, 'bulkhead.ts'), generateBulkhead());
  console.log(chalk.green(`  ✓ Created bulkhead pattern`));

  // Generate resilience module
  fs.writeFileSync(path.join(sharedPath, 'resilience.module.ts'), generateResilienceModule());
  console.log(chalk.green(`  ✓ Created resilience module`));

  // Generate resilience decorators
  fs.writeFileSync(
    path.join(sharedPath, 'resilience.decorators.ts'),
    generateResilienceDecorators(),
  );
  console.log(chalk.green(`  ✓ Created resilience decorators`));

  console.log(chalk.bold.green('\n✅ Resilience patterns ready!\n'));
}

function generateCircuitBreaker(): string {
  return renderTemplateSync('platform/resilience/circuit-breaker.ts.hbs');
}

function generateRetryStrategy(): string {
  return renderTemplateSync('platform/resilience/retry.strategy.ts.hbs');
}

function generateTimeoutHandler(): string {
  return renderTemplateSync('platform/resilience/timeout.handler.ts.hbs');
}

function generateFallbackDecorator(): string {
  return renderTemplateSync('platform/resilience/fallback.decorator.ts.hbs');
}

function generateBulkhead(): string {
  return renderTemplateSync('platform/resilience/bulkhead.ts.hbs');
}

function generateResilienceModule(): string {
  return renderTemplateSync('platform/resilience/resilience.module.ts.hbs');
}

function generateResilienceDecorators(): string {
  return renderTemplateSync('platform/resilience/resilience.decorators.ts.hbs');
}
