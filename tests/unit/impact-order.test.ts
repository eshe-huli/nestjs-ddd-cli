import { afterEach, describe, expect, it } from '@jest/globals';
import { mergeGraphs } from '../../src/impact/exchange';
import { checkOrder, type OrderReport } from '../../src/impact/rules';
import { scanProject } from '../../src/impact/scan';
import { removeServices, service } from '../service-fixture';

const check = (files: Record<string, string>, config?: object): OrderReport =>
  checkOrder(scanProject(service('risk', files, config)));
const short = (report: OrderReport): string[] =>
  report.findings.map((f) => `${f.verdict}: ${f.rule}: ${f.by}: ${f.what}`);

/** Route handlers in one controller: each method body is one request. */
const routes = (bodies: Record<string, string>, rest = ''): Record<string, string> => ({
  'src/api.controller.ts': `
    import { Controller, Post } from '@nestjs/common';
    import type { DataSource } from 'typeorm';
    declare const pool: any;
    declare const flag: boolean;
    ${rest}
    @Controller() export class Api {
      constructor(private readonly dataSource: DataSource) {}
      ${Object.entries(bodies)
        .map(([name, body]) => `@Post('${name}') async ${name}(): Promise<void> { ${body} }`)
        .join('\n')}
    }`,
});
const PAY = "await fetch('https://pay.example.com/pay', { method: 'POST' });";
const CLAIM = "await pool.query('INSERT INTO operation_receipts (id) VALUES (1)');";
const write = (table: string): string => `await pool.query('UPDATE ${table} SET a = 1');`;

describe('the order rules', () => {
  afterEach(removeServices);

  /**
   * The repository opens a transaction and runs a function it is handed,
   * and that function reads from another service over HTTP.
   */
  const checking = (useCase: string, repository: string): Record<string, string> => ({
    'src/registry.ts': `
      export const REGISTRY = Symbol('REGISTRY');
      export interface RegistryPort { readBusiness(id: string): Promise<string>; }
      export class RegistryHttpClient implements RegistryPort {
        async readBusiness(id: string): Promise<string> {
          const answer = await fetch(\`https://registry.example.com/businesses/\${id}\`);
          return answer.text();
        }
      }`,
    'src/check-result.repository.ts': `
      import type { DataSource } from 'typeorm';
      export class CheckResultRepository {
        constructor(private readonly dataSource: DataSource) {}
        ${repository}
      }`,
    'src/check.controller.ts': `
      import { Controller, Inject, Post } from '@nestjs/common';
      import { REGISTRY, type RegistryPort } from './registry';
      import { CheckResultRepository } from './check-result.repository';
      @Controller('checks') export class CheckController {
        constructor(
          private readonly results: CheckResultRepository,
          @Inject(REGISTRY) private readonly registry: RegistryPort,
        ) {}
        @Post() async run(id: string): Promise<void> { ${useCase} }
      }`,
    'src/app.module.ts': `
      import { Module } from '@nestjs/common';
      import { REGISTRY, RegistryHttpClient } from './registry';
      import { CheckController } from './check.controller';
      import { CheckResultRepository } from './check-result.repository';
      @Module({
        controllers: [CheckController],
        providers: [CheckResultRepository, { provide: REGISTRY, useClass: RegistryHttpClient }],
      }) export class AppModule {}`,
  });
  const before = checking(
    'await this.results.saveOnce(id, () => this.registry.readBusiness(id));',
    `async saveOnce(id: string, makeResults: () => Promise<string>): Promise<void> {
       await this.dataSource.transaction(async (manager) => {
         await manager.query('SELECT id FROM checks FOR UPDATE');
         const results = await makeResults();
         await manager.query('INSERT INTO check_results (id, body) VALUES ($1, $2)', [id, results]);
       });
     }`,
  );
  const after = checking(
    `const results = await this.registry.readBusiness(id);
     await this.results.saveOnce(id, results);`,
    `async saveOnce(id: string, results: string): Promise<void> {
       await this.dataSource.transaction(async (manager) => {
         await manager.query('SELECT id FROM checks FOR UPDATE');
         await manager.query('INSERT INTO check_results (id, body) VALUES ($1, $2)', [id, results]);
       });
     }`,
  );

  it('finds a network call hidden in a function that a transaction runs', () => {
    const report = check(before);

    expect(report.findings).toMatchObject([
      {
        rule: 'no-network-in-transaction',
        verdict: 'broken',
        by: 'RegistryHttpClient.readBusiness',
        what: 'HTTP GET registry.example.com/businesses/:param',
        file: 'src/registry.ts',
        entries: ['risk POST /checks'],
        through: [
          'CheckController.run',
          'CheckResultRepository.saveOnce',
          'RegistryHttpClient.readBusiness',
        ],
      },
    ]);
    expect(report.findings[0]?.why).toContain('src/check-result.repository.ts:6');
  });

  it('stays quiet once the network call happens before the transaction', () => {
    expect(short(check(after))).toEqual([]);
  });

  it("says it can't confirm when a call inside a transaction is lost", () => {
    const { 'src/app.module.ts': _module, ...unbound } = before;
    const report = check(unbound);

    expect(short(report)).toEqual([
      "can't confirm: no-network-in-transaction: CheckController.run: REGISTRY, which nothing the reader can see answers",
    ]);
    expect(report.withLostCalls).toBe(1);
  });

  it('sees every way a transaction is opened', () => {
    const report = check(
      routes(
        {
          runner: `const runner = this.dataSource.createQueryRunner();
            await runner.startTransaction(); ${PAY} await runner.commitTransaction();`,
          after: `const runner = this.dataSource.createQueryRunner();
            await runner.startTransaction(); await runner.commitTransaction(); ${PAY}`,
          kysely: `await db.transaction().execute(async () => { ${PAY} });`,
          prisma: `await prisma.$transaction(async () => { ${PAY} });`,
          sql: `await pool.query('BEGIN'); ${PAY} await pool.query('COMMIT');`,
          committed: `await pool.query('BEGIN'); await pool.query('COMMIT'); ${PAY}`,
          broker: `await this.dataSource.transaction(async () => { await producer.send({}); });`,
        },
        `import type { Producer } from 'kafkajs'; declare const producer: Producer;
         import type { Kysely } from 'kysely'; import { Transactional } from 'typeorm-transactional';
         declare const db: Kysely<any>; declare const prisma: any;`,
      ),
    );
    expect(report.findings.map((f) => f.by)).toEqual([
      'Api.runner',
      'Api.kysely',
      'Api.prisma',
      'Api.sql',
      'Api.broker',
    ]);

    const decorated = check({
      'src/job.ts': `
        import { Cron } from '@nestjs/schedule'; import { Transactional } from 'typeorm-transactional';
        export class Job { @Cron('* * * * *') @Transactional() async run() { ${PAY} } }`,
    });
    expect(decorated.findings).toMatchObject([
      { verdict: 'broken', entries: ['risk job Job.run'] },
    ]);
  });

  it('wants the claim before the request, on every path', () => {
    const report = check(
      routes(
        {
          good: `${CLAIM} ${PAY}`,
          none: PAY,
          late: `${PAY} ${CLAIM}`,
          sometimes: `if (flag) { ${CLAIM} } ${PAY}`,
          asks: "await fetch('https://pay.example.com/status');",
          unknown: "await fetch('https://pay.example.com/pay', options);",
        },
        'declare const options: RequestInit;',
      ),
    );
    const claims = report.findings.filter((f) => f.rule === 'claim-before-send');

    expect(claims.map((f) => [f.by, f.why])).toEqual([
      ['Api.none', 'nothing does "write operation_receipts" before it'],
      ['Api.late', 'nothing does "write operation_receipts" before it'],
      ['Api.sometimes', '"write operation_receipts" happens only on some paths before it'],
      ['Api.unknown', 'nothing does "write operation_receipts" before it'],
    ]);
    // Without its method, that request may only be a question.
    expect(claims.map((f) => f.verdict)).toEqual(['broken', 'broken', 'broken', "can't confirm"]);
  });

  it('says which rules a service gives it nothing to check with', () => {
    const report = check(routes({ pay: PAY }));

    expect(report.findings).toEqual([]);
    expect(report.notChecked).toContainEqual({
      rule: 'claim-before-send',
      service: 'risk',
      why: 'the service never touches operation_receipts',
    });
  });

  it('counts writes together only when one request can do both', () => {
    const report = check(
      routes({
        both: `${write('a')} ${write('b')}`,
        either: `if (flag) { ${write('a')} } else { ${write('b')} }`,
        early: `if (flag) { ${write('a')} return; } ${write('b')}`,
        together: `await this.dataSource.transaction(async () => { ${write('a')} ${write('b')} });`,
        half: `await this.dataSource.transaction(async () => { ${write('a')} }); ${write('b')}`,
      }),
    );

    expect(short(report)).toEqual([
      'broken: writes-in-one-transaction: Api.both: write a',
      'broken: writes-in-one-transaction: Api.both: write b',
      'broken: writes-in-one-transaction: Api.half: write b',
    ]);
  });

  it('does not take two transactions for one', () => {
    const own = (table: string): string =>
      `await this.dataSource.transaction(async () => { ${write(table)} });`;
    const report = check(
      routes({
        apart: `${own('a')} ${own('b')}`,
        nested: `await this.dataSource.transaction(async () => { ${own('a')} ${own('b')} });`,
        claimed: `await this.dataSource.transaction(async () => { ${CLAIM} }); ${PAY} ${own('a')}`,
        either: `if (flag) { ${own('a')} } else { ${own('b')} }`,
      }),
    );

    expect(short(report)).toEqual([
      'broken: writes-in-one-transaction: Api.apart: write a',
      'broken: writes-in-one-transaction: Api.apart: write b',
    ]);
    expect(report.findings[0]?.why).toContain('in a transaction of its own');
  });

  it('knows that calls started together do not wait for each other', () => {
    const claim = "pool.query('INSERT INTO operation_receipts (id) VALUES (1)')";
    const pay = "fetch('https://pay.example.com/pay', { method: 'POST' })";
    const report = check(
      routes({
        together: `await Promise.all([${claim}, ${pay}]);`,
        after: `await Promise.all([${claim}, pool.query('SELECT 1 FROM a')]); await ${pay};`,
        first: `await Promise.race([${claim}, pool.query('SELECT 1 FROM a')]); await ${pay};`,
        writes: `await Promise.all([pool.query('UPDATE a SET b = 1'), pool.query('UPDATE c SET b = 1')]);`,
      }),
    );

    expect(short(report)).toEqual([
      'broken: claim-before-send: Api.together: HTTP POST pay.example.com/pay',
      'broken: claim-before-send: Api.first: HTTP POST pay.example.com/pay',
      'broken: writes-in-one-transaction: Api.writes: write a',
      'broken: writes-in-one-transaction: Api.writes: write c',
    ]);
    expect(report.findings[0]?.why).toContain('runs at the same time');
  });

  it('counts one statement that writes several tables as one write', () => {
    const report = check(
      routes(
        {
          text: "await pool.query('WITH x AS (DELETE FROM a RETURNING id) INSERT INTO b SELECT id FROM x');",
          chain: `await db.with('x', (q) => q.deleteFrom('a').returning('id')).insertInto('b').execute();`,
          grown: `let query: any = db.with('x', (q) => q.deleteFrom('a'));
            if (flag) { query = query.with('y', (q) => q.updateTable('c')); }
            await query.insertInto('b').execute();`,
          two: `const own = db; await own.deleteFrom('a').execute(); await own.insertInto('b').execute();`,
        },
        `import type { Kysely } from 'kysely'; declare const db: Kysely<any>;`,
      ),
    );

    expect(short(report)).toEqual([
      'broken: writes-in-one-transaction: Api.two: write a',
      'broken: writes-in-one-transaction: Api.two: write b',
    ]);
  });

  it("takes a project's own rules, and lets it change or stop a built-in one", () => {
    const files = routes({ both: `${write('a')} ${write('b')}`, audit: write('payments') });
    const rules = [
      { id: 'writes-in-one-transaction', off: true },
      {
        id: 'audit-first',
        says: 'Write the audit line before a payment changes',
        before: ['write:payments'],
        need: ['write:audit_lines'],
      },
    ];
    const missing = check(files, { impact: { rules } });
    expect(missing.findings).toEqual([]);
    expect(missing.notChecked.map((n) => n.why)).toContain('the service never touches audit_lines');

    const report = check(
      routes({ audit: write('payments'), good: `${write('audit_lines')} ${write('payments')}` }),
      { impact: { rules } },
    );
    expect(report.findings).toMatchObject([{ rule: 'audit-first', by: 'Api.audit' }]);
  });

  it.each([
    [{ id: 'x', never: ['send'] }, '"never" needs "inside": "transaction"'],
    [{ id: 'x', before: ['send'] }, '"before" needs "need"'],
    [{ id: 'x', together: ['delete'] }, '"delete" must start with one of'],
    [{ id: 'x', befor: ['send'] }, '"befor" is not something a rule can have'],
    [{ id: 'x', off: true }, 'there is no rule with that id to turn off'],
    [{ id: 'x' }, 'it needs exactly one of'],
  ])('refuses a rule it could not apply: %j', (rule, message) => {
    expect(() => check(routes({ pay: PAY }), { impact: { rules: [rule] } })).toThrow(message);
  });

  it('keeps an accepted finding apart, and says when it is no longer needed', () => {
    const accept = [
      {
        rule: 'no-network-in-transaction',
        in: 'RegistryHttpClient.readBusiness',
        because: 'known',
      },
    ];
    const known = check(before, { impact: { accept } });
    expect(known.findings).toEqual([]);
    expect(known.accepted).toMatchObject([{ accepted: 'known' }]);

    const fixed = check(after, { impact: { accept } });
    expect(fixed.stale).toMatchObject([{ in: 'RegistryHttpClient.readBusiness', service: 'risk' }]);
  });

  it('takes a branch that must have run for certain, and one that may not have for uncertain', () => {
    const report = check(
      routes({
        refused: `if (flag) { ${CLAIM} } else { throw new Error('refused'); } ${PAY}`,
        shared: `if (flag) { ${CLAIM} } else { ${write('a')} } ${PAY}`,
        first: `${write('a')} if (flag) { ${write('b')} return; }`,
      }),
    );

    expect(short(report)).toEqual([
      'broken: claim-before-send: Api.shared: HTTP POST pay.example.com/pay',
      'broken: writes-in-one-transaction: Api.first: write a',
      'broken: writes-in-one-transaction: Api.first: write b',
    ]);
  });

  it('follows a request into another service, which has transactions of its own', () => {
    const caller = service('orders', {
      'src/api.ts': `import { Controller, Post } from '@nestjs/common';
        import type { DataSource } from 'typeorm';
        @Controller('orders') export class Orders {
          constructor(private readonly source: DataSource) {}
          @Post() async place() {
            await this.source.transaction(async () => {
              await fetch('https://stock/holds', { method: 'POST' });
            });
          }
        }`,
    });
    const callee = service('stock', {
      'src/api.ts': `import { Controller, Post } from '@nestjs/common';
        declare const pool: any;
        @Controller('holds') export class Holds {
          @Post() async hold() { ${write('holds')} ${write('stock')} }
        }`,
    });
    const report = checkOrder(mergeGraphs([scanProject(caller), scanProject(callee)]));

    expect(report.findings).toMatchObject([
      { rule: 'no-network-in-transaction', service: 'orders', by: 'Orders.place' },
      { rule: 'writes-in-one-transaction', service: 'stock', by: 'Holds.hold' },
      { rule: 'writes-in-one-transaction', service: 'stock', by: 'Holds.hold' },
    ]);
    expect(report.findings[1]?.entries).toEqual(['orders POST /orders', 'stock POST /holds']);
  });

  it('answers for one part of a service, from every entry point that runs it', () => {
    const dir = service('risk', routes({ both: `${write('a')} ${write('b')}`, one: write('a') }));
    const graph = scanProject(dir);
    const only = (name: string) =>
      checkOrder(graph, new Set(graph.nodes.filter((n) => n.name === name).map((n) => n.id)));

    expect(only('POST /both')).toMatchObject({ entries: 1, findings: [{}, {}] });
    expect(only('Api.one')).toMatchObject({ entries: 1, findings: [] });
  });

  it('refuses a graph without an order of steps', () => {
    const { flows: _flows, ...old } = scanProject(service('risk', routes({ pay: PAY })));

    expect(() => checkOrder(old)).toThrow('Export it again');
  });

  it('checks a transaction that no route or topic leads to', () => {
    const report = check({
      'src/script.ts': `import type { DataSource } from 'typeorm';
        export async function repair(source: DataSource): Promise<void> {
          await source.transaction(async () => { ${PAY} });
        }`,
    });

    expect(report.findings).toMatchObject([
      { entries: ['risk function repair'], verdict: 'broken' },
    ]);
  });
});
