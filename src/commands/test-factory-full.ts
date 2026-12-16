/**
 * Enhanced Test Fixtures & Factories
 * Complete test infrastructure generation
 */

import * as fs from 'fs';
import * as path from 'path';
import chalk from 'chalk';
import { ensureDir, writeFile } from '../utils/file.utils';
import { testSupportDir } from '../layout/layout';
import { renderTemplateSync } from '../generation/render';

export interface TestInfrastructureOptions {
  path?: string;
  orm?: 'typeorm' | 'prisma';
}

export async function setupTestInfrastructure(
  basePath: string,
  options: TestInfrastructureOptions = {},
): Promise<void> {
  console.log(chalk.bold.blue('\n🧪 Setting up Test Infrastructure\n'));

  const testPath = testSupportDir(basePath);
  await ensureDir(testPath);
  await ensureDir(path.join(testPath, 'factories'));
  await ensureDir(path.join(testPath, 'fixtures'));
  await ensureDir(path.join(testPath, 'mocks'));
  await ensureDir(path.join(testPath, 'utils'));

  // Generate base factory
  await generateBaseFactory(testPath);

  // Generate factory builder
  await generateFactoryBuilder(testPath);

  // Generate fixture loader
  await generateFixtureLoader(testPath);

  // Generate mock repository
  await generateMockRepository(testPath);

  // Generate database seeder
  await generateDatabaseSeeder(testPath, options);

  // Generate test module builder
  await generateTestModuleBuilder(testPath);

  // Generate test utils
  await generateTestUtils(testPath);

  // Generate sample factories
  await generateSampleFactories(testPath);

  // Generate index
  await writeFile(path.join(testPath, 'index.ts'), renderTemplateSync('test/support/index.ts.hbs'));

  console.log(chalk.green('\n✅ Test Infrastructure set up!'));
}

async function generateBaseFactory(testPath: string): Promise<void> {
  const content = renderTemplateSync('test/support/factories/base.factory.ts.hbs');

  await writeFile(path.join(testPath, 'factories/base.factory.ts'), content);
  console.log(chalk.green('  ✓ Base factory'));
}

async function generateFactoryBuilder(testPath: string): Promise<void> {
  const content = renderTemplateSync('test/support/factories/factory.builder.ts.hbs');

  await writeFile(path.join(testPath, 'factories/factory.builder.ts'), content);
  console.log(chalk.green('  ✓ Factory builder'));
}

async function generateFixtureLoader(testPath: string): Promise<void> {
  const content = renderTemplateSync('test/support/fixtures/fixture.loader.ts.hbs');

  await writeFile(path.join(testPath, 'fixtures/fixture.loader.ts'), content);
  console.log(chalk.green('  ✓ Fixture loader'));
}

async function generateMockRepository(testPath: string): Promise<void> {
  const content = renderTemplateSync('test/support/mocks/mock.repository.ts.hbs');

  await writeFile(path.join(testPath, 'mocks/mock.repository.ts'), content);
  console.log(chalk.green('  ✓ Mock repository'));
}

async function generateDatabaseSeeder(
  testPath: string,
  options: TestInfrastructureOptions,
): Promise<void> {
  const content = renderTemplateSync('test/support/utils/database.seeder.ts.hbs');

  await writeFile(path.join(testPath, 'utils/database.seeder.ts'), content);
  console.log(chalk.green('  ✓ Database seeder'));
}

async function generateTestModuleBuilder(testPath: string): Promise<void> {
  const content = renderTemplateSync('test/support/utils/test-module.builder.ts.hbs');

  await writeFile(path.join(testPath, 'utils/test-module.builder.ts'), content);
  console.log(chalk.green('  ✓ Test module builder'));
}

async function generateTestUtils(testPath: string): Promise<void> {
  const content = renderTemplateSync('test/support/utils/test.utils.ts.hbs');

  await writeFile(path.join(testPath, 'utils/test.utils.ts'), content);
  console.log(chalk.green('  ✓ Test utilities'));
}

async function generateSampleFactories(testPath: string): Promise<void> {
  const content = renderTemplateSync('test/support/factories/examples.ts.hbs');

  await writeFile(path.join(testPath, 'factories/examples.ts'), content);
  console.log(chalk.green('  ✓ Sample factories'));
}
