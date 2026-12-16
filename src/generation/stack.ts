import * as fs from 'fs-extra';
import * as path from 'path';

/**
 * The package versions the generated code is built and checked against.
 * Each range keeps a project inside the major it was tested on; npm and Bun
 * still pick the newest release within it.
 */
const NEST_12 = {
  '@nestjs/common': '^12.7.2',
  '@nestjs/core': '^12.7.2',
  '@nestjs/platform-express': '^12.7.2',
  '@nestjs/cqrs': '^12.1.3',
  '@nestjs/swagger': '^12.1.3',
  '@nestjs/typeorm': '^12.0.3',
  '@nestjs/testing': '^12.7.2',
  '@nestjs/cli': '^12.0.15',
  typeorm: '^1.1.4',
  'class-validator': '^0.15.1',
} as const;

/** The previous Nest major, for projects that have not moved to Nest 12 yet. */
const NEST_11 = {
  '@nestjs/common': '^11.1.0',
  '@nestjs/core': '^11.1.0',
  '@nestjs/platform-express': '^11.1.0',
  '@nestjs/cqrs': '^11.0.3',
  '@nestjs/swagger': '^11.2.0',
  '@nestjs/typeorm': '^11.0.0',
  '@nestjs/testing': '^11.1.0',
  '@nestjs/cli': '^11.0.7',
  typeorm: '^0.3.24',
  'class-validator': '^0.14.2',
} as const;

const COMMON = {
  'class-transformer': '^0.5.1',
  pg: '^8.23.1',
  'reflect-metadata': '^0.2.2',
  rxjs: '^7.8.2',
  // uuid 12 and later ship ES modules only, which Jest's CommonJS loader cannot require.
  uuid: '^11.1.0',
  typescript: '^6.0.3',
  '@types/node': '^24.0.0',
  '@types/express': '^5.0.6',
  'bun-types': '^1.4.5',
  '@types/jest': '^30.0.0',
  '@types/supertest': '^7.2.1',
  jest: '^30.5.2',
  'ts-jest': '^29.4.15',
  'ts-node': '^10.9.2',
  supertest: '^7.3.2',
  oxlint: '^1.98.0',
  prettier: '^3.10.3',
} as const;

export type StackPackage = keyof typeof NEST_12 | keyof typeof COMMON;

export type Stack = Readonly<Record<StackPackage, string>>;

/** The stack for a project on the given Nest major (12 for a new project). */
export function stackFor(nestMajor: number): Stack {
  return { ...COMMON, ...(nestMajor === 11 ? NEST_11 : NEST_12) };
}

/** `name@range` for each package, as npm install and bun add take them. */
export function withVersions(stack: Stack, packages: readonly StackPackage[]): string[] {
  return packages.map((name) => `${name}@${stack[name]}`);
}

/** The runtime packages the shared kernel and platform import. */
export const FOUNDATION_PACKAGES: readonly StackPackage[] = [
  '@nestjs/cqrs',
  '@nestjs/swagger',
  '@nestjs/typeorm',
  'typeorm',
  'pg',
  'class-validator',
  'class-transformer',
  'uuid',
];

/** The Nest major a project depends on, read from its package.json; 12 when unknown. */
export async function projectNestMajor(projectDir: string): Promise<number> {
  try {
    const manifest = await fs.readJson(path.join(projectDir, 'package.json'));
    const range: unknown =
      manifest?.dependencies?.['@nestjs/core'] ?? manifest?.devDependencies?.['@nestjs/core'];
    const major = typeof range === 'string' ? /(\d+)/.exec(range)?.[1] : undefined;
    return major === undefined ? 12 : Number(major);
  } catch {
    return 12;
  }
}

/** The foundation packages, at the versions that match the project's Nest major. */
export async function foundationDependencies(projectDir: string): Promise<string[]> {
  return withVersions(stackFor(await projectNestMajor(projectDir)), FOUNDATION_PACKAGES);
}
