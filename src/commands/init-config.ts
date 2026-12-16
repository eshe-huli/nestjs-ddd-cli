import * as fs from 'fs';
import * as path from 'path';
import chalk from 'chalk';
import { createDefaultConfig } from '../utils/config.utils';

export interface InitConfigOptions {
  path?: string;
  force?: boolean;
}

/** Writes .dddrc.json with the settings the generators read, at their defaults. */
export async function initConfig(options: InitConfigOptions = {}): Promise<void> {
  const basePath = options.path ?? process.cwd();
  const configPath = path.join(basePath, '.dddrc.json');
  if (fs.existsSync(configPath) && !options.force) {
    console.log(chalk.yellow('.dddrc.json already exists; --force writes the defaults over it.'));
    return;
  }
  await createDefaultConfig(basePath);
  console.log(chalk.green('Created .dddrc.json'));
  console.log(
    chalk.gray(
      [
        '  paths.*              where modules, migrations, the kernel (shared), platform and connectors live',
        '  features.delete      generate a delete use case and route for each aggregate',
        '  features.softDelete  delete by setting deleted_at (true) or by removing the row (false)',
        '  templates.custom     a folder of .hbs files that replace the built-in templates of the same path',
        '  Your editor validates the file through its $schema.',
      ].join('\n'),
    ),
  );
}
