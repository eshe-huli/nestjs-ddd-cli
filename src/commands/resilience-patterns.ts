/**
 * Circuit Breaker & Resilience Patterns Generator
 * Implements retry logic, timeout handling, and fallback strategies
 */

import * as fs from 'fs';
import * as path from 'path';
import chalk from 'chalk';
import { platformDir } from '../layout/layout';
import { renderTemplateSync, writeOnceSync } from '../generation/render';

export interface ResilienceOptions {
  path?: string;
}

export async function setupResiliencePatterns(
  basePath: string,
  _options: ResilienceOptions = {},
): Promise<void> {
  console.log(chalk.bold.blue('\n🛡️ Setting up Resilience Patterns\n'));

  const sharedPath = platformDir(basePath, 'resilience');

  if (!fs.existsSync(sharedPath)) {
    fs.mkdirSync(sharedPath, { recursive: true });
  }

  // Generate circuit breaker
  writeOnceSync(path.join(sharedPath, 'circuit-breaker.ts'), generateCircuitBreaker());

  // Generate retry strategy
  writeOnceSync(path.join(sharedPath, 'retry.strategy.ts'), generateRetryStrategy());

  // Generate timeout handler
  writeOnceSync(path.join(sharedPath, 'timeout.handler.ts'), generateTimeoutHandler());

  // Generate fallback decorator
  writeOnceSync(path.join(sharedPath, 'fallback.decorator.ts'), generateFallbackDecorator());

  // Generate bulkhead pattern
  writeOnceSync(path.join(sharedPath, 'bulkhead.ts'), generateBulkhead());

  // Generate resilience module
  writeOnceSync(path.join(sharedPath, 'resilience.module.ts'), generateResilienceModule());

  // Generate resilience decorators
  writeOnceSync(path.join(sharedPath, 'resilience.decorators.ts'), generateResilienceDecorators());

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
