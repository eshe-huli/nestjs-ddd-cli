import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { impact } from '../../src/commands/impact';
import type { ImpactGraph } from '../../src/impact/model';

const source = `
  import { Controller, Get, Inject, Module, Post } from '@nestjs/common';

  interface Catalog { list(): unknown; record(): unknown }
  declare const db: { query(sql: string): unknown };
  declare const offline: boolean;
  class SqlCatalog implements Catalog {
    list() { return db.query('SELECT title FROM books'); }
    record() { return db.query('INSERT INTO audit_log (kind) VALUES (1)'); }
  }
  class MemoryCatalog implements Catalog {
    list() { return []; }
    record() {}
  }

  @Controller('books')
  class BooksController {
    constructor(
      @Inject('CATALOG') private readonly catalog: Catalog,
      @Inject('MIRROR') private readonly mirror: Catalog,
      @Inject('RUNTIME') private readonly runtime: Catalog,
    ) {}
    @Get() list() { return this.catalog.list(); }
    @Post() record() { return this.catalog.record(); }
    @Get('mirror') preview() { return this.mirror.list(); }
    @Get('runtime') choose() { return this.runtime.list(); }
  }

  @Module({
    controllers: [BooksController],
    providers: [
      { provide: 'CATALOG', useFactory: () => new SqlCatalog() },
      offline
        ? { provide: 'MIRROR', useClass: MemoryCatalog }
        : { provide: 'MIRROR', useClass: SqlCatalog },
      { provide: 'RUNTIME', useFactory: () => offline ? new MemoryCatalog() : new SqlCatalog() },
    ],
  })
  class LibraryModule {}
`;

describe('ddd impact', () => {
  const path = mkdtempSync(join(tmpdir(), 'ddd-impact-'));
  const input = join(path, 'library.json');

  beforeAll(() => {
    writeFileSync(join(path, 'library.ts'), source);
    impact(['graph'], { path, service: 'library', output: input });
  });

  afterAll(() => rmSync(path, { recursive: true, force: true }));

  function query(file: string, ...args: string[]): ImpactGraph {
    const output = join(path, file);
    impact(args, { path, input, output });
    return JSON.parse(readFileSync(output, 'utf8'));
  }

  it('follows a direct factory from the read route to the table without mixing port methods', () => {
    const route = query('path.json', 'path', 'GET /books', 'table:books');
    expect(route.edges.map(({ kind, evidence }) => [kind, evidence])).toEqual([
      ['enters', 'direct'],
      ['needs', 'direct'],
      ['binds', 'bound'],
      ['reads', 'direct'],
    ]);
    expect(route.nodes.map(({ name }) => name)).toContain('SqlCatalog.list');

    const callers = query('callers.json', 'used-by', 'table:audit_log');
    expect(callers.nodes.filter((node) => node.kind === 'route').map((node) => node.name)).toEqual([
      'POST /books',
    ]);
    expect(callers.edges.some((edge) => edge.kind === 'writes')).toBe(true);
  });

  it('keeps both possible bindings when the provider registration is conditional', () => {
    const mirror = query('mirror.json', 'needs', 'GET /books/mirror');
    const bindings = mirror.edges.filter((edge) => edge.kind === 'binds');
    expect(bindings.map((edge) => edge.evidence)).toEqual(['possible', 'possible']);
    expect(mirror.nodes.map((node) => node.name)).toEqual(
      expect.arrayContaining(['SqlCatalog.list', 'MemoryCatalog.list']),
    );
  });

  it('leaves a runtime choice inside a single factory unresolved', () => {
    const runtime = query('runtime.json', 'needs', 'GET /books/runtime');
    const port = runtime.nodes.find((node) => node.kind === 'port');
    expect(port?.name).toBe('RUNTIME');
    expect(runtime.edges.some((edge) => edge.kind === 'binds')).toBe(false);
    expect(runtime.unresolved).toContainEqual(expect.objectContaining({ from: port?.id }));
  });

  it('distinguishes direct observations, transitive paths and unknown labels', () => {
    const calls = join(path, 'calls.json');
    const output = join(path, 'comparison.json');
    writeFileSync(
      calls,
      JSON.stringify([
        { from: 'GET /books', to: 'BooksController.list' },
        { from: 'GET /books', to: 'SqlCatalog.list' },
        { from: 'GET /books', to: 'unmapped runtime label' },
      ]),
    );
    impact(['trace', calls], { path, input, output });
    const report = readFileSync(output, 'utf8');
    expect(JSON.parse(report)).toEqual({
      total: 3,
      matched: 1,
      unexpected: [{ from: 'library:route:GET /books', to: 'library:function:SqlCatalog.list' }],
      unknown: [{ from: 'library:route:GET /books', to: '<unknown>' }],
      outOfOrder: [],
    });
    expect(report).not.toContain('unmapped runtime label');
  });

  it('writes a focused, offline map and refuses to overwrite an existing file', () => {
    const output = join(path, 'map.html');
    const open = () => impact(['open', 'BooksController.list'], { path, input, output });
    open();
    const html = readFileSync(output, 'utf8');
    expect(html).toContain('<svg');
    expect(html).toContain('SqlCatalog.list');
    expect(html).not.toContain('SqlCatalog.record');
    expect(html).not.toMatch(/<script\b[^>]*\bsrc=/i);
    expect(open).toThrow(/EEXIST/);
    expect(readFileSync(output, 'utf8')).toBe(html);
  });
});
