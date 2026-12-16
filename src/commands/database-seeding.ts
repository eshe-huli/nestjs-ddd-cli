import * as fs from 'fs';
import * as path from 'path';
import chalk from 'chalk';
import { platformDir, projectRoots } from '../layout/layout';
import { toPascalCase, toCamelCase, toKebabCase } from '../utils/naming.utils';
import { renderTemplateSync } from '../generation/render';

export interface DatabaseSeedingOptions {
  module?: string;
  orm?: 'typeorm' | 'prisma' | 'mikro-orm';
  entities?: string[];
}

export async function setupDatabaseSeeding(
  basePath: string,
  options: DatabaseSeedingOptions = {},
): Promise<void> {
  console.log(chalk.bold.blue('\n🌱 Setting up Database Seeding Infrastructure\n'));

  const moduleName = options.module || 'shared';
  const pascalName = toPascalCase(moduleName);
  const camelName = toCamelCase(moduleName);
  const kebabName = toKebabCase(moduleName);
  const orm = options.orm || 'typeorm';
  const entities = options.entities || [moduleName];

  // The runner and fixture factory are platform plumbing; a module's seeders
  // sit in its own infrastructure/persistence/seeders folder.
  const baseDir = platformDir(basePath, 'seeding');
  fs.mkdirSync(baseDir, { recursive: true });
  const seederDir =
    kebabName === 'shared'
      ? baseDir
      : path.join(
          projectRoots(basePath).modules,
          kebabName,
          'infrastructure',
          'persistence',
          'seeders',
        );
  fs.mkdirSync(seederDir, { recursive: true });

  // Seed runner
  const seedRunnerContent = renderTemplateSync('platform/seeding/seed-runner.ts.hbs', {
    choiceText: orm === 'typeorm' ? "import { DataSource, EntityManager } from 'typeorm';" : '',
    choiceText2:
      orm === 'prisma' ? "import { PrismaService } from '../prisma/prisma.service';" : '',
    choiceText3: orm === 'typeorm' ? 'entityManager: EntityManager;' : '',
    choiceText4: orm === 'prisma' ? 'prisma: PrismaService;' : '',
    choiceText5: orm === 'typeorm' ? 'private readonly dataSource: DataSource,' : '',
    choiceText6: orm === 'prisma' ? 'private readonly prisma: PrismaService,' : '',
    choiceText7: orm === 'typeorm' ? 'entityManager: this.dataSource.manager,' : '',
    choiceText8: orm === 'prisma' ? 'prisma: this.prisma,' : '',
  });
  fs.writeFileSync(path.join(baseDir, 'seed-runner.ts'), seedRunnerContent);

  // Fixture factory
  const fixtureFactoryContent = renderTemplateSync('platform/seeding/fixture-factory.ts.hbs', {
    entitiesLines: entities
      .map((entity) => {
        const pascal = toPascalCase(entity);
        const camel = toCamelCase(entity);
        return `
/**
 * ${pascal} factory definition
 */
FixtureFactory.define<{
  id: string;
  name: string;
  email: string;
  createdAt: Date;
  updatedAt: Date;
  isActive: boolean;
}>('${camel}', {
  default: () => ({
    id: faker.string.uuid(),
    name: faker.person.fullName(),
    email: faker.internet.email(),
    createdAt: faker.date.past(),
    updatedAt: faker.date.recent(),
    isActive: true,
  }),
  states: {
    inactive: { isActive: false },
    recent: (base) => ({
      createdAt: faker.date.recent({ days: 7 }),
      updatedAt: new Date(),
    }),
  },
});`;
      })
      .join('\n'),
  });
  fs.writeFileSync(path.join(baseDir, 'fixture-factory.ts'), fixtureFactoryContent);

  // Example seeder
  const exampleSeederContent = renderTemplateSync('platform/seeding/seeder.ts.hbs', {
    choiceText: kebabName === 'shared' ? './seed-runner' : '@platform/seeding/seed-runner',
    choiceText2: kebabName === 'shared' ? './fixture-factory' : '@platform/seeding/fixture-factory',
    pascalName,
    camelName,
  });
  fs.writeFileSync(path.join(seederDir, `${kebabName}.seeder.ts`), exampleSeederContent);

  console.log(chalk.green(`  ✓ Created seed runner`));
  console.log(chalk.green(`  ✓ Created fixture factory`));
  console.log(chalk.green(`  ✓ Created ${kebabName}.seeder.ts`));

  console.log(chalk.bold.green(`\n✅ Database seeding setup complete for ${pascalName}`));
  console.log(chalk.cyan(`Generated files in: ${baseDir}`));
  console.log(chalk.gray('  - seed-runner.ts (Seeder orchestration)'));
  console.log(chalk.gray('  - fixture-factory.ts (Test data generation)'));
  console.log(chalk.gray(`  - ${kebabName}.seeder.ts (Example seeder)`));
}
