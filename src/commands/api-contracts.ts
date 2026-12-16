/**
 * API Contract Testing & Schema Validation Generator
 * Generates contract testing infrastructure
 */

import * as fs from 'fs';
import * as path from 'path';
import chalk from 'chalk';
import { platformDir } from '../layout/layout';
import { renderTemplateSync, writeOnceSync } from '../generation/render';

export interface ApiContractsOptions {
  path?: string;
}

export async function setupApiContracts(
  basePath: string,
  _options: ApiContractsOptions = {},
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
  writeOnceSync(path.join(sharedPath, 'contract.validator.ts'), validatorContent);

  // Generate schema validator
  const schemaContent = generateSchemaValidator();
  writeOnceSync(path.join(sharedPath, 'schema.validator.ts'), schemaContent);

  // Generate consumer test helpers
  const consumerContent = generateConsumerTestHelpers();
  writeOnceSync(path.join(sharedPath, 'consumer-test.helpers.ts'), consumerContent);

  // Generate provider test helpers
  const providerContent = generateProviderTestHelpers();
  writeOnceSync(path.join(sharedPath, 'provider-test.helpers.ts'), providerContent);

  // Generate contract store
  const storeContent = generateContractStore();
  writeOnceSync(path.join(sharedPath, 'contract.store.ts'), storeContent);

  // Generate sample contract test
  const sampleTestContent = generateSampleContractTest();
  writeOnceSync(path.join(testsPath, 'sample.contract.spec.ts'), sampleTestContent);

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
