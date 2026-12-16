import * as path from 'path';
import chalk from 'chalk';
import { bindIntoAuthModule } from '../../generation/auth-wiring';
import { ensureFoundation } from '../../generation/foundation';
import { loadProject } from '../../generation/project';
import { connectorDir, layoutPath } from '../../layout/layout';
import { fileExists, readTemplate, writeFileOnce } from '../../utils/file.utils';
import { renderTemplateSync } from '../../generation/render';

const CONNECTOR_FILES = [
  ['index.ts.hbs', 'index.ts'],
  ['parc-connector.module.ts.hbs', 'parc-connector.module.ts'],
  ['parc.client.ts.hbs', 'parc.client.ts'],
  ['parc.config.ts.hbs', 'parc.config.ts'],
  ['parc.payloads.ts.hbs', 'parc.payloads.ts'],
  ['parc-permission-checker.adapter.ts.hbs', 'parc-permission-checker.adapter.ts'],
] as const;

const ENV_EXAMPLE = renderTemplateSync('recipes/platform-parc-authorization/.env.parc.example.hbs');

/**
 * PARC as the service's permission checker: the connector in
 * src/connectors/parc/ once, and PERMISSION_CHECKER bound to it in the
 * platform's AuthModule.
 */
export async function applyPlatformParcAuthorizationRecipe(basePath: string): Promise<void> {
  await ensureFoundation(await loadProject({ path: basePath }));
  const templateRoot = path.join(__dirname, '../../templates/recipes/platform-parc-authorization');
  const connector = connectorDir(basePath, 'parc');

  for (const [source, fileName] of CONNECTOR_FILES) {
    const target = path.join(connector, fileName);
    if (await fileExists(target)) {
      console.log(
        chalk.gray(`  kept ${path.relative(basePath, target)} (connectors are never rewritten)`),
      );
      continue;
    }
    await writeFileOnce(target, await readTemplate(path.join(templateRoot, source)));
  }
  await writeFileOnce(
    layoutPath(basePath, 'docs/platform/parc-authorization.md'),
    await readTemplate(path.join(templateRoot, 'README.md.hbs')),
  );

  const envExample = layoutPath(basePath, '.env.example');
  await writeFileOnce(
    (await fileExists(envExample)) ? layoutPath(basePath, '.env.parc.example') : envExample,
    ENV_EXAMPLE,
  );

  await bindIntoAuthModule(basePath, {
    importStatement:
      'import { ParcConnectorModule, ParcPermissionCheckerAdapter } from "@connectors/parc";',
    moduleName: 'ParcConnectorModule',
    permissionChecker: 'ParcPermissionCheckerAdapter',
  });

  console.log(chalk.green('  ✓ PARC connector in src/connectors/parc'));
  console.log(
    chalk.green('  ✓ PERMISSION_CHECKER bound to ParcPermissionCheckerAdapter in AuthModule'),
  );
  console.log(
    chalk.yellow(
      '  PARC decides the capability; owner services still enforce their business rules and record context.authorizationReference with the change.',
    ),
  );
}
