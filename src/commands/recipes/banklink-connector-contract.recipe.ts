import * as path from 'path';
import chalk from 'chalk';
import { ensureDir, writeFile } from '../../utils/file.utils';
import { connectorDir } from '../../layout/layout';
import { renderTemplateSync } from '../../generation/render';

export async function applyBanklinkConnectorContractRecipe(basePath: string): Promise<void> {
  // BankLink is an owner service: its contract lives once, in its connector.
  const banklinkPath = connectorDir(basePath, 'banklink');
  const docsPath = path.join(basePath, 'docs');

  await ensureDir(banklinkPath);
  await ensureDir(docsPath);

  await writeFile(path.join(banklinkPath, 'banklink-connector.types.ts'), typesContent);
  await writeFile(path.join(banklinkPath, 'banklink-connector.errors.ts'), errorsContent);
  await writeFile(path.join(banklinkPath, 'index.ts'), indexContent);
  await writeFile(path.join(docsPath, 'BANKLINK_CONNECTOR_CONTRACT.md'), docsContent);

  console.log(chalk.green('  ✓ BankLink connector contract types'));
  console.log(chalk.green('  ✓ Go sidecar boundary documentation'));
  console.log(
    chalk.yellow(
      '  Keep BankLink business policy in NestJS; put VPN/bank transport pain in sidecars.',
    ),
  );
}

const typesContent = renderTemplateSync(
  'recipes/banklink-connector-contract/banklink-connector.types.ts.hbs',
);

const errorsContent = renderTemplateSync(
  'recipes/banklink-connector-contract/banklink-connector.errors.ts.hbs',
);

const indexContent = `export * from "./banklink-connector.types";
export * from "./banklink-connector.errors";
`;

const docsContent = renderTemplateSync(
  'recipes/banklink-connector-contract/BANKLINK_CONNECTOR_CONTRACT.md.hbs',
);
