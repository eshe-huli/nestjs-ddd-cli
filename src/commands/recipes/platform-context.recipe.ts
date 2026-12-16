import * as path from 'path';
import chalk from 'chalk';
import { ensureDir, writeFileOnce } from '../../utils/file.utils';
import { layoutPath } from '../../layout/layout';
import { renderTemplateSync } from '../../generation/render';

export async function applyPlatformContextRecipe(basePath: string): Promise<void> {
  const contextPath = layoutPath(basePath, 'src/platform/platform-context');
  const docsPath = path.join(basePath, 'docs/platform');

  await ensureDir(contextPath);
  await ensureDir(docsPath);

  await writeFileOnce(path.join(contextPath, 'platform-context.types.ts'), typesContent);
  await writeFileOnce(path.join(contextPath, 'platform-context.factory.ts'), factoryContent);
  await writeFileOnce(path.join(contextPath, 'platform-context.service.ts'), serviceContent);
  await writeFileOnce(path.join(contextPath, 'platform-context.module.ts'), moduleContent);
  await writeFileOnce(path.join(contextPath, 'index.ts'), indexContent);
  await writeFileOnce(path.join(docsPath, 'platform-context.md'), docsContent);

  console.log(chalk.green('  ✓ Canonical actor and machine context contract'));
  console.log(chalk.green('  ✓ Correlation, causation, and idempotency metadata'));
  console.log(chalk.green('  ✓ Async request-context propagation'));
  console.log(
    chalk.yellow(
      '  Build this context only from a verified broker or service principal; never trust caller identity headers.',
    ),
  );
}

const typesContent = renderTemplateSync('recipes/platform-context/platform-context.types.ts.hbs');

const factoryContent = renderTemplateSync(
  'recipes/platform-context/platform-context.factory.ts.hbs',
);

const serviceContent = renderTemplateSync(
  'recipes/platform-context/platform-context.service.ts.hbs',
);

const moduleContent = renderTemplateSync('recipes/platform-context/platform-context.module.ts.hbs');

const indexContent = renderTemplateSync('recipes/platform-context/index.ts.hbs');

const docsContent = renderTemplateSync('recipes/platform-context/platform-context.md.hbs');
