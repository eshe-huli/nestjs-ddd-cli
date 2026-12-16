import * as path from 'path';
import chalk from 'chalk';
import { ensureDir, fileExists, writeFileOnce } from '../../utils/file.utils';
import { applyPlatformContextRecipe } from './platform-context.recipe';
import { layoutPath } from '../../layout/layout';
import { renderTemplateSync } from '../../generation/render';

export async function applyPlatformServiceRuntimeRecipe(basePath: string): Promise<void> {
  const runtimePath = layoutPath(basePath, 'src/platform/platform-service-runtime');
  const docsPath = path.join(basePath, 'docs/platform');

  await applyPlatformContextRecipe(basePath);
  await ensureDir(runtimePath);
  await ensureDir(docsPath);

  await writeFileOnce(path.join(runtimePath, 'platform-service.types.ts'), typesContent);
  await writeFileOnce(path.join(runtimePath, 'platform-service.manifest.ts'), manifestContent);
  await writeFileOnce(path.join(runtimePath, 'platform-manifest.guard.ts'), manifestGuardContent);
  await writeFileOnce(
    path.join(runtimePath, 'platform-service-manifest.controller.ts'),
    manifestControllerContent,
  );
  await writeFileOnce(
    path.join(runtimePath, 'platform-service-registration.client.ts'),
    registrationClientContent,
  );
  await writeFileOnce(path.join(runtimePath, 'platform-service.module.ts'), moduleContent);
  await writeFileOnce(path.join(runtimePath, 'index.ts'), indexContent);
  await writeFileOnce(path.join(docsPath, 'platform-service-runtime.md'), docsContent);

  const envExamplePath = path.join(basePath, '.env.example');
  const fallbackExamplePath = path.join(basePath, '.env.platform-service-runtime.example');
  const targetExamplePath = (await fileExists(envExamplePath))
    ? fallbackExamplePath
    : envExamplePath;
  await writeFileOnce(targetExamplePath, envExampleContent);

  console.log(chalk.green('  ✓ Platform service manifest and capability contract'));
  console.log(chalk.green('  ✓ Authenticated Service Access catalog registration'));
  console.log(chalk.green('  ✓ Private manifest endpoint and runtime heartbeat metadata'));
  console.log(
    chalk.yellow(
      '  Provision a per-service Service Access key and set PLATFORM_REGISTRATION_REQUIRED=true in shared environments.',
    ),
  );
}

const typesContent = renderTemplateSync(
  'recipes/platform-service-runtime/platform-service.types.ts.hbs',
);

const manifestContent = renderTemplateSync(
  'recipes/platform-service-runtime/platform-service.manifest.ts.hbs',
);

const manifestGuardContent = renderTemplateSync(
  'recipes/platform-service-runtime/platform-manifest.guard.ts.hbs',
);

const manifestControllerContent = renderTemplateSync(
  'recipes/platform-service-runtime/platform-service-manifest.controller.ts.hbs',
);

const registrationClientContent = renderTemplateSync(
  'recipes/platform-service-runtime/platform-service-registration.client.ts.hbs',
);

const moduleContent = renderTemplateSync(
  'recipes/platform-service-runtime/platform-service.module.ts.hbs',
);

const indexContent = renderTemplateSync('recipes/platform-service-runtime/index.ts.hbs');

const envExampleContent = renderTemplateSync('recipes/platform-service-runtime/.env.example.hbs');

const docsContent = renderTemplateSync(
  'recipes/platform-service-runtime/platform-service-runtime.md.hbs',
);
