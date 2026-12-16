/**
 * API Contract Testing & Schema Validation Generator
 * Generates contract testing infrastructure
 */

import * as fs from 'fs';
import * as path from 'path';
import chalk from 'chalk';
import { platformDir } from '../layout/layout';
import { renderTemplateSync } from '../generation/render';

export interface ApiContractsOptions {
  path?: string;
  format?: 'openapi' | 'asyncapi';
}

export async function setupApiContracts(
  basePath: string,
  options: ApiContractsOptions = {},
): Promise<void> {
  console.log(chalk.bold.blue('\n📜 Setting up API Contract Testing Framework\n'));

  const sharedPath = platformDir(basePath, 'contracts');
  const testsPath = path.join(basePath, 'test/contracts');

  for (const dir of [sharedPath, testsPath]) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  // Generate contract validator
  const validatorContent = generateContractValidator();
  fs.writeFileSync(path.join(sharedPath, 'contract.validator.ts'), validatorContent);
  console.log(chalk.green(`  ✓ Created contract validator`));

  // Generate schema validator
  const schemaContent = generateSchemaValidator();
  fs.writeFileSync(path.join(sharedPath, 'schema.validator.ts'), schemaContent);
  console.log(chalk.green(`  ✓ Created schema validator`));

  // Generate consumer test helpers
  const consumerContent = generateConsumerTestHelpers();
  fs.writeFileSync(path.join(sharedPath, 'consumer-test.helpers.ts'), consumerContent);
  console.log(chalk.green(`  ✓ Created consumer test helpers`));

  // Generate provider test helpers
  const providerContent = generateProviderTestHelpers();
  fs.writeFileSync(path.join(sharedPath, 'provider-test.helpers.ts'), providerContent);
  console.log(chalk.green(`  ✓ Created provider test helpers`));

  // Generate contract store
  const storeContent = generateContractStore();
  fs.writeFileSync(path.join(sharedPath, 'contract.store.ts'), storeContent);
  console.log(chalk.green(`  ✓ Created contract store`));

  // Generate sample contract test
  const sampleTestContent = generateSampleContractTest();
  fs.writeFileSync(path.join(testsPath, 'sample.contract.spec.ts'), sampleTestContent);
  console.log(chalk.green(`  ✓ Created sample contract test`));

  console.log(chalk.bold.green('\n✅ API contract testing framework ready!\n'));
}

function generateContractValidator(): string {
  return renderTemplateSync('platform/contracts/contract.validator.ts.hbs');
}

function generateSchemaValidator(): string {
  return renderTemplateSync('platform/contracts/schema.validator.ts.hbs');
}

function generateConsumerTestHelpers(): string {
  return renderTemplateSync('platform/contracts/consumer-test.helpers.ts.hbs');
}

function generateProviderTestHelpers(): string {
  return renderTemplateSync('platform/contracts/provider-test.helpers.ts.hbs');
}

function generateContractStore(): string {
  return renderTemplateSync('platform/contracts/contract.store.ts.hbs');
}

function generateSampleContractTest(): string {
  return renderTemplateSync('platform/contracts/sample.contract.spec.ts.hbs');
}
