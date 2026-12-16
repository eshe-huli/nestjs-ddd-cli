/**
 * Feature Flags & Toggles Framework Generator
 * Runtime feature management with A/B testing support
 */

import * as fs from 'fs';
import * as path from 'path';
import chalk from 'chalk';
import { platformDir } from '../layout/layout';
import { renderTemplateSync } from '../generation/render';

export interface FeatureFlagsOptions {
  path?: string;
  provider?: 'memory' | 'database' | 'redis' | 'launchdarkly';
}

export async function setupFeatureFlags(
  basePath: string,
  options: FeatureFlagsOptions = {},
): Promise<void> {
  console.log(chalk.bold.blue('\n🚩 Setting up Feature Flags Framework\n'));

  const sharedPath = platformDir(basePath, 'feature-flags');

  if (!fs.existsSync(sharedPath)) {
    fs.mkdirSync(sharedPath, { recursive: true });
  }

  // Generate feature flag service
  fs.writeFileSync(path.join(sharedPath, 'feature-flag.service.ts'), generateFeatureFlagService());
  console.log(chalk.green(`  ✓ Created feature flag service`));

  // Generate feature decorator
  fs.writeFileSync(path.join(sharedPath, 'feature.decorator.ts'), generateFeatureDecorator());
  console.log(chalk.green(`  ✓ Created feature decorator`));

  // Generate feature guard
  fs.writeFileSync(path.join(sharedPath, 'feature.guard.ts'), generateFeatureGuard());
  console.log(chalk.green(`  ✓ Created feature guard`));

  // Generate A/B testing service
  fs.writeFileSync(path.join(sharedPath, 'ab-testing.service.ts'), generateABTestingService());
  console.log(chalk.green(`  ✓ Created A/B testing service`));

  // Generate feature flag entity
  fs.writeFileSync(path.join(sharedPath, 'feature-flag.entity.ts'), generateFeatureFlagEntity());
  console.log(chalk.green(`  ✓ Created feature flag entity`));

  // Generate feature module
  fs.writeFileSync(path.join(sharedPath, 'feature.module.ts'), generateFeatureModule());
  console.log(chalk.green(`  ✓ Created feature module`));

  console.log(chalk.bold.green('\n✅ Feature flags framework ready!\n'));
}

function generateFeatureFlagService(): string {
  return renderTemplateSync('platform/feature-flags/feature-flag.service.ts.hbs');
}

function generateFeatureDecorator(): string {
  return renderTemplateSync('platform/feature-flags/feature.decorator.ts.hbs');
}

function generateFeatureGuard(): string {
  return renderTemplateSync('platform/feature-flags/feature.guard.ts.hbs');
}

function generateABTestingService(): string {
  return renderTemplateSync('platform/feature-flags/ab-testing.service.ts.hbs');
}

function generateFeatureFlagEntity(): string {
  return renderTemplateSync('platform/feature-flags/feature-flag.entity.ts.hbs');
}

function generateFeatureModule(): string {
  return renderTemplateSync('platform/feature-flags/feature.module.ts.hbs');
}
