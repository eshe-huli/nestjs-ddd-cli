import * as path from 'path';
import chalk from 'chalk';
import { ensureDir, writeFileOnce } from '../../utils/file.utils';
import { platformRoot } from '../../layout/layout';
import { renderTemplateSync } from '../../generation/render';

export async function applyBusinessReferenceIdentifiersRecipe(basePath: string) {
  const platformFolder = platformRoot(basePath);
  const referencesPath = path.join(platformFolder, 'business-references');

  await ensureDir(referencesPath);

  const typesContent = renderTemplateSync(
    'recipes/business-reference-identifiers/business-reference.types.ts.hbs',
  );

  await writeFileOnce(path.join(referencesPath, 'business-reference.types.ts'), typesContent);

  const generatorContent = renderTemplateSync(
    'recipes/business-reference-identifiers/business-reference.generator.ts.hbs',
  );

  await writeFileOnce(
    path.join(referencesPath, 'business-reference.generator.ts'),
    generatorContent,
  );

  const moduleContent = renderTemplateSync(
    'recipes/business-reference-identifiers/business-reference.module.ts.hbs',
  );

  await writeFileOnce(path.join(referencesPath, 'business-reference.module.ts'), moduleContent);

  const indexContent = renderTemplateSync('recipes/business-reference-identifiers/index.ts.hbs');

  await writeFileOnce(path.join(referencesPath, 'index.ts'), indexContent);

  console.log(chalk.green('  ✓ Business reference generator'));
  console.log(chalk.green('  ✓ Business reference module'));
  console.log(chalk.green('  ✓ UUID/id remains canonical; reference is sidecar metadata'));
}
