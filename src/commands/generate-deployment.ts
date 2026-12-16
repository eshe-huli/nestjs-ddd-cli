import * as path from 'path';
import chalk from 'chalk';
import { ensureDir, writeFile, fileExists } from '../utils/file.utils';
import { renderTemplateSync } from '../generation/render';

export interface DeploymentOptions {
  path?: string;
  docker?: boolean;
  compose?: boolean;
  ci?: 'github' | 'gitlab' | 'none';
  kubernetes?: boolean;
}

export async function generateDeployment(options: DeploymentOptions) {
  console.log(chalk.blue('\n🚀 Generating deployment configurations...\n'));

  const basePath = options.path || process.cwd();

  // Generate Dockerfile
  if (options.docker !== false) {
    await generateDockerfile(basePath);
  }

  // Generate docker-compose
  if (options.compose !== false) {
    await generateDockerCompose(basePath);
  }

  // Generate CI/CD pipeline
  if (options.ci && options.ci !== 'none') {
    await generateCIPipeline(basePath, options.ci);
  }

  // Generate Kubernetes manifests
  if (options.kubernetes) {
    await generateKubernetesManifests(basePath);
  }

  // Generate .dockerignore
  await generateDockerIgnore(basePath);

  // Generate .env.example
  await generateEnvExample(basePath);

  console.log(chalk.green('\n✅ Deployment configurations generated successfully!'));
  console.log(chalk.yellow('\n📋 Next steps:'));
  console.log('   1. Review and customize the generated files');
  console.log('   2. Update environment variables in .env');
  console.log(`   3. Build: ${chalk.cyan('docker build -t my-app .')}`);
  console.log(`   4. Run: ${chalk.cyan('docker-compose up -d')}`);
}

async function generateDockerfile(basePath: string) {
  const dockerfilePath = path.join(basePath, 'Dockerfile');

  if (await fileExists(dockerfilePath)) {
    console.log(chalk.yellow('  Dockerfile already exists. Skipping...'));
    return;
  }

  const content = renderTemplateSync('deployment/Dockerfile.hbs');

  await writeFile(dockerfilePath, content);
  console.log(chalk.green('  ✓ Dockerfile'));
}

async function generateDockerCompose(basePath: string) {
  const composePath = path.join(basePath, 'docker-compose.yml');

  if (await fileExists(composePath)) {
    console.log(chalk.yellow('  docker-compose.yml already exists. Skipping...'));
    return;
  }

  const content = renderTemplateSync('deployment/docker-compose.yml.hbs');

  await writeFile(composePath, content);
  console.log(chalk.green('  ✓ docker-compose.yml'));
}

async function generateCIPipeline(basePath: string, ciType: 'github' | 'gitlab') {
  if (ciType === 'github') {
    await generateGitHubActions(basePath);
  } else if (ciType === 'gitlab') {
    await generateGitLabCI(basePath);
  }
}

async function generateGitHubActions(basePath: string) {
  const workflowsPath = path.join(basePath, '.github/workflows');
  await ensureDir(workflowsPath);

  // CI Pipeline
  const ciContent = renderTemplateSync('deployment/ci.yml.hbs');

  await writeFile(path.join(workflowsPath, 'ci.yml'), ciContent);
  console.log(chalk.green('  ✓ .github/workflows/ci.yml'));

  // CD Pipeline
  const cdContent = renderTemplateSync('deployment/cd.yml.hbs');

  await writeFile(path.join(workflowsPath, 'cd.yml'), cdContent);
  console.log(chalk.green('  ✓ .github/workflows/cd.yml'));
}

async function generateGitLabCI(basePath: string) {
  const gitlabCIPath = path.join(basePath, '.gitlab-ci.yml');

  if (await fileExists(gitlabCIPath)) {
    console.log(chalk.yellow('  .gitlab-ci.yml already exists. Skipping...'));
    return;
  }

  const content = renderTemplateSync('deployment/.gitlab-ci.yml.hbs');

  await writeFile(gitlabCIPath, content);
  console.log(chalk.green('  ✓ .gitlab-ci.yml'));
}

async function generateKubernetesManifests(basePath: string) {
  const k8sPath = path.join(basePath, 'k8s');
  await ensureDir(k8sPath);

  // Deployment
  const deploymentContent = renderTemplateSync('deployment/deployment.yaml.hbs');
  await writeFile(path.join(k8sPath, 'deployment.yaml'), deploymentContent);

  // Service
  const serviceContent = renderTemplateSync('deployment/service.yaml.hbs');
  await writeFile(path.join(k8sPath, 'service.yaml'), serviceContent);

  // ConfigMap
  const configMapContent = renderTemplateSync('deployment/configmap.yaml.hbs');
  await writeFile(path.join(k8sPath, 'configmap.yaml'), configMapContent);

  // Ingress
  const ingressContent = renderTemplateSync('deployment/ingress.yaml.hbs');
  await writeFile(path.join(k8sPath, 'ingress.yaml'), ingressContent);

  // HPA
  const hpaContent = renderTemplateSync('deployment/hpa.yaml.hbs');
  await writeFile(path.join(k8sPath, 'hpa.yaml'), hpaContent);

  console.log(chalk.green('  ✓ k8s/deployment.yaml'));
  console.log(chalk.green('  ✓ k8s/service.yaml'));
  console.log(chalk.green('  ✓ k8s/configmap.yaml'));
  console.log(chalk.green('  ✓ k8s/ingress.yaml'));
  console.log(chalk.green('  ✓ k8s/hpa.yaml'));
}

async function generateDockerIgnore(basePath: string) {
  const dockerignorePath = path.join(basePath, '.dockerignore');

  if (await fileExists(dockerignorePath)) {
    console.log(chalk.yellow('  .dockerignore already exists. Skipping...'));
    return;
  }

  const content = renderTemplateSync('deployment/.dockerignore.hbs');

  await writeFile(dockerignorePath, content);
  console.log(chalk.green('  ✓ .dockerignore'));
}

async function generateEnvExample(basePath: string) {
  const envExamplePath = path.join(basePath, '.env.example');

  if (await fileExists(envExamplePath)) {
    console.log(chalk.yellow('  .env.example already exists. Skipping...'));
    return;
  }

  const content = renderTemplateSync('deployment/.env.example.hbs');

  await writeFile(envExamplePath, content);
  console.log(chalk.green('  ✓ .env.example'));
}
