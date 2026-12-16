import { describe, it, expect, beforeEach, afterEach } from '@jest/globals';
import * as fs from 'fs-extra';
import * as path from 'path';
import { generateAll } from '../../src/commands/generate-all';
import { getDryRunFiles } from '../../src/utils/file.utils';
import { resetConfigCache } from '../../src/utils/config.utils';

describe('Scaffold Generator', () => {
  const testDir = path.join(__dirname, '../.test-scaffold-output');
  const read = (relative: string) => fs.readFile(path.join(testDir, relative), 'utf-8');

  beforeEach(async () => {
    resetConfigCache();
    await fs.remove(testDir);
    await fs.ensureDir(testDir);
  });

  afterEach(async () => {
    await fs.remove(testDir);
  });

  it('does not write files during dry-run and reports planned changes', async () => {
    await generateAll('CapitalParty', {
      module: 'capital-markets',
      path: testDir,
      fields: 'legalName:string status:enum:active,inactive',
      dryRun: true,
    });

    expect(await fs.pathExists(path.join(testDir, 'src'))).toBe(false);

    const plannedFiles = getDryRunFiles().map((change) => path.relative(testDir, change.filePath));
    expect(plannedFiles).toContain('src/modules/capital-markets/capital-markets.module.ts');
    expect(plannedFiles).toContain(
      'src/modules/capital-markets/domain/aggregates/capital-party.aggregate.ts',
    );
    expect(plannedFiles).toContain(
      'src/modules/capital-markets/application/queries/list-capital-parties.query.ts',
    );
    expect(plannedFiles.some((filePath) => filePath.includes('capital-partys'))).toBe(false);
  });

  it('generates unescaped TypeScript and imports along the rings', async () => {
    await generateAll('CapitalParty', {
      module: 'capital-markets',
      path: testDir,
      fields: 'status:enum:active,inactive metadata:json',
    });

    const module = 'src/modules/capital-markets';
    const aggregate = await read(`${module}/domain/aggregates/capital-party.aggregate.ts`);
    const vocabulary = await read(
      `${module}/domain/vocabularies/capital-party-status.vocabulary.ts`,
    );
    const repository = await read(
      `${module}/infrastructure/persistence/repositories/capital-party.typeorm.repository.ts`,
    );

    expect(aggregate).toContain('status: CapitalPartyStatus;');
    expect(aggregate).toContain('metadata: Readonly<Record<string, unknown>>;');
    expect(vocabulary).toContain('Active: "active",');
    expect(aggregate + vocabulary + repository).not.toMatch(/&#x27;|&lt;|&gt;|&quot;/);
    expect(repository).toContain(
      '@modules/capital-markets/domain/aggregates/capital-party.aggregate',
    );
    for (const action of ['create', 'update', 'delete']) {
      const handler = await read(
        `${module}/application/commands/${action}-capital-party.handler.ts`,
      );
      expect(handler).toContain(
        `@modules/capital-markets/application/use-cases/${action}-capital-party.use-case`,
      );
    }
  });

  it('preserves camelCase contracts and imports every emitted validator', async () => {
    await generateAll('Certification', {
      module: 'certifications',
      path: testDir,
      fields: 'tenantId:uuid phoneNumber:string metadata:json amount:decimal tags:string[]',
    });

    const module = 'src/modules/certifications';
    const aggregate = await read(`${module}/domain/aggregates/certification.aggregate.ts`);
    const dto = await read(
      `${module}/transport/http/dto/requests/create-certification.request.dto.ts`,
    );

    expect(aggregate).toContain('tenantId: string;');
    expect(aggregate).not.toContain('tenantid');
    expect(dto).toContain('tenantId!: string;');
    const imported = /import \{([^}]+)\} from "class-validator";/.exec(dto)?.[1] ?? '';
    const used = [...dto.matchAll(/@([A-Z][A-Za-z]+)\(/g)]
      .map((match) => match[1])
      .filter(
        (name) => name !== 'ApiProperty' && name !== 'ApiPropertyOptional' && name !== 'Type',
      );
    expect(used.length).toBeGreaterThan(0);
    for (const decorator of used) {
      expect(imported).toContain(decorator);
    }
  });

  it('keeps money exact and server-owned fields out of request assignment paths', async () => {
    await generateAll('LedgerLine', {
      module: 'ledger',
      path: testDir,
      fields: 'amount:money memo:string:optional tenantId:uuid:serverOwned',
    });

    const module = 'src/modules/ledger';
    const [aggregate, ormEntity, createDto, command, createUseCase] = await Promise.all([
      read(`${module}/domain/aggregates/ledger-line.aggregate.ts`),
      read(`${module}/infrastructure/persistence/orm-entities/ledger-line.orm-entity.ts`),
      read(`${module}/transport/http/dto/requests/create-ledger-line.request.dto.ts`),
      read(`${module}/application/commands/create-ledger-line.command.ts`),
      read(`${module}/application/use-cases/create-ledger-line.use-case.ts`),
    ]);

    expect(aggregate).toContain('amount: MoneyValueObject;');
    expect(aggregate).toContain('tenantId: string;');
    expect(ormEntity).toContain('@Column({ name: "amount_minor_units", type: "bigint" })');
    expect(ormEntity).toContain('@Column({ name: "amount_currency", type: "char", length: 3 })');
    expect(createDto).toContain('amount!: MoneyRequestDto;');
    expect(createDto).not.toContain('tenantId');
    expect(command).toContain('Omit<CreateLedgerLineInput, "tenantId">');
    expect(createUseCase).toContain('const tenantId = requireTenantId(context);');

    const migrationFiles = await fs.readdir(path.join(testDir, 'src/migrations'));
    const migration = await read(
      `src/migrations/${migrationFiles.find((fileName) => fileName.endsWith('-create-ledger-lines.ts'))!}`,
    );
    expect(migration).toContain('"amount_minor_units" bigint NOT NULL');
  });

  it('writes scaffold migrations to the default src/migrations directory', async () => {
    await generateAll('LedgerEntry', {
      module: 'ledger',
      path: testDir,
      fields: 'amount:decimal',
    });

    const migrationFiles = await fs.readdir(path.join(testDir, 'src/migrations'));
    expect(migrationFiles.some((fileName) => fileName.endsWith('-create-ledger-entries.ts'))).toBe(
      true,
    );
  });

  it('uses paths.migrations from .dddrc.json for scaffold migrations', async () => {
    const workspacePath = path.join(testDir, 'workspace');
    const appPath = path.join(workspacePath, 'apps/api');
    const migrationsPath = path.join(workspacePath, 'packages/infra/src/migrations');
    await fs.ensureDir(path.join(workspacePath, '.git'));
    await fs.ensureDir(appPath);
    await fs.writeJson(path.join(appPath, '.dddrc.json'), {
      paths: {
        migrations: '../../packages/infra/src/migrations',
      },
    });

    await generateAll('SettlementBatch', {
      module: 'settlements',
      path: appPath,
      fields: 'reference:string',
      dryRun: true,
    });

    expect(
      getDryRunFiles().some(
        (change) =>
          path.dirname(change.filePath) === migrationsPath &&
          path.basename(change.filePath).endsWith('-create-settlement-batches.ts'),
      ),
    ).toBe(true);
    expect(await fs.pathExists(path.join(appPath, 'src/migrations'))).toBe(false);
  });

  it('merges registries across scaffold runs without dropping existing registrations', async () => {
    await generateAll('ExecutionIntent', {
      module: 'capital-markets',
      path: testDir,
      fields: 'intentReference:string',
    });
    await generateAll('CapitalParty', {
      module: 'capital-markets',
      path: testDir,
      fields: 'legalName:string',
    });
    await generateAll('CapitalParty', {
      module: 'capital-markets',
      path: testDir,
      fields: 'legalName:string',
    });

    const module = 'src/modules/capital-markets';
    const commandsIndex = await read(`${module}/application/commands/index.ts`);
    const controllersIndex = await read(`${module}/transport/http/controllers/index.ts`);
    const ormIndex = await read(`${module}/infrastructure/persistence/orm-entities/index.ts`);

    expect(commandsIndex).toContain('CreateExecutionIntentHandler');
    expect(commandsIndex).toContain('CreateCapitalPartyHandler');
    expect(commandsIndex.match(/CreateCapitalPartyHandler/g)).toHaveLength(2);
    expect(controllersIndex).toContain('ExecutionIntentController');
    expect(controllersIndex).toContain('CapitalPartyController');
    expect(ormIndex).toContain('ExecutionIntentOrmEntity');
    expect(ormIndex).toContain('CapitalPartyOrmEntity');
  });
});
