import * as path from 'node:path';
import { applyStaticRecipePlan } from '../../utils/static-recipe.utils';

const files = [
  ['client.ts.hbs', 'src/platform/oidc-bff/oidc-bff.client.ts'],
  ['client.test.ts.hbs', 'src/platform/oidc-bff/oidc-bff.client.test.ts'],
  ['store.ts.hbs', 'src/platform/oidc-bff/opaque-session-store.ts'],
  ['store.test.ts.hbs', 'src/platform/oidc-bff/opaque-session-store.test.ts'],
  [
    'store.integration.test.ts.hbs',
    'src/platform/oidc-bff/opaque-session-store.integration.test.ts',
  ],
  ['valkey.ts.hbs', 'src/platform/oidc-bff/valkey-session-store.ts'],
  ['valkey.test.ts.hbs', 'src/platform/oidc-bff/valkey-session-store.test.ts'],
  ['index.ts.hbs', 'src/platform/oidc-bff/index.ts'],
  ['README.md.hbs', 'docs/auth/oidc-bff-session.md'],
] as const;

export async function applyOidcBffSessionRecipe(basePath: string, dryRun = false): Promise<void> {
  const templateRoot = path.join(__dirname, '../../templates/recipes/oidc-bff-session');
  await applyStaticRecipePlan(
    basePath,
    files.map(([source, destination]) => ({
      template: path.join(templateRoot, source),
      destination,
    })),
    dryRun,
  );
}
