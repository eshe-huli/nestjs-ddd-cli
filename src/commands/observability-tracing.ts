/**
 * Distributed Tracing & Observability Generator
 * OpenTelemetry integration for microservices
 */

import * as fs from 'fs';
import * as path from 'path';
import chalk from 'chalk';
import { platformDir } from '../layout/layout';
import { renderTemplateSync, writeOnceSync } from '../generation/render';

export interface ObservabilityOptions {
  path?: string;
  serviceName?: string;
}

export async function setupObservability(
  basePath: string,
  options: ObservabilityOptions = {},
): Promise<void> {
  console.log(chalk.bold.blue('\n📊 Setting up Observability & Tracing\n'));

  // 4.0 wrote tracing straight into src/platform/observability; a project that has it keeps it there.
  const earlier = platformDir(basePath, 'observability');
  const sharedPath = fs.existsSync(path.join(earlier, 'tracing.setup.ts'))
    ? earlier
    : platformDir(basePath, 'observability', 'tracing');

  if (!fs.existsSync(sharedPath)) {
    fs.mkdirSync(sharedPath, { recursive: true });
  }

  // Generate tracing setup
  writeOnceSync(path.join(sharedPath, 'tracing.setup.ts'), generateTracingSetup(options));

  // Generate span decorator
  writeOnceSync(path.join(sharedPath, 'span.decorator.ts'), generateSpanDecorator());

  // Generate trace interceptor
  writeOnceSync(path.join(sharedPath, 'trace.interceptor.ts'), generateTraceInterceptor());

  // Generate context propagation
  writeOnceSync(path.join(sharedPath, 'trace-context.ts'), generateTraceContext());

  // Generate metrics collector
  writeOnceSync(path.join(sharedPath, 'metrics.ts'), generateMetrics());

  // Generate observability module
  writeOnceSync(path.join(sharedPath, 'observability.module.ts'), generateObservabilityModule());

  console.log(chalk.bold.green('\n✅ Observability & tracing ready!\n'));
}

function generateTracingSetup(options: ObservabilityOptions): string {
  const serviceName = options.serviceName || 'my-service';

  return renderTemplateSync('platform/observability/tracing.setup.ts.hbs', { serviceName });
}

function generateSpanDecorator(): string {
  return renderTemplateSync('platform/observability/span.decorator.ts.hbs');
}

function generateTraceInterceptor(): string {
  return renderTemplateSync('platform/observability/trace.interceptor.ts.hbs');
}

function generateTraceContext(): string {
  return renderTemplateSync('platform/observability/trace-context.ts.hbs');
}

function generateMetrics(): string {
  return renderTemplateSync('platform/observability/metrics.ts.hbs');
}

function generateObservabilityModule(): string {
  return renderTemplateSync('platform/observability/observability.module.ts.hbs');
}
