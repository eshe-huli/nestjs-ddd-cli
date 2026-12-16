/**
 * Aggregate Root & Command Handler Validator Generator
 * Generates comprehensive validators for aggregates
 */

import * as fs from 'fs';
import * as path from 'path';
import chalk from 'chalk';
import { kernelDir } from '../layout/layout';
import { renderTemplateSync } from '../generation/render';

export interface AggregateValidatorOptions {
  path?: string;
  module?: string;
}

export async function setupAggregateValidator(
  basePath: string,
  options: AggregateValidatorOptions = {},
): Promise<void> {
  console.log(chalk.bold.blue('\n✅ Setting up Aggregate Validator Framework\n'));

  // The kernel owns AggregateRoot, Entity and DomainEvent (SHAPE), and transport
  // validates input before a command exists (INTENT): only the rule tools go here.
  const sharedPath = kernelDir(basePath, 'domain', 'validation');

  if (!fs.existsSync(sharedPath)) {
    fs.mkdirSync(sharedPath, { recursive: true });
  }

  // Generate invariant validator
  const invariantContent = generateInvariantValidator();
  fs.writeFileSync(path.join(sharedPath, 'invariant.validator.ts'), invariantContent);
  console.log(chalk.green(`  ✓ Created invariant validator`));

  // Generate state machine
  const stateMachineContent = generateStateMachine();
  fs.writeFileSync(path.join(sharedPath, 'state-machine.ts'), stateMachineContent);
  console.log(chalk.green(`  ✓ Created state machine`));

  // Generate business rules engine
  const rulesContent = generateBusinessRulesEngine();
  fs.writeFileSync(path.join(sharedPath, 'business-rules.ts'), rulesContent);
  console.log(chalk.green(`  ✓ Created business rules engine`));

  console.log(chalk.gray('  Aggregates extend AggregateRoot from src/shared/domain/aggregates.'));
  console.log(chalk.bold.green('\n✅ Aggregate validator framework ready!\n'));
}

function generateInvariantValidator(): string {
  return renderTemplateSync('shared/domain/validation/invariant.validator.ts.hbs');
}

function generateStateMachine(): string {
  return renderTemplateSync('shared/domain/validation/state-machine.ts.hbs');
}

function generateBusinessRulesEngine(): string {
  return renderTemplateSync('shared/domain/validation/business-rules.ts.hbs');
}
