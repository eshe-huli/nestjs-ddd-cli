import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import * as fs from 'fs-extra';

const cli = resolve(__dirname, '../../dist/index.js');
const oldHandler = 'src/orders/commands/handlers/place.command-handler.ts';
const orders = 'src/modules/orders';
const commands = `${orders}/application/commands`;

describe('ddd migrate', () => {
  let workspace: string;
  let app: string;

  beforeEach(() => {
    workspace = fs.mkdtempSync(join(tmpdir(), 'ddd-migrate-'));
    app = join(workspace, 'api');
    fs.outputFileSync(join(workspace, 'shared/id.ts'), 'export type OrderId = string;');
    fs.outputJsonSync(join(app, '.dddrc.json'), { layout: 3, orm: 'typeorm' });
    fs.outputFileSync(
      join(app, 'src/main.ts'),
      "export { OrdersModule } from './orders/orders.module';",
    );
    fs.outputFileSync(
      join(app, 'src/orders/orders.module.ts'),
      `
      import { Module } from '@nestjs/common';
      import { PlaceHandler } from './commands/handlers/place.command-handler';
      const clock = { provide: 'CLOCK', useValue: 1 };
      @Module({ providers: [clock, PlaceHandler] })
      export class OrdersModule {}
    `,
    );
    fs.outputFileSync(
      join(app, 'src/orders/commands/place.command.ts'),
      'export class PlaceCommand {}',
    );
    fs.outputFileSync(
      join(app, oldHandler),
      `
      import type { OrderId } from '../../../../../shared/id';
      import { PlaceCommand } from '../place.command';
      export class PlaceHandler {
        execute(command: PlaceCommand, id: OrderId) { return { command, id }; }
      }
    `,
    );
  });

  afterEach(() => fs.removeSync(workspace));

  function run(args: string[] = [], status = 0) {
    const result = spawnSync(
      process.execPath,
      [cli, 'migrate', '--json', '--path', 'api', '--adopt', 'src/orders=orders', ...args],
      { cwd: workspace, encoding: 'utf8' },
    );
    if (result.error) throw result.error;
    if (result.status !== status) throw new Error(result.stderr || result.stdout);
    return JSON.parse(result.stdout);
  }

  function contents(dir = workspace): Record<string, string> {
    const files: Record<string, string> = {};
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = join(dir, entry.name);
      if (entry.isDirectory()) Object.assign(files, contents(file));
      else files[file] = fs.readFileSync(file, 'utf8');
    }
    return files;
  }

  it('previews, adopts and rewires a feature once while preserving its workspace imports', () => {
    const before = contents();
    const preview = run();
    expect(preview).toMatchObject({
      applied: false,
      errors: 0,
      planId: expect.any(String),
      moves: expect.arrayContaining([
        { from: oldHandler, to: `${commands}/place.handler.ts`, role: 'commandHandler' },
      ]),
      imports: { rebased: 1 },
      issues: expect.arrayContaining([
        expect.objectContaining({
          severity: 'warning',
          reason: expect.stringContaining('outside the project'),
        }),
      ]),
    });
    expect(contents()).toEqual(before);

    expect(run(['--apply', '--expect', preview.planId])).toMatchObject({
      applied: true,
      errors: 0,
      planId: preview.planId,
    });
    expect(fs.readJsonSync(join(app, '.dddrc.json'))).toMatchObject({
      layout: 4,
      foundation: 'project',
      orm: 'typeorm',
    });
    const read = (name: string) => fs.readFileSync(join(app, name), 'utf8');
    expect(fs.existsSync(join(app, oldHandler))).toBe(false);
    expect(read('src/main.ts')).toContain('./modules/orders/orders.module');
    expect(read(`${orders}/orders.module.ts`)).toContain('[clock, ...CommandHandlers]');
    expect(read(`${commands}/index.ts`)).toContain('./place.handler');
    expect(read(`${commands}/index.ts`)).toMatch(/CommandHandlers\s*=\s*\[\s*PlaceHandler,?\s*\]/);
    expect(read(`${commands}/place.handler.ts`)).toContain("from './place.command'");
    expect(read(`${commands}/place.handler.ts`)).toContain("from '../../../../../../shared/id'");
    expect(read('../shared/id.ts')).toBe(before[join(workspace, 'shared/id.ts')]);
    const after = contents();
    expect(run()).toMatchObject({ errors: 0, moves: [], changes: [] });
    expect(contents()).toEqual(after);
  });

  it('refuses a stale preview without overwriting an intervening source edit', () => {
    const preview = run();
    fs.appendFileSync(join(app, oldHandler), '\nexport const revision = 2;');
    const before = contents();
    expect(run(['--apply', '--expect', preview.planId], 1)).toMatchObject({
      applied: false,
      error: expect.stringContaining('preview changed'),
    });
    expect(contents()).toEqual(before);
  });

  it('leaves the entire project untouched when a handler destination is occupied', () => {
    fs.outputFileSync(
      join(app, 'src/orders/application/commands/place.handler.ts'),
      'export class Existing {}',
    );
    const before = contents();
    expect(run(['--apply'], 1)).toMatchObject({
      applied: false,
      issues: expect.arrayContaining([
        expect.objectContaining({
          severity: 'error',
          file: oldHandler,
          reason: `Destination ${commands}/place.handler.ts already exists.`,
        }),
      ]),
    });
    expect(contents()).toEqual(before);
  });
});
