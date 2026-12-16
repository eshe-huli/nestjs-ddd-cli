import * as fs from 'fs';
import * as path from 'path';
import chalk from 'chalk';
import { toPascalCase, toCamelCase, toKebabCase } from '../utils/naming.utils';
import { platformDir } from '../layout/layout';
import { renderTemplateSync } from '../generation/render';

export interface MetricsPrometheusOptions {
  module?: string;
  customMetrics?: string[];
  includeDefaultMetrics?: boolean;
}

export async function setupMetricsPrometheus(
  basePath: string,
  options: MetricsPrometheusOptions = {},
): Promise<void> {
  console.log(chalk.bold.blue('\n📊 Setting up Prometheus Metrics\n'));

  const moduleName = options.module || 'shared';
  const pascalName = toPascalCase(moduleName);
  const camelName = toCamelCase(moduleName);
  const kebabName = toKebabCase(moduleName);
  const customMetrics = options.customMetrics || [];
  const includeDefaultMetrics = options.includeDefaultMetrics !== false;

  const baseDir = platformDir(basePath, 'metrics');
  fs.mkdirSync(baseDir, { recursive: true });

  // Metrics registry
  const metricsRegistryContent = renderTemplateSync('platform/metrics/metrics-registry.ts.hbs', {
    kebabName,
    includeDefaultMetricsText: includeDefaultMetrics
      ? `// Collect default Node.js metrics
    collectDefaultMetrics({
      register: this.registry,
      prefix: '${camelName}_',
      gcDurationBuckets: [0.001, 0.01, 0.1, 1, 2, 5],
    });`
      : '// Default metrics disabled',
  });
  fs.writeFileSync(path.join(baseDir, 'metrics-registry.ts'), metricsRegistryContent);

  // HTTP metrics interceptor
  const httpMetricsContent = renderTemplateSync('platform/metrics/http-metrics.interceptor.ts.hbs');
  fs.writeFileSync(path.join(baseDir, 'http-metrics.interceptor.ts'), httpMetricsContent);

  // Business metrics service
  const businessMetricsContent = renderTemplateSync('platform/metrics/metrics.service.ts.hbs', {
    pascalName,
    camelName,
  });
  fs.writeFileSync(path.join(baseDir, `${kebabName}-metrics.service.ts`), businessMetricsContent);

  // Metrics controller
  const metricsControllerContent = renderTemplateSync('platform/metrics/metrics.controller.ts.hbs');
  fs.writeFileSync(path.join(baseDir, 'metrics.controller.ts'), metricsControllerContent);

  // Metrics decorator
  const metricsDecoratorContent = renderTemplateSync('platform/metrics/metrics.decorator.ts.hbs');
  fs.writeFileSync(path.join(baseDir, 'metrics.decorator.ts'), metricsDecoratorContent);

  // Metrics module
  const metricsModuleContent = renderTemplateSync('platform/metrics/metrics.module.ts.hbs', {
    pascalName,
    kebabName,
  });
  fs.writeFileSync(path.join(baseDir, 'metrics.module.ts'), metricsModuleContent);

  // Grafana dashboard JSON
  const grafanaDashboardContent = renderTemplateSync(
    'platform/metrics/grafana-dashboard.json.hbs',
    { pascalName, kebabName, camelName },
  );
  fs.writeFileSync(path.join(baseDir, 'grafana-dashboard.json'), grafanaDashboardContent);

  console.log(chalk.green(`  ✓ Created metrics registry`));
  console.log(chalk.green(`  ✓ Created HTTP metrics interceptor`));
  console.log(chalk.green(`  ✓ Created ${kebabName}-metrics.service.ts`));
  console.log(chalk.green(`  ✓ Created metrics controller`));
  console.log(chalk.green(`  ✓ Created metrics decorator`));
  console.log(chalk.green(`  ✓ Created metrics module`));
  console.log(chalk.green(`  ✓ Created Grafana dashboard`));

  console.log(chalk.bold.green(`\n✅ Prometheus metrics setup complete for ${pascalName}`));
  console.log(chalk.cyan(`Generated files in: ${baseDir}`));
  console.log(chalk.gray('  - metrics-registry.ts (Prometheus registry)'));
  console.log(chalk.gray('  - http-metrics.interceptor.ts (HTTP metrics)'));
  console.log(chalk.gray(`  - ${kebabName}-metrics.service.ts (Business metrics)`));
  console.log(chalk.gray('  - metrics.controller.ts (/metrics endpoint)'));
  console.log(chalk.gray('  - metrics.decorator.ts (Metrics decorators)'));
  console.log(chalk.gray('  - metrics.module.ts (Module definition)'));
  console.log(chalk.gray('  - grafana-dashboard.json (Grafana dashboard)'));
}
