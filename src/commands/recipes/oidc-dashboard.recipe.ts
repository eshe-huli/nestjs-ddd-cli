import * as path from 'path';
import chalk from 'chalk';
import { ensureDir, fileExists, writeFileOnce } from '../../utils/file.utils';
import { applyPlatformContextRecipe } from './platform-context.recipe';
import { layoutPath } from '../../layout/layout';
import { renderTemplateSync } from '../../generation/render';

export async function applyOidcDashboardRecipe(basePath: string): Promise<void> {
  await applyPlatformContextRecipe(basePath);

  const authPath = layoutPath(basePath, 'src/platform/auth/oidc-dashboard');
  const docsPath = path.join(basePath, 'docs/auth');

  await ensureDir(authPath);
  await ensureDir(docsPath);

  await writeFileOnce(path.join(authPath, 'oidc-dashboard.config.ts'), configContent);
  await writeFileOnce(path.join(authPath, 'oidc-principal.ts'), principalContent);
  await writeFileOnce(path.join(authPath, 'oidc-access-mapping.ts'), mappingContent);
  await writeFileOnce(path.join(authPath, 'oidc-token-verifier.service.ts'), verifierContent);
  await writeFileOnce(
    path.join(authPath, 'canonical-platform-principal.resolver.ts'),
    resolverContent,
  );
  await writeFileOnce(path.join(authPath, 'oidc-dashboard.guard.ts'), guardContent);
  await writeFileOnce(path.join(authPath, 'index.ts'), indexContent);
  await writeFileOnce(path.join(docsPath, 'oidc-dashboard.md'), docsContent);

  const envExamplePath = path.join(basePath, '.env.example');
  const fallbackExamplePath = path.join(basePath, '.env.oidc-dashboard.example');
  const targetExamplePath = (await fileExists(envExamplePath))
    ? fallbackExamplePath
    : envExamplePath;

  await writeFileOnce(targetExamplePath, envExampleContent);

  console.log(chalk.green('  ✓ Platform request context contract'));
  console.log(chalk.green('  ✓ OIDC dashboard config contract'));
  console.log(chalk.green('  ✓ Canonical platform principal resolver hook'));
  console.log(chalk.green('  ✓ Role/group mapping hook'));
  console.log(chalk.green('  ✓ JWKS-backed bearer token verifier'));
  console.log(chalk.green('  ✓ NestJS dashboard/API guard with platform context'));
  console.log(chalk.green('  ✓ Laravel/Filament and Next/Node integration notes'));
  console.log(
    chalk.yellow(
      '  Keep dashboard RBAC local or PARC-backed; OIDC proves identity, not product authorization.',
    ),
  );
}

const configContent = renderTemplateSync('recipes/oidc-dashboard/oidc-dashboard.config.ts.hbs');

const principalContent = renderTemplateSync('recipes/oidc-dashboard/oidc-principal.ts.hbs');

const mappingContent = renderTemplateSync('recipes/oidc-dashboard/oidc-access-mapping.ts.hbs');

const verifierContent = renderTemplateSync(
  'recipes/oidc-dashboard/oidc-token-verifier.service.ts.hbs',
);

const resolverContent = renderTemplateSync(
  'recipes/oidc-dashboard/canonical-platform-principal.resolver.ts.hbs',
);

const guardContent = renderTemplateSync('recipes/oidc-dashboard/oidc-dashboard.guard.ts.hbs');

const indexContent = renderTemplateSync('recipes/oidc-dashboard/index.ts.hbs');

const docsContent = renderTemplateSync('recipes/oidc-dashboard/oidc-dashboard.md.hbs');

const envExampleContent = renderTemplateSync('recipes/oidc-dashboard/.env.example.hbs');
