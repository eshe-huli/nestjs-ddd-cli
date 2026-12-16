import * as path from 'path';
import chalk from 'chalk';
import { ensureDir, writeFile } from '../../utils/file.utils';
import { platformRoot } from '../../layout/layout';
import { renderTemplateSync } from '../../generation/render';

export async function applyOAuth2Recipe(basePath: string) {
  const platformFolder = platformRoot(basePath);
  const oauthPath = path.join(platformFolder, 'oauth');

  await ensureDir(oauthPath);
  await ensureDir(path.join(oauthPath, 'strategies'));
  await ensureDir(path.join(oauthPath, 'guards'));

  // OAuth types
  const oauthTypesContent = renderTemplateSync('recipes/oauth2/oauth.types.ts.hbs');
  await writeFile(path.join(oauthPath, 'oauth.types.ts'), oauthTypesContent);

  // Google Strategy
  const googleStrategyContent = renderTemplateSync(
    'recipes/oauth2/strategies/google.strategy.ts.hbs',
  );
  await writeFile(path.join(oauthPath, 'strategies/google.strategy.ts'), googleStrategyContent);

  // GitHub Strategy
  const githubStrategyContent = renderTemplateSync(
    'recipes/oauth2/strategies/github.strategy.ts.hbs',
  );
  await writeFile(path.join(oauthPath, 'strategies/github.strategy.ts'), githubStrategyContent);

  // OAuth Guards
  const oauthGuardsContent = renderTemplateSync('recipes/oauth2/guards/oauth.guard.ts.hbs');
  await writeFile(path.join(oauthPath, 'guards/oauth.guard.ts'), oauthGuardsContent);

  // OAuth Service
  const oauthServiceContent = renderTemplateSync('recipes/oauth2/oauth.service.ts.hbs');
  await writeFile(path.join(oauthPath, 'oauth.service.ts'), oauthServiceContent);

  // OAuth Controller
  const oauthControllerContent = renderTemplateSync('recipes/oauth2/oauth.controller.ts.hbs');
  await writeFile(path.join(oauthPath, 'oauth.controller.ts'), oauthControllerContent);

  // OAuth Module
  const oauthModuleContent = renderTemplateSync('recipes/oauth2/oauth.module.ts.hbs');
  await writeFile(path.join(oauthPath, 'oauth.module.ts'), oauthModuleContent);

  // Index exports
  await writeFile(
    path.join(oauthPath, 'index.ts'),
    renderTemplateSync('recipes/oauth2/index.ts.hbs'),
  );

  await writeFile(
    path.join(oauthPath, 'strategies/index.ts'),
    `export * from "./google.strategy";
export * from "./github.strategy";
`,
  );

  await writeFile(
    path.join(oauthPath, 'guards/index.ts'),
    `export * from "./oauth.guard";
`,
  );

  console.log(chalk.green('  ✓ OAuth types and interfaces'));
  console.log(chalk.green('  ✓ Google OAuth strategy'));
  console.log(chalk.green('  ✓ GitHub OAuth strategy'));
  console.log(chalk.green('  ✓ OAuth guards'));
  console.log(chalk.green('  ✓ OAuth service (login, link/unlink providers)'));
  console.log(chalk.green('  ✓ OAuth controller with callbacks'));
  console.log(chalk.green('  ✓ OAuth module'));
}
