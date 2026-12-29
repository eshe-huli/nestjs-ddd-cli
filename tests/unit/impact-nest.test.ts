import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { spawnSync } from 'child_process';
import * as fs from 'fs-extra';
import * as path from 'path';
import * as ts from 'typescript';
import { removeServices, service } from '../service-fixture';

const root = path.resolve(__dirname, '../..');

/** The CLI as it is published: `npm test` builds it first. */
const ddd = (...args: string[]): { status: number | null; out: string } => {
  const run = spawnSync(process.execPath, [path.join(root, 'dist/index.js'), ...args], {
    encoding: 'utf-8',
    env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' },
  });
  return { status: run.status, out: run.stdout + run.stderr };
};

describe("ddd impact against NestJS's own graph", () => {
  let dir = '';
  const source = `
    import 'reflect-metadata';
    import { Inject, Injectable, Module } from '@nestjs/common';
    export const CLOCK = Symbol('CLOCK');
    export const NOW = Symbol('NOW');
    export const LIMIT = Symbol('LIMIT');
    export interface ClockPort { now(): Date; }
    @Injectable() export class SystemClock implements ClockPort {
      constructor() { throw new Error('a preview must create nothing'); }
      now() { return new Date(); }
    }
    @Injectable() export class FixedClock implements ClockPort { now() { return new Date(0); } }
    @Injectable() export class Greeter {
      constructor(
        @Inject(CLOCK) readonly clock: ClockPort,
        @Inject(NOW) readonly again: ClockPort,
        readonly fixed: FixedClock,
        @Inject(LIMIT) readonly limit: number,
      ) {}
    }
    @Injectable() export class Forgotten { constructor(readonly fixed: FixedClock) {} }
    @Module({ providers: [
      SystemClock, FixedClock, Greeter,
      { provide: CLOCK, useClass: SystemClock },
      { provide: NOW, useExisting: SystemClock },
      { provide: LIMIT, useValue: 3 },
    ] }) export class AppModule {}`;

  beforeAll(() => {
    dir = service('greeter', { 'src/app.module.ts': source });
    fs.ensureSymlinkSync(path.join(root, 'node_modules'), path.join(dir, 'node_modules'));
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        experimentalDecorators: true,
        emitDecoratorMetadata: true,
      },
    });
    fs.outputFileSync(path.join(dir, 'dist/app.module.js'), outputText);
  });
  afterAll(removeServices);

  it('agrees on every class, without creating one', () => {
    const { status, out } = ddd('impact', 'nest', '-p', dir);

    expect(out).toContain('3 of 3 constructor arguments agree with NestJS in greeter');
    expect(out).toContain('1 value or factory has no class to compare');
    expect(out).toContain('Forgotten is in no module that NestJS loads');
    expect(status).toBe(0);
  });

  it('shows where the code and NestJS differ, and fails', () => {
    const file = path.join(dir, 'src/app.module.ts');
    fs.writeFileSync(
      file,
      source.replace(
        'provide: CLOCK, useClass: SystemClock',
        'provide: CLOCK, useClass: FixedClock',
      ),
    );
    const { status, out } = ddd('impact', 'nest', '-p', dir);
    fs.writeFileSync(file, source);

    expect(out).toContain('Greeter asks for CLOCK');
    expect(out).toContain('the source says FixedClock, NestJS says SystemClock');
    expect(status).toBe(1);
  });

  it('exits with 1 when a rule is broken, and with --strict when one is unclear', () => {
    const route = (body: string): Record<string, string> => ({
      'src/api.ts': `import { Controller, Post } from '@nestjs/common';
        import type { DataSource } from 'typeorm';
        @Controller() export class Api {
          constructor(private readonly source: DataSource, private readonly work: () => void) {}
          @Post() run() { return this.source.transaction(async () => { ${body} }); }
        }`,
    });
    const broken = service('broken', route("await fetch('https://a.b/c');"));
    const unclear = service('unclear', route('this.work();'));
    const fine = service('fine', route(''));

    expect(ddd('impact', 'rules', '-p', broken)).toMatchObject({ status: 1 });
    expect(ddd('impact', 'rules', '-p', fine)).toMatchObject({ status: 0 });
    const plain = ddd('impact', 'rules', '-p', unclear);
    expect(plain.status).toBe(0);
    expect(plain.out).toContain("0 places break a rule, 1 can't be confirmed");
    expect(ddd('impact', 'rules', '-p', unclear, '--strict')).toMatchObject({ status: 1 });
  });
});
