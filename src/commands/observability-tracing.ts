/**
 * Distributed Tracing & Observability Generator
 * OpenTelemetry integration for microservices
 */

import * as fs from 'fs';
import * as path from 'path';
import chalk from 'chalk';
import { platformDir } from '../layout/layout';
import { renderTemplateSync } from '../generation/render';

export interface ObservabilityOptions {
  path?: string;
  provider?: 'jaeger' | 'zipkin' | 'datadog' | 'otlp';
  serviceName?: string;
}

export async function setupObservability(
  basePath: string,
  options: ObservabilityOptions = {},
): Promise<void> {
  console.log(chalk.bold.blue('\n📊 Setting up Observability & Tracing\n'));

  const sharedPath = platformDir(basePath, 'observability');

  if (!fs.existsSync(sharedPath)) {
    fs.mkdirSync(sharedPath, { recursive: true });
  }

  // Generate tracing setup
  fs.writeFileSync(path.join(sharedPath, 'tracing.setup.ts'), generateTracingSetup(options));
  console.log(chalk.green(`  ✓ Created tracing setup`));

  // Generate span decorator
  fs.writeFileSync(path.join(sharedPath, 'span.decorator.ts'), generateSpanDecorator());
  console.log(chalk.green(`  ✓ Created span decorator`));

  // Generate trace interceptor
  fs.writeFileSync(path.join(sharedPath, 'trace.interceptor.ts'), generateTraceInterceptor());
  console.log(chalk.green(`  ✓ Created trace interceptor`));

  // Generate context propagation
  fs.writeFileSync(path.join(sharedPath, 'trace-context.ts'), generateTraceContext());
  console.log(chalk.green(`  ✓ Created trace context`));

  // Generate metrics collector
  fs.writeFileSync(path.join(sharedPath, 'metrics.ts'), generateMetrics());
  console.log(chalk.green(`  ✓ Created metrics`));

  // Generate observability module
  fs.writeFileSync(path.join(sharedPath, 'observability.module.ts'), generateObservabilityModule());
  console.log(chalk.green(`  ✓ Created observability module`));

  console.log(chalk.bold.green('\n✅ Observability & tracing ready!\n'));
}

function generateTracingSetup(options: ObservabilityOptions): string {
  const provider = options.provider || 'otlp';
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
