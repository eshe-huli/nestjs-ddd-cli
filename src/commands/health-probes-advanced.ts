import * as fs from 'fs';
import * as path from 'path';
import chalk from 'chalk';
import { toPascalCase, toKebabCase } from '../utils/naming.utils';
import { platformDir } from '../layout/layout';
import { renderTemplateSync } from '../generation/render';

export interface HealthProbesOptions {
  module?: string;
  dependencies?: string[];
  includeKubernetes?: boolean;
}

export async function setupHealthProbesAdvanced(
  basePath: string,
  options: HealthProbesOptions = {},
): Promise<void> {
  console.log(chalk.bold.blue('\n🏥 Setting up Advanced Health Probes\n'));

  const moduleName = options.module || 'shared';
  const pascalName = toPascalCase(moduleName);
  const kebabName = toKebabCase(moduleName);
  const dependencies = options.dependencies || ['database', 'redis', 'external-api'];
  const includeKubernetes = options.includeKubernetes !== false;

  const baseDir = platformDir(basePath, 'health');
  fs.mkdirSync(baseDir, { recursive: true });

  // Health indicator registry
  const healthRegistryContent = renderTemplateSync('platform/health/health-indicators.ts.hbs');
  fs.writeFileSync(path.join(baseDir, 'health-indicators.ts'), healthRegistryContent);

  // Health controller with Kubernetes probes
  const healthControllerContent = renderTemplateSync('platform/health/health.controller.ts.hbs');
  fs.writeFileSync(path.join(baseDir, 'health.controller.ts'), healthControllerContent);

  // Graceful shutdown handler
  const gracefulShutdownContent = renderTemplateSync(
    'platform/health/graceful-shutdown.service.ts.hbs',
  );
  fs.writeFileSync(path.join(baseDir, 'graceful-shutdown.service.ts'), gracefulShutdownContent);

  // Kubernetes configuration examples
  if (includeKubernetes) {
    const k8sConfigContent = renderTemplateSync('platform/health/k8s-probes.yaml.hbs', {
      kebabName,
    });
    fs.writeFileSync(path.join(baseDir, 'k8s-probes.yaml'), k8sConfigContent);
  }

  // Health module
  const healthModuleContent = renderTemplateSync('platform/health/health.module.ts.hbs', {
    pascalName,
  });
  fs.writeFileSync(path.join(baseDir, 'health.module.ts'), healthModuleContent);

  console.log(chalk.green(`  ✓ Created health indicators`));
  console.log(chalk.green(`  ✓ Created health controller`));
  console.log(chalk.green(`  ✓ Created graceful shutdown service`));
  console.log(chalk.green(`  ✓ Created health module`));
  if (includeKubernetes) {
    console.log(chalk.green(`  ✓ Created Kubernetes configuration`));
  }

  console.log(chalk.bold.green(`\n✅ Advanced health probes setup complete for ${pascalName}`));
  console.log(chalk.cyan(`Generated files in: ${baseDir}`));
  console.log(chalk.gray('  - health-indicators.ts (Custom health indicators)'));
  console.log(chalk.gray('  - health.controller.ts (K8s probe endpoints)'));
  console.log(chalk.gray('  - graceful-shutdown.service.ts (Graceful shutdown)'));
  console.log(chalk.gray('  - health.module.ts (Health module)'));
  if (includeKubernetes) {
    console.log(chalk.gray('  - k8s-probes.yaml (Kubernetes configuration)'));
  }
}
