import { describe, expect, it } from '@jest/globals';
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { initMonorepo, addWorkspace } from '../../src/commands/monorepo';
import { stackFor } from '../../src/generation/stack';

describe('monorepo generator stack', () => {
  it.each(['npm', 'yarn', 'pnpm'] as const)(
    'uses the shared Nest 12 stack and local workspace protocol for %s',
    async (packageManager) => {
      const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'ddd-monorepo-'));
      try {
        await initMonorepo('sample', { path: parent, packageManager });
        const root = path.join(parent, 'sample');
        const manifest = await fs.readJson(path.join(root, 'package.json'));
        const app = await fs.readJson(path.join(root, 'apps/api/package.json'));
        const lib = await fs.readJson(path.join(root, 'libs/common/package.json'));
        const tsconfig = await fs.readJson(path.join(root, 'tsconfig.base.json'));
        const stack = stackFor(12);
        const workspaceVersion = packageManager === 'pnpm' ? 'workspace:*' : lib.version;
        expect(manifest.engines.node).toBe('^22.13.0 || >=24.11.0');
        expect(manifest.packageManager).toMatch(new RegExp(`^${packageManager}@`));
        expect(manifest.devDependencies.turbo).toBe('2.11.18');
        expect(await fs.readJson(path.join(root, 'turbo.json'))).toHaveProperty('tasks.build');
        expect(await fs.readFile(path.join(root, '.nvmrc'), 'utf8')).toBe('24');
        for (const name of [
          '@nestjs/common',
          '@nestjs/core',
          '@nestjs/platform-express',
        ] as const) {
          expect(app.dependencies[name]).toBe(stack[name]);
        }
        expect(app.devDependencies['@nestjs/cli']).toBe(stack['@nestjs/cli']);
        expect(app.devDependencies['@nestjs/testing']).toBe(stack['@nestjs/testing']);
        expect(app.dependencies['@libs/common']).toBe(workspaceVersion);
        expect(app.dependencies['@libs/domain']).toBe(workspaceVersion);
        expect(manifest.devDependencies.typescript).toBe(stack.typescript);
        expect(app.devDependencies.typescript).toBe(stack.typescript);
        expect(lib.devDependencies.typescript).toBe(stack.typescript);
        expect(tsconfig.compilerOptions.moduleResolution).toBe('nodenext');
        expect(tsconfig.compilerOptions).not.toHaveProperty('baseUrl');
        await addWorkspace(root, 'app', 'worker');
        const added = await fs.readJson(path.join(root, 'apps/worker/package.json'));
        expect(added.dependencies).toEqual(app.dependencies);
        expect(added.devDependencies).toEqual(app.devDependencies);
      } finally {
        await fs.remove(parent);
      }
    },
  );
});
