/**
 * Query & Filter DSL (Specification Pattern)
 * Provides standardized filtering, sorting, and search capabilities
 */

import * as path from 'path';
import chalk from 'chalk';
import { platformDir } from '../layout/layout';
import { ensureDir, writeFile } from '../utils/file.utils';
import { renderTemplateSync } from '../generation/render';

export interface FilterDSLOptions {
  path?: string;
  module?: string;
  entity?: string;
}

export async function generateFilterDSL(
  basePath: string,
  options: FilterDSLOptions = {},
): Promise<void> {
  console.log(chalk.bold.blue('\n🔍 Generating Filter DSL System\n'));

  const filtersPath = platformDir(basePath, 'filtering');

  await ensureDir(filtersPath);

  // Generate base filter types
  await generateBaseFilterTypes(filtersPath);

  // Generate filter builder
  await generateFilterBuilder(filtersPath);

  // Generate specification pattern
  await generateSpecificationPattern(filtersPath);

  // Generate TypeORM filter adapter
  await generateTypeORMAdapter(filtersPath);

  // Generate Prisma filter adapter
  await generatePrismaAdapter(filtersPath);

  // Generate filter DTO templates
  await generateFilterDTOTemplates(filtersPath);

  // Generate index
  await writeFile(
    path.join(filtersPath, 'index.ts'),
    renderTemplateSync('platform/filtering/index.ts.hbs'),
  );

  console.log(chalk.green('\n✅ Filter DSL system generated!'));
}

async function generateBaseFilterTypes(filtersPath: string): Promise<void> {
  const content = renderTemplateSync('platform/filtering/filter.types.ts.hbs');

  await writeFile(path.join(filtersPath, 'filter.types.ts'), content);
  console.log(chalk.green('  ✓ Filter types'));
}

async function generateFilterBuilder(filtersPath: string): Promise<void> {
  const content = renderTemplateSync('platform/filtering/filter.builder.ts.hbs');

  await writeFile(path.join(filtersPath, 'filter.builder.ts'), content);
  console.log(chalk.green('  ✓ Filter builder'));
}

async function generateSpecificationPattern(filtersPath: string): Promise<void> {
  const content = renderTemplateSync('platform/filtering/specification.ts.hbs');

  await writeFile(path.join(filtersPath, 'specification.ts'), content);
  console.log(chalk.green('  ✓ Specification pattern'));
}

async function generateTypeORMAdapter(filtersPath: string): Promise<void> {
  const content = renderTemplateSync('platform/filtering/typeorm.adapter.ts.hbs');

  await writeFile(path.join(filtersPath, 'typeorm.adapter.ts'), content);
  console.log(chalk.green('  ✓ TypeORM adapter'));
}

async function generatePrismaAdapter(filtersPath: string): Promise<void> {
  const content = renderTemplateSync('platform/filtering/prisma.adapter.ts.hbs');

  await writeFile(path.join(filtersPath, 'prisma.adapter.ts'), content);
  console.log(chalk.green('  ✓ Prisma adapter'));
}

async function generateFilterDTOTemplates(filtersPath: string): Promise<void> {
  const content = renderTemplateSync('platform/filtering/filter.dto.ts.hbs');

  await writeFile(path.join(filtersPath, 'filter.dto.ts'), content);
  console.log(chalk.green('  ✓ Filter DTOs'));
}
