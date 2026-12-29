import { afterEach, describe, expect, it } from '@jest/globals';
import * as fs from 'fs-extra';
import * as path from 'path';
import { analyzeDependencies } from '../../src/commands/dependency-graph';
import { mergeGraphs, readGraph } from '../../src/impact/exchange';
import { modulesImportedBy } from '../../src/impact/imports';
import type { ImpactGraph } from '../../src/impact/model';
import { sliceGraph } from '../../src/impact/query';
import { renderGraph } from '../../src/impact/render';
import { moduleRelations } from '../../src/impact/relations';
import { scanProject } from '../../src/impact/scan';
import { removeServices, service } from '../service-fixture';

const local = (id: string): string => id.split(':').slice(1).join(':').replace('function:', '');
const relations = (graph: ImpactGraph, kind: string): string[] => [
  ...new Set(
    graph.edges
      .filter((edge) => edge.kind === kind)
      .map((edge) => `${local(edge.from)} ${local(edge.to)}`)
      .sort(),
  ),
];

describe('the impact reader', () => {
  afterEach(removeServices);

  it.each([
    [
      'Drizzle',
      `import { pgTable } from 'drizzle-orm/pg-core';
       import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
       const users = pgTable('app_users', {});
       export async function run(db: NodePgDatabase) {
         await db.select().from(users);
         await db.insert(users).values({});
       }`,
      ['run table:app_users'],
      ['run table:app_users'],
    ],
    [
      'Kysely',
      `import type { Kysely } from 'kysely';
       export async function run(db: Kysely<any>) {
         await db.selectFrom('users as u').innerJoin('teams', 'a', 'b').execute();
         await db.updateTable('users').set({}).execute();
         await db.with('recent', (q) => q.selectFrom('users')).selectFrom('recent').execute();
       }`,
      ['run table:teams', 'run table:users'],
      ['run table:users'],
    ],
    [
      'SQL',
      `export async function run(pool: any, name: string) {
         await pool.query('SELECT * FROM users u JOIN teams t ON true');
         await pool.query('UPDATE audit.users SET a = $1', [name]);
       }`,
      ['run table:teams', 'run table:users'],
      ['run table:audit.users'],
    ],
    [
      'TypeORM',
      `import { Entity, type EntityManager } from 'typeorm';
       @Entity('users') class User {}
       export async function run(manager: EntityManager) {
         await manager.findOne(User, {});
         await manager.getRepository(User).createQueryBuilder().update().set({}).execute();
       }`,
      ['run table:users'],
      ['run table:users'],
    ],
  ])('reads the tables of %s', (_name, text, reads, writes) => {
    const graph = scanProject(service('data', { 'src/run.ts': text }));

    expect(graph.unresolved).toEqual([]);
    expect(relations(graph, 'reads')).toEqual(reads);
    expect(relations(graph, 'writes')).toEqual(writes);
  });

  it('reads the tables of Prisma from its schema', () => {
    const graph = scanProject(
      service('data', {
        'prisma/schema.prisma': 'model UserAccount {\n  id String\n  @@map("user_accounts")\n}\n',
        'src/run.ts': `import { PrismaClient } from '@prisma/client';
          const prisma = new PrismaClient();
          export async function run() {
            await prisma.userAccount.findMany();
            await prisma.userAccount.create({});
          }`,
      }),
    );

    expect(relations(graph, 'reads')).toEqual(['run table:user_accounts']);
    expect(relations(graph, 'writes')).toEqual(['run table:user_accounts']);
  });

  it('says so when a table is only known at run time', () => {
    const graph = scanProject(
      service('data', {
        'src/run.ts': `export async function run(pool: any, table: string) {
          await pool.query(\`DELETE FROM \${table}\`);
        }`,
      }),
    );

    expect(graph.unresolved).toMatchObject([
      { reason: 'SQL includes a dynamic or unrecognized target' },
    ]);
    expect(graph.flows?.['data:function:run']).toMatchObject([{ kind: 'unsure', touch: 'writes' }]);
  });

  it('names the system, method and path of a request', () => {
    const graph = scanProject(
      service(
        'calls',
        {
          'src/run.ts': `import axios from 'axios';
            import { LedgerSdk } from './sdk';
            export async function a() { await fetch('https://pay.example.com/v1/pay', { method: 'POST' }); }
            export async function b() { await axios.get('https://bank.example.com/accounts?x=1'); }
            export async function c(sdk: LedgerSdk) { await sdk.lookup('1'); }`,
          'src/sdk.ts': 'export declare class LedgerSdk { lookup(id: string): Promise<void>; }',
        },
        { impact: { network: ['LedgerSdk'] } },
      ),
    );

    expect(relations(graph, 'requests')).toEqual([
      'a http:POST pay.example.com/v1/pay',
      'b http:GET bank.example.com/accounts',
    ]);
    // An SDK's address can't be read, only that the call leaves the service.
    expect(graph.flows?.['calls:function:c']).toMatchObject([
      { kind: 'unsure', touch: 'requests', name: 'LedgerSdk' },
    ]);
  });

  it('keeps the calls it could not follow, with the reason', () => {
    const graph = scanProject(
      service('gaps', {
        'src/run.ts': `import { Inject } from '@nestjs/common';
          export const RATES = Symbol('RATES');
          export interface RatesPort { today(): Promise<number>; }
          export class Quote {
            constructor(@Inject(RATES) private readonly rates: RatesPort) {}
            make() { return this.rates.today(); }
          }`,
      }),
    );

    expect(graph.unresolved).toMatchObject([
      { reason: 'No static provider implementation for port method' },
    ]);
  });

  it('leaves out calls that run no code of the project', () => {
    const graph = scanProject(
      service('quiet', {
        'src/run.ts': `import { z } from 'zod';
          const shape = z.object({ id: z.string() });
          export async function run(text: string, work: (id: string) => void) {
            const response: Response = await fetch('https://a.example.com/b');
            const { id } = shape.parse(JSON.parse(await response.text()));
            [id].map((value) => value.trim()).forEach((value) => work(value));
            missing(text);
          }
          declare const missing: any;`,
      }),
    );

    expect(graph.unresolved.map((item) => [item.line, item.reason])).toEqual([
      [7, 'No static call target'],
    ]);
  });

  it('asks every class that implements a type nothing binds', () => {
    const graph = scanProject(
      service('parts', {
        'src/run.ts': `
          export interface Store { save(): Promise<void>; }
          export class FileStore implements Store { async save() {} }
          export class SqlStore implements Store { async save() {} }
          export async function run(store: Store) { await store.save(); }`,
      }),
    );

    expect(relations(graph, 'calls')).toEqual(['run FileStore.save', 'run SqlStore.save']);
    expect(graph.edges.map((edge) => edge.evidence)).toEqual(['possible', 'possible']);
  });

  it('finds the topics of a consumer module and of an outbox', () => {
    const graph = scanProject(
      service('stock', {
        'src/stock.ts': `
          import { Module } from '@nestjs/common';
          export class Placed { async handle(): Promise<void> {} }
          export class KafkaConsumerModule { static register(a: unknown, b: unknown) { return {}; } }
          @Module({ imports: [KafkaConsumerModule.register({ topics: ['orders.placed'] }, Placed)] })
          export class StockModule {}
          export async function hold(outbox: any, manager: any) {
            await outbox.add([{ name: 'stock.held', payload: {} }], manager);
          }`,
      }),
    );

    expect(relations(graph, 'consumes')).toEqual(['topic:orders.placed consumer:orders.placed']);
    expect(relations(graph, 'enters')).toEqual(['consumer:orders.placed Placed.handle']);
    expect(relations(graph, 'publishes')).toEqual(['hold topic:stock.held']);
  });

  const handed = {
    'src/run.ts': `import type { DataSource } from 'typeorm';
      export class Results {
        constructor(private readonly source: DataSource) {}
        async saveOnce(make: () => Promise<Response>): Promise<void> {
          await this.source.transaction(async (manager) => {
            await make();
            await manager.query('INSERT INTO results (id) VALUES (1)');
          });
        }
      }
      export async function run(results: Results) {
        await results.saveOnce(() => fetch('https://a.example.com/b'));
      }`,
  };

  it('draws a function that is handed on where it runs, inside the transaction', () => {
    const graph = scanProject(service('draw', handed));
    const root = 'draw:function:run';
    const drawing = JSON.parse(
      renderGraph(sliceGraph(graph, [root], 'down'), {
        format: 'json',
        level: 'function',
        root,
        sequence: true,
      }),
    ) as { steps: { type: string; link?: { kind: string }; frame?: { kind: string } }[] };

    expect(
      drawing.steps.map((step) => step.link?.kind ?? `${step.type} ${step.frame?.kind}`),
    ).toEqual(['calls', 'begin transaction', 'requests', 'writes', 'end transaction']);
  });

  it('keeps the order of steps through a file, a merge and a part of the graph', () => {
    const graph = scanProject(service('draw', handed));
    const file = path.join(service('out', {}), 'graph.json');
    fs.writeFileSync(file, renderGraph(graph, { format: 'json', level: 'function' }));
    const read = readGraph(file);
    expect(read.flows).toEqual(graph.flows);

    const other = scanProject(service('other', handed));
    expect(Object.keys(mergeGraphs([read, other]).flows ?? {})).toHaveLength(4);
    // An older export has no order of steps: a merge must not claim that nothing happens there.
    const { flows: _flows, ...old } = other;
    expect(mergeGraphs([read, old]).flows).toBeUndefined();

    // Seen upwards from the table, `run` lost its request, and with it its order.
    const upwards = sliceGraph(graph, ['draw:table:results'], 'up');
    expect(Object.keys(upwards.flows ?? {})).toEqual(['draw:function:Results.saveOnce']);

    const text = fs.readFileSync(file, 'utf8');
    expect(text).not.toContain('INSERT INTO');
    fs.writeFileSync(file, text.replace('"links": [', '"links": [ 99, '));
    expect(() => readGraph(file)).toThrow('Invalid order of steps');
  });

  const twoModules = {
    'src/modules/fees/fees.module.ts': `
      import { Module } from '@nestjs/common';
      import { FEES } from './fees.port';
      import { Fees } from './fees';
      @Module({ providers: [{ provide: FEES, useClass: Fees }], exports: [FEES] })
      export class FeesModule {}`,
    'src/modules/fees/fees.port.ts': `
      export const FEES = Symbol('FEES');
      export interface FeesPort { quote(): number; }`,
    'src/modules/fees/fees.ts': `
      import type { FeesPort } from './fees.port';
      export class Fees implements FeesPort { quote() { return 1; } }`,
    'src/modules/orders/orders.module.ts': `
      // import { Old } from "@modules/old/old";
      import { Module } from '@nestjs/common';
      import { Orders } from './orders';
      @Module({ providers: [Orders] }) export class OrdersModule {}`,
    'src/modules/orders/orders.ts': `
      import { Inject } from '@nestjs/common';
      import {
        FEES,
        type FeesPort,
      } from '@modules/fees/fees.port';
      export class Orders {
        constructor(@Inject(FEES) private readonly fees: FeesPort) {}
        total() { return this.fees.quote(); }
      }`,
  };
  const paths = JSON.stringify({
    compilerOptions: { paths: { '@modules/*': ['./src/modules/*'] } },
  });

  it('says how modules use each other when the code runs', () => {
    const graph = scanProject(service('shop', { ...twoModules, 'tsconfig.json': paths }));

    expect(moduleRelations(graph)).toEqual([
      { from: 'orders', to: 'fees', kind: 'uses', through: ['FEES.quote'] },
    ]);
  });

  it('gives ddd deps the imports of a module, and what runs between modules beside them', async () => {
    const dir = service('shop', { ...twoModules, 'tsconfig.json': paths });
    const modules = path.join(dir, 'src/modules');

    // The import inside a comment is no dependency.
    expect(modulesImportedBy(path.join(modules, 'orders'), 'orders', modules)).toEqual(['fees']);

    await analyzeDependencies(dir, { format: 'json', output: 'deps.json' });
    const report = fs.readJsonSync(path.join(dir, 'deps.json'));
    expect(report.edges).toEqual([{ from: 'orders', to: 'fees', type: 'import' }]);
    expect(report.metrics).toMatchObject({ totalModules: 2, totalEdges: 1, orphanModules: [] });
    expect(report.relations).toMatchObject([
      { from: 'orders', to: 'fees', through: ['FEES.quote'] },
    ]);
  });
});
