import * as path from 'path';
import * as fs from 'fs-extra';
import chalk from 'chalk';
import { writeFile, fileExists } from '../utils/file.utils';
import { renderTemplateSync } from '../generation/render';
import { detectPackageManager } from '../utils/dependency.utils';
import { toKebabCase } from '../utils/naming.utils';

export interface DeploymentOptions {
  path?: string;
  docker?: boolean;
  compose?: boolean;
  ci?: 'github' | 'gitlab' | 'none';
  kubernetes?: boolean;
}

/** What every deployment template is rendered with. */
interface DeploymentData extends Record<string, string> {
  name: string;
  databaseName: string;
  /** Non-empty for a Bun project; templates branch on it with #if. */
  bun: string;
}

async function deploymentData(basePath: string): Promise<DeploymentData> {
  let name = toKebabCase(path.basename(path.resolve(basePath)));
  try {
    const manifest = await fs.readJson(path.join(basePath, 'package.json'));
    if (typeof manifest.name === 'string' && manifest.name.length > 0) {
      name = toKebabCase(manifest.name.replace(/^@[^/]+\//, ''));
    }
  } catch {
    // No package.json: the folder name stands in.
  }
  const bun = (await detectPackageManager(basePath)) === 'bun';
  return { name, databaseName: name.replace(/-/g, '_'), bun: bun ? 'yes' : '' };
}

/**
 * Writes one file from a template unless it already exists: a second run
 * never overwrites a deployment file someone has changed.
 */
async function writeOnce(
  basePath: string,
  file: string,
  template: string,
  data: DeploymentData,
): Promise<void> {
  const target = path.join(basePath, file);
  if (await fileExists(target)) {
    console.log(chalk.gray(`  kept      ${file}`));
    return;
  }
  await writeFile(target, renderTemplateSync(template, data));
  console.log(chalk.green(`  created   ${file}`));
}

export async function generateDeployment(options: DeploymentOptions): Promise<void> {
  const basePath = options.path || process.cwd();
  const data = await deploymentData(basePath);
  console.log(
    chalk.blue(`Writing deployment files for ${data.name} (${data.bun ? 'Bun' : 'Node'})...`),
  );

  if (options.docker !== false) {
    await writeOnce(basePath, 'Dockerfile', 'deployment/Dockerfile.hbs', data);
    await writeOnce(basePath, '.dockerignore', 'deployment/.dockerignore.hbs', data);
  }
  if (options.compose !== false) {
    await writeOnce(basePath, 'docker-compose.yml', 'deployment/docker-compose.yml.hbs', data);
  }
  if (options.ci === 'github') {
    await writeOnce(basePath, '.github/workflows/ci.yml', 'deployment/ci.yml.hbs', data);
    await writeOnce(basePath, '.github/workflows/cd.yml', 'deployment/cd.yml.hbs', data);
  } else if (options.ci === 'gitlab') {
    await writeOnce(basePath, '.gitlab-ci.yml', 'deployment/.gitlab-ci.yml.hbs', data);
  }
  if (options.kubernetes) {
    for (const manifest of ['deployment', 'service', 'configmap', 'ingress', 'hpa']) {
      await writeOnce(basePath, `k8s/${manifest}.yaml`, `deployment/${manifest}.yaml.hbs`, data);
    }
  }
  await writeOnce(basePath, '.env.example', 'project/env.example.hbs', data);

  console.log(chalk.green('\n✅ Deployment files written.'));
  console.log(chalk.blue('\nNext steps:'));
  console.log(
    `  docker compose up --build    ${chalk.gray('PostgreSQL, migrations, then the service')}`,
  );
  console.log(`  docker build -t ${data.name} .`);
  if (options.kubernetes) {
    console.log(
      `  Pin the image digest in k8s/deployment.yaml and create the ${data.name}-secrets Secret with DATABASE_URL`,
    );
  }
}
