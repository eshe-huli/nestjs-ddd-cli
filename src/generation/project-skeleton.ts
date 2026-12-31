import * as fs from 'fs-extra';
import * as path from 'path';
import Handlebars from 'handlebars';
import { BUILT_IN_TEMPLATES } from './render';
import { type StackPackage, stackFor } from './stack';
import type { PackageManager } from '../utils/dependency.utils';

export interface SkeletonOptions {
  /** The package name, in kebab case. */
  name: string;
  packageManager: PackageManager;
  nestMajor?: 11 | 12;
  /** false for a plain Nest project without the kernel, platform and database. */
  ddd: boolean;
  /** tsconfig path aliases, from the layout. */
  aliases: Record<string, string[]>;
}

const DATA_SOURCE = 'platform/database/data-source';

function pick(packages: readonly StackPackage[], major: 11 | 12): Record<string, string> {
  const stack = stackFor(major);
  return Object.fromEntries([...packages].sort().map((name) => [name, stack[name]]));
}

function dependencies(options: SkeletonOptions): Record<string, string> {
  const base: StackPackage[] = [
    '@nestjs/common',
    '@nestjs/core',
    '@nestjs/platform-express',
    'reflect-metadata',
    'rxjs',
  ];
  const ddd: StackPackage[] = [
    '@nestjs/cqrs',
    '@nestjs/swagger',
    '@nestjs/typeorm',
    'class-transformer',
    'class-validator',
    'pg',
    'typeorm',
    'uuid',
  ];
  return pick(options.ddd ? [...base, ...ddd] : base, options.nestMajor ?? 12);
}

function devDependencies(options: SkeletonOptions): Record<string, string> {
  const shared: StackPackage[] = [
    '@nestjs/testing',
    '@types/express',
    '@types/supertest',
    'oxlint',
    'prettier',
    'supertest',
    'typescript',
  ];
  return options.packageManager === 'bun'
    ? pick([...shared, 'bun-types'], options.nestMajor ?? 12)
    : pick(
        [...shared, '@nestjs/cli', '@types/jest', '@types/node', 'jest', 'ts-jest', 'ts-node'],
        options.nestMajor ?? 12,
      );
}

/**
 * The scripts the DDD tooling runs: TypeORM's migrations against the data source, and the
 * OpenAPI description written without starting the service. Names after `--` are appended,
 * e.g. `npm run migration:generate -- src/migrations/add-invoice-notes`.
 */
export function dddScripts(packageManager: PackageManager): Record<string, string> {
  const migrations = 'src/migrations';
  if (packageManager === 'bun') {
    const typeorm = (command: string) =>
      `bun ./node_modules/typeorm/cli.js ${command} -d src/${DATA_SOURCE}.ts`;
    return {
      'migration:run': typeorm('migration:run'),
      'migration:revert': typeorm('migration:revert'),
      'migration:show': typeorm('migration:show'),
      'migration:generate': typeorm('migration:generate'),
      'migration:check': typeorm(`migration:generate ${migrations}/pending --check`),
      openapi: 'bun src/openapi.ts',
    };
  }
  const typeorm = (command: string) =>
    `nest build && node --env-file-if-exists=.env ./node_modules/typeorm/cli.js ${command} -d dist/${DATA_SOURCE}.js`;
  return {
    'migration:run': typeorm('migration:run'),
    'migration:revert': typeorm('migration:revert'),
    'migration:show': typeorm('migration:show'),
    'migration:generate': typeorm('migration:generate'),
    'migration:check': typeorm(`migration:generate ${migrations}/pending --check`),
    openapi: 'nest build && node dist/openapi.js',
  };
}

/**
 * npm runs the compiled service with Node; Bun runs the TypeScript sources
 * directly and loads .env itself.
 */
function scripts(options: SkeletonOptions): Record<string, string> {
  const common = {
    typecheck: 'tsc --noEmit',
    lint: 'oxlint src',
    format: 'prettier --write "src/**/*.ts"',
  };
  const ddd = options.ddd ? dddScripts(options.packageManager) : {};
  if (options.packageManager === 'bun') {
    return {
      start: 'bun src/main.ts',
      'start:dev': 'bun --watch src/main.ts',
      'start:prod': 'bun src/main.ts',
      ...common,
      test: 'bun test',
      ...ddd,
    };
  }
  return {
    build: 'nest build',
    start: 'nest start --env-file .env',
    'start:dev': 'nest start --watch --env-file .env',
    'start:debug': 'nest start --debug --watch --env-file .env',
    'start:prod': 'node dist/main',
    ...common,
    test: 'node --experimental-vm-modules ./node_modules/jest/bin/jest.js',
    ...ddd,
  };
}

export function packageManifest(options: SkeletonOptions): object {
  return {
    name: options.name,
    version: '0.1.0',
    private: true,
    license: 'UNLICENSED',
    ...(options.packageManager === 'npm' ? { engines: { node: '^22.13.0 || >=24.11.0' } } : {}),
    scripts: scripts(options),
    dependencies: dependencies(options),
    devDependencies: devDependencies(options),
  };
}

/** Strict compiler settings; nodenext without "type": "module" still emits CommonJS. */
export function tsconfig(options: SkeletonOptions): object {
  return {
    compilerOptions: {
      module: 'nodenext',
      moduleResolution: 'nodenext',
      resolvePackageJsonExports: true,
      target: 'ES2023',
      lib: ['ES2023'],
      // Bun's test globals (describe, it, expect) come from bun-types/test-globals.
      types:
        options.packageManager === 'bun'
          ? ['bun-types', 'bun-types/test-globals']
          : ['node', 'jest'],
      strict: true,
      noUncheckedIndexedAccess: true,
      noImplicitOverride: true,
      noFallthroughCasesInSwitch: true,
      experimentalDecorators: true,
      emitDecoratorMetadata: true,
      esModuleInterop: true,
      // ts-jest needs it with nodenext; the generated code type-checks either way.
      isolatedModules: true,
      skipLibCheck: true,
      sourceMap: true,
      incremental: true,
      outDir: './dist',
      rootDir: '.',
      ...(options.ddd ? { paths: options.aliases } : {}),
    },
    include: ['src', 'test'],
  };
}

export interface SkeletonFile {
  /** Path relative to the project directory. */
  file: string;
  content: string;
}

function json(value: object): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

async function render(template: string, data: object): Promise<string> {
  const source = await fs.readFile(path.join(BUILT_IN_TEMPLATES, template), 'utf-8');
  return Handlebars.compile(source, { noEscape: true })(data);
}

/** Every file of a new project except the shared kernel and platform. */
export async function projectSkeleton(options: SkeletonOptions): Promise<SkeletonFile[]> {
  const bun = options.packageManager === 'bun';
  const data = {
    projectName: options.name,
    databaseName: options.name.replace(/-/g, '_'),
    install: bun ? 'bun install' : 'npm install',
    run: bun ? 'bun run' : 'npm run',
    ddd: options.ddd,
  };
  const files: SkeletonFile[] = [
    { file: 'package.json', content: json(packageManifest(options)) },
    { file: 'tsconfig.json', content: json(tsconfig(options)) },
    { file: '.gitignore', content: await render('project/gitignore.hbs', data) },
    { file: '.prettierrc', content: json({ printWidth: 120, trailingComma: 'all' }) },
    { file: 'README.md', content: await render('project/README.md.hbs', data) },
    { file: 'src/app.module.ts', content: await render('project/app.module.ts.hbs', data) },
    {
      file: 'src/main.ts',
      content: await render(
        options.ddd ? 'project/main.ts.hbs' : 'project/plain-main.ts.hbs',
        data,
      ),
    },
    ...(options.ddd
      ? [{ file: 'src/openapi.ts', content: await render('project/openapi.ts.hbs', data) }]
      : []),
  ];
  if (!bun) {
    files.push(
      {
        file: 'tsconfig.build.json',
        content: json({
          extends: './tsconfig.json',
          compilerOptions: { rootDir: './src' },
          include: ['src'],
          exclude: ['node_modules', 'test', 'dist', '**/*.spec.ts'],
        }),
      },
      {
        file: 'nest-cli.json',
        content: json({
          $schema: 'https://json.schemastore.org/nest-cli',
          sourceRoot: 'src',
          compilerOptions: { deleteOutDir: true },
        }),
      },
      { file: 'jest.config.ts', content: await render('project/jest.config.ts.hbs', data) },
    );
  }
  if (options.ddd) {
    const environment = await render('project/env.example.hbs', data);
    files.push(
      { file: '.env.example', content: environment },
      { file: '.env', content: environment },
      { file: 'CLAUDE.md', content: await render('ai-context/CLAUDE.md.hbs', data) },
      { file: 'docs/conventions.md', content: await render('ai-context/conventions.md.hbs', data) },
    );
  }
  return files;
}
