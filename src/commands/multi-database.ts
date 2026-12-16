import * as fs from 'fs';
import * as path from 'path';
import chalk from 'chalk';
import { platformDir } from '../layout/layout';
import { ensureDir, writeFile } from '../utils/file.utils';
import { renderTemplateSync } from '../generation/render';

export interface MultiDatabaseOptions {
  path?: string;
  databases?: string[];
}

interface DatabaseConfig {
  name: string;
  type: 'postgres' | 'mysql' | 'mongodb' | 'sqlite';
  connectionName: string;
  entities: string[];
}

export async function setupMultiDatabase(
  basePath: string,
  options: MultiDatabaseOptions = {},
): Promise<void> {
  console.log(chalk.bold.blue('\n🗄️  Setting up Multi-Database Support\n'));

  const dbPath = platformDir(basePath, 'database', 'multi-database');

  await ensureDir(dbPath);
  await ensureDir(path.join(dbPath, 'connections'));
  await ensureDir(path.join(dbPath, 'repositories'));

  // Database configuration types
  const typesContent = renderTemplateSync('platform/database/multi-database/database.types.ts.hbs');
  await writeFile(path.join(dbPath, 'database.types.ts'), typesContent);
  console.log(chalk.green('  ✓ Database types'));

  // Connection manager
  const connectionManagerContent = renderTemplateSync(
    'platform/database/multi-database/connections/connection-manager.ts.hbs',
  );
  await writeFile(path.join(dbPath, 'connections/connection-manager.ts'), connectionManagerContent);
  console.log(chalk.green('  ✓ Connection manager'));

  // Multi-database repository base
  const multiRepoContent = renderTemplateSync(
    'platform/database/multi-database/repositories/multi-database.repository.ts.hbs',
  );
  await writeFile(path.join(dbPath, 'repositories/multi-database.repository.ts'), multiRepoContent);
  console.log(chalk.green('  ✓ Multi-database repository base'));

  // Database decorator
  const decoratorContent = renderTemplateSync('platform/database/multi-database/decorators.ts.hbs');
  await writeFile(path.join(dbPath, 'decorators.ts'), decoratorContent);
  console.log(chalk.green('  ✓ Database decorators'));

  // Database module
  const moduleContent = renderTemplateSync(
    'platform/database/multi-database/multi-database.module.ts.hbs',
  );
  await writeFile(path.join(dbPath, 'multi-database.module.ts'), moduleContent);
  console.log(chalk.green('  ✓ Multi-database module'));

  // Index exports
  await writeFile(
    path.join(dbPath, 'index.ts'),
    renderTemplateSync('platform/database/multi-database/index.ts.hbs'),
  );

  await writeFile(
    path.join(dbPath, 'connections/index.ts'),
    `export * from './connection-manager';
`,
  );

  await writeFile(
    path.join(dbPath, 'repositories/index.ts'),
    `export * from './multi-database.repository';
`,
  );

  console.log(chalk.green('\n✅ Multi-database support configured!'));
  console.log(chalk.gray('\nUsage example:'));
  console.log(
    chalk.cyan(`
  // In app.module.ts
  MultiDatabaseModule.forRoot({
    default: 'primary',
    connections: {
      primary: { type: 'postgres', host: 'localhost', ... },
      analytics: { type: 'mysql', host: 'analytics-db', ... },
      cache: { type: 'mongodb', url: 'mongodb://...', ... },
    },
  })
  `),
  );
}
