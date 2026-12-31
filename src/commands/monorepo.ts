import * as path from 'path';
import * as fs from 'fs-extra';
import chalk from 'chalk';
import { ensureDir, writeFile } from '../utils/file.utils';
import { renderTemplateSync } from '../generation/render';
import { stackFor, type StackPackage } from '../generation/stack';

const MONOREPO_STACK = stackFor(12);
const PACKAGE_MANAGERS: Record<string, string> = {
  npm: 'npm@11.21.3',
  yarn: 'yarn@1.22.22',
  pnpm: 'pnpm@10.34.11',
};
const stackVersions = (packages: readonly StackPackage[]): Record<string, string> =>
  Object.fromEntries(packages.map((name) => [name, MONOREPO_STACK[name]]));

export interface MonorepoOptions {
  path?: string;
  packageManager?: 'npm' | 'yarn' | 'pnpm';
  apps?: string[];
  libs?: string[];
}

export async function initMonorepo(
  projectName: string,
  options: MonorepoOptions = {},
): Promise<void> {
  console.log(chalk.bold.blue(`\n🏗️  Initializing Monorepo: ${projectName}\n`));

  const basePath = options.path
    ? path.join(options.path, projectName)
    : path.join(process.cwd(), projectName);
  const packageManager = options.packageManager || 'npm';

  // Create directory structure
  await ensureDir(basePath);
  await ensureDir(path.join(basePath, 'apps'));
  await ensureDir(path.join(basePath, 'libs'));
  await ensureDir(path.join(basePath, 'tools'));

  // Generate root package.json
  await generateRootPackageJson(basePath, projectName, packageManager);

  // Generate workspace configuration
  await generateWorkspaceConfig(basePath, packageManager);

  // Generate shared TypeScript config
  await generateTsConfig(basePath);

  // Generate NX or Turborepo config
  await generateBuildConfig(basePath);

  // Generate common libs
  await generateSharedLib(basePath, 'common');
  await generateSharedLib(basePath, 'domain');

  // Generate sample app
  await generateSampleApp(basePath, 'api', packageManager);

  // Generate scripts and tooling
  await generateTooling(basePath);

  console.log(chalk.green(`\n✅ Monorepo created at ${basePath}`));
  console.log(chalk.cyan(`\nNext steps:`));
  console.log(chalk.gray(`  cd ${projectName}`));
  console.log(chalk.gray(`  ${packageManager} install`));
  console.log(chalk.gray(`  ${packageManager} run dev`));
}

async function generateRootPackageJson(basePath: string, name: string, pm: string): Promise<void> {
  const workspaces = pm === 'pnpm' ? undefined : ['apps/*', 'libs/*'];

  const content = {
    name,
    version: '0.0.0',
    private: true,
    ...(workspaces && { workspaces }),
    scripts: {
      dev: 'turbo run dev',
      build: 'turbo run build',
      test: 'turbo run test',
      lint: 'turbo run lint',
      clean: 'turbo run clean && rm -rf node_modules',
      format: 'prettier --write "**/*.{ts,tsx,md}"',
      prepare: 'husky install',
    },
    devDependencies: {
      turbo: '2.11.18',
      ...stackVersions(['typescript', 'prettier', '@types/node']),
      husky: '^8.0.0',
      'lint-staged': '^14.0.0',
    },
    engines: {
      node: '^22.13.0 || >=24.11.0',
    },
    packageManager: PACKAGE_MANAGERS[pm],
  };

  await writeFile(path.join(basePath, 'package.json'), JSON.stringify(content, null, 2));
  console.log(chalk.green('  ✓ package.json'));
}

async function generateWorkspaceConfig(basePath: string, pm: string): Promise<void> {
  if (pm === 'pnpm') {
    const pnpmWorkspace = renderTemplateSync('monorepo/pnpm-workspace.yaml.hbs');
    await writeFile(path.join(basePath, 'pnpm-workspace.yaml'), pnpmWorkspace);
    console.log(chalk.green('  ✓ pnpm-workspace.yaml'));
  }

  // Turbo config
  const turboConfig = {
    $schema: 'https://turbo.build/schema.json',
    globalDependencies: ['**/.env.*local'],
    tasks: {
      build: {
        dependsOn: ['^build'],
        outputs: ['dist/**'],
      },
      dev: {
        cache: false,
        persistent: true,
      },
      test: {
        dependsOn: ['^build'],
        outputs: ['coverage/**'],
      },
      lint: {
        outputs: [],
      },
      clean: {
        cache: false,
      },
    },
  };

  await writeFile(path.join(basePath, 'turbo.json'), JSON.stringify(turboConfig, null, 2));
  console.log(chalk.green('  ✓ turbo.json'));
}

async function generateTsConfig(basePath: string): Promise<void> {
  // Base tsconfig
  const baseConfig = {
    compilerOptions: {
      target: 'ES2023',
      module: 'nodenext',
      moduleResolution: 'nodenext',
      lib: ['ES2023'],
      types: ['node'],
      declaration: true,
      strict: true,
      noImplicitAny: true,
      strictNullChecks: true,
      noImplicitThis: true,
      alwaysStrict: true,
      noUnusedLocals: false,
      noUnusedParameters: false,
      noImplicitReturns: true,
      noFallthroughCasesInSwitch: false,
      inlineSourceMap: true,
      inlineSources: true,
      esModuleInterop: true,
      experimentalDecorators: true,
      emitDecoratorMetadata: true,
      skipLibCheck: true,
      resolveJsonModule: true,
      // Workspace imports resolve through their package manifests, not source aliases.
    },
    exclude: ['node_modules', 'dist'],
  };

  await writeFile(path.join(basePath, 'tsconfig.base.json'), JSON.stringify(baseConfig, null, 2));
  console.log(chalk.green('  ✓ tsconfig.base.json'));

  // Root tsconfig that extends base
  const rootConfig = {
    extends: './tsconfig.base.json',
    references: [{ path: 'apps/api' }, { path: 'libs/common' }, { path: 'libs/domain' }],
    files: [],
    exclude: ['node_modules', '**/dist'],
  };

  await writeFile(path.join(basePath, 'tsconfig.json'), JSON.stringify(rootConfig, null, 2));
  console.log(chalk.green('  ✓ tsconfig.json'));
}

async function generateBuildConfig(basePath: string): Promise<void> {
  // .gitignore
  const gitignore = renderTemplateSync('monorepo/.gitignore.hbs');

  await writeFile(path.join(basePath, '.gitignore'), gitignore);
  console.log(chalk.green('  ✓ .gitignore'));

  // .prettierrc
  const prettierConfig = {
    semi: true,
    trailingComma: 'all',
    singleQuote: true,
    printWidth: 100,
    tabWidth: 2,
  };

  await writeFile(path.join(basePath, '.prettierrc'), JSON.stringify(prettierConfig, null, 2));
  console.log(chalk.green('  ✓ .prettierrc'));

  // .nvmrc
  await writeFile(path.join(basePath, '.nvmrc'), '24');
  console.log(chalk.green('  ✓ .nvmrc'));
}

async function generateSharedLib(basePath: string, libName: string): Promise<void> {
  const libPath = path.join(basePath, 'libs', libName);

  await ensureDir(path.join(libPath, 'src'));

  // package.json
  const packageJson = {
    name: `@libs/${libName}`,
    version: '0.0.0',
    main: 'dist/index.js',
    types: 'dist/index.d.ts',
    scripts: {
      build: 'tsc -p tsconfig.build.json',
      clean: 'rm -rf dist',
      dev: 'tsc -w -p tsconfig.build.json',
    },
    dependencies: {},
    devDependencies: {
      ...stackVersions(['typescript']),
    },
  };

  await writeFile(path.join(libPath, 'package.json'), JSON.stringify(packageJson, null, 2));

  // tsconfig.json
  const tsConfig = {
    extends: '../../tsconfig.base.json',
    compilerOptions: {
      outDir: './dist',
      rootDir: './src',
    },
    include: ['src/**/*'],
    exclude: ['node_modules', 'dist'],
  };

  await writeFile(path.join(libPath, 'tsconfig.json'), JSON.stringify(tsConfig, null, 2));

  // tsconfig.build.json
  const tsBuildConfig = {
    extends: './tsconfig.json',
    exclude: ['**/*.spec.ts', '**/*.test.ts'],
  };

  await writeFile(
    path.join(libPath, 'tsconfig.build.json'),
    JSON.stringify(tsBuildConfig, null, 2),
  );

  // src/index.ts
  const indexContent =
    libName === 'common'
      ? renderTemplateSync('monorepo/libs/common/index.ts.hbs')
      : renderTemplateSync('monorepo/libs/domain/index.ts.hbs');

  await writeFile(path.join(libPath, 'src/index.ts'), indexContent);

  // Create subdirectories
  if (libName === 'common') {
    await ensureDir(path.join(libPath, 'src/utils'));
    await ensureDir(path.join(libPath, 'src/types'));
    await writeFile(
      path.join(libPath, 'src/utils/index.ts'),
      `export const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
`,
    );
    await writeFile(
      path.join(libPath, 'src/types/index.ts'),
      `export type Nullable<T> = T | null;
export type Optional<T> = T | undefined;
`,
    );
  } else {
    await ensureDir(path.join(libPath, 'src/entities'));
    await ensureDir(path.join(libPath, 'src/value-objects'));
    await writeFile(
      path.join(libPath, 'src/entities/index.ts'),
      `// Export domain entities
`,
    );
    await writeFile(
      path.join(libPath, 'src/value-objects/index.ts'),
      `// Export value objects
`,
    );
  }

  console.log(chalk.green(`  ✓ libs/${libName}`));
}

async function generateSampleApp(
  basePath: string,
  appName: string,
  packageManager: string,
): Promise<void> {
  // npm and classic Yarn resolve matching local workspace versions. pnpm uses its explicit workspace protocol.
  const localVersion = packageManager === 'pnpm' ? 'workspace:*' : '0.0.0';
  const appPath = path.join(basePath, 'apps', appName);

  await ensureDir(path.join(appPath, 'src'));
  await ensureDir(path.join(appPath, 'src/modules'));
  await ensureDir(path.join(appPath, 'test'));

  // package.json
  const packageJson = {
    name: `@apps/${appName}`,
    version: '0.0.0',
    scripts: {
      build: 'nest build',
      clean: 'rm -rf dist',
      dev: 'nest start --watch',
      start: 'node dist/main',
      'start:prod': 'node dist/main',
      test: 'jest',
      'test:e2e': 'jest --config ./test/jest-e2e.json',
    },
    dependencies: {
      ...stackVersions([
        '@nestjs/common',
        '@nestjs/core',
        '@nestjs/platform-express',
        'reflect-metadata',
        'rxjs',
      ]),
      '@libs/common': localVersion,
      '@libs/domain': localVersion,
    },
    devDependencies: {
      ...stackVersions([
        '@nestjs/cli',
        '@nestjs/testing',
        '@types/express',
        '@types/jest',
        'jest',
        'ts-jest',
        'typescript',
      ]),
    },
  };

  await writeFile(path.join(appPath, 'package.json'), JSON.stringify(packageJson, null, 2));

  // tsconfig.json
  const tsConfig = {
    extends: '../../tsconfig.base.json',
    compilerOptions: {
      outDir: './dist',
      rootDir: './src',
    },
    include: ['src/**/*'],
    exclude: ['node_modules', 'dist', 'test'],
  };

  await writeFile(path.join(appPath, 'tsconfig.json'), JSON.stringify(tsConfig, null, 2));

  // nest-cli.json
  const nestCli = {
    $schema: 'https://json.schemastore.org/nest-cli',
    collection: '@nestjs/schematics',
    sourceRoot: 'src',
    compilerOptions: {
      deleteOutDir: true,
    },
  };

  await writeFile(path.join(appPath, 'nest-cli.json'), JSON.stringify(nestCli, null, 2));

  // main.ts
  const mainContent = renderTemplateSync('monorepo/main.ts.hbs');

  await writeFile(path.join(appPath, 'src/main.ts'), mainContent);

  // app.module.ts
  const appModuleContent = renderTemplateSync('monorepo/app.module.ts.hbs');

  await writeFile(path.join(appPath, 'src/app.module.ts'), appModuleContent);

  // app.controller.ts
  const appControllerContent = renderTemplateSync('monorepo/app.controller.ts.hbs');

  await writeFile(path.join(appPath, 'src/app.controller.ts'), appControllerContent);

  // app.service.ts
  const appServiceContent = renderTemplateSync('monorepo/app.service.ts.hbs');

  await writeFile(path.join(appPath, 'src/app.service.ts'), appServiceContent);

  console.log(chalk.green(`  ✓ apps/${appName}`));
}

async function generateTooling(basePath: string): Promise<void> {
  const toolsPath = path.join(basePath, 'tools');

  // Workspace generator script
  const generatorContent = renderTemplateSync('monorepo/generate.js.hbs');

  await writeFile(path.join(toolsPath, 'generate.js'), generatorContent);
  console.log(chalk.green('  ✓ tools/generate.js'));
}

export async function addWorkspace(
  basePath: string,
  type: 'app' | 'lib',
  name: string,
): Promise<void> {
  console.log(chalk.blue(`\nAdding ${type}: ${name}\n`));

  if (type === 'lib') {
    await generateSharedLib(basePath, name);
  } else {
    const root = await fs.readJson(path.join(basePath, 'package.json'));
    const manager =
      typeof root.packageManager === 'string' ? root.packageManager.split('@')[0] : 'npm';
    await generateSampleApp(basePath, name, manager);
  }

  console.log(chalk.green(`\n✅ Added ${type}: ${name}`));
}
