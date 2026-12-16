import * as fs from 'fs';
import * as path from 'path';
import chalk from 'chalk';
import { toPascalCase, toCamelCase, toKebabCase } from '../utils/naming.utils';
import { platformDir } from '../layout/layout';
import { renderTemplateSync } from '../generation/render';

export interface DbOptimizationOptions {
  module?: string;
  orm?: 'typeorm' | 'prisma' | 'mikro-orm';
  includeDataLoader?: boolean;
  includeQueryAnalyzer?: boolean;
}

export async function setupDbOptimization(
  basePath: string,
  options: DbOptimizationOptions = {},
): Promise<void> {
  console.log(chalk.bold.blue('\n🗄️ Setting up Database Optimization\n'));

  const moduleName = options.module || 'shared';
  const pascalName = toPascalCase(moduleName);
  const camelName = toCamelCase(moduleName);
  const kebabName = toKebabCase(moduleName);
  const orm = options.orm || 'typeorm';
  const includeDataLoader = options.includeDataLoader !== false;
  const includeQueryAnalyzer = options.includeQueryAnalyzer !== false;

  const baseDir = platformDir(basePath, 'database', 'optimization');
  fs.mkdirSync(baseDir, { recursive: true });

  // DataLoader for N+1 prevention
  if (includeDataLoader) {
    const dataLoaderContent = renderTemplateSync(
      'platform/database/optimization/data-loader.ts.hbs',
      { pascalName, camelName },
    );
    fs.writeFileSync(path.join(baseDir, 'data-loader.ts'), dataLoaderContent);
  }

  // Query Analyzer
  if (includeQueryAnalyzer) {
    const queryAnalyzerContent = renderTemplateSync(
      'platform/database/optimization/query-analyzer.ts.hbs',
      {
        choiceText: orm === 'typeorm' ? "import { DataSource, QueryRunner } from 'typeorm';" : '',
        choiceText2: orm === 'typeorm' ? '    private readonly dataSource: DataSource,' : '',
        choiceText3:
          orm === 'typeorm'
            ? `
  /**
   * Analyze query with EXPLAIN
   */
  async explainQuery(query: string): Promise<ExplainResult | null> {
    try {
      const result = await this.dataSource.query(\`EXPLAIN \${query}\`);
      if (result && result.length > 0) {
        return {
          type: result[0].type || result[0].select_type,
          possibleKeys: result[0].possible_keys?.split(','),
          key: result[0].key,
          rows: result[0].rows,
          filtered: result[0].filtered,
          extra: result[0].Extra,
        };
      }
      return null;
    } catch (error) {
      this.logger.error(\`Failed to explain query: \${error}\`);
      return null;
    }
  }
`
            : '',
      },
    );
    fs.writeFileSync(path.join(baseDir, 'query-analyzer.ts'), queryAnalyzerContent);

    // Query interceptor for automatic tracking
    const queryInterceptorContent = renderTemplateSync(
      'platform/database/optimization/query-tracking.interceptor.ts.hbs',
    );
    fs.writeFileSync(path.join(baseDir, 'query-tracking.interceptor.ts'), queryInterceptorContent);
  }

  // Connection pool optimizer
  const connectionPoolContent = renderTemplateSync(
    'platform/database/optimization/connection-pool-optimizer.ts.hbs',
  );
  fs.writeFileSync(path.join(baseDir, 'connection-pool-optimizer.ts'), connectionPoolContent);

  console.log(chalk.green(`  ✓ Created connection pool optimizer`));

  console.log(chalk.bold.green(`\n✅ Database optimization setup complete for ${pascalName}`));
  console.log(chalk.cyan(`Generated files in: ${baseDir}`));
  if (includeDataLoader) {
    console.log(chalk.gray('  - data-loader.ts (DataLoader factory and decorators)'));
  }
  if (includeQueryAnalyzer) {
    console.log(chalk.gray('  - query-analyzer.ts (Query performance analysis)'));
    console.log(chalk.gray('  - query-tracking.interceptor.ts (Automatic query tracking)'));
  }
  console.log(chalk.gray('  - connection-pool-optimizer.ts (Adaptive pool sizing)'));
}
