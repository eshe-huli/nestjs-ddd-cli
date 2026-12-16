import { afterEach, describe, expect, it } from '@jest/globals';
import * as fs from 'fs-extra';
import * as path from 'path';
import { generateAll } from '../../src/commands/generate-all';
import { generateEntity } from '../../src/commands/generate-entity';
import { generateRepository } from '../../src/commands/generate-repository';
import { resetConfigCache } from '../../src/utils/config.utils';
import { compileGeneratedProject } from '../helpers/generated-fixture-compiler';

interface PersistenceSummary {
  aggregateHasDeletedAt: boolean;
  ormEntityHasDeletedAt: boolean;
  migrationHasDeletedAt: boolean;
  mapperHasDeletedAt: boolean;
  repositoryHidesDeletedRows: boolean;
  readerHidesDeletedRows: boolean;
  removesRows: boolean;
  boundedSortField: boolean;
}

const EVERY_FIELD_TYPE =
  'title:string body:text count:integer ratio:number rate:decimal price:money active:boolean ' +
  'signedOn:date signedAt:datetime ownerId:uuid meta:json kind:enum:a,b tags:string[] ' +
  'note:string:optional';

describe('Safe repository scaffold generation', () => {
  const testDir = path.join(__dirname, '../.test-repository-generation-output');

  afterEach(async () => {
    resetConfigCache();
    await fs.remove(testDir);
  });

  it('generates a compile-safe service that removes rows when soft delete is off', async () => {
    expect(await generateFixture('soft-delete-off', false)).toEqual({
      aggregateHasDeletedAt: false,
      ormEntityHasDeletedAt: false,
      migrationHasDeletedAt: false,
      mapperHasDeletedAt: false,
      repositoryHidesDeletedRows: false,
      readerHidesDeletedRows: false,
      removesRows: true,
      boundedSortField: true,
    });
  });

  it('generates compile-safe soft deletion by default', async () => {
    expect(await generateFixture('soft-delete-on', undefined)).toEqual({
      aggregateHasDeletedAt: true,
      ormEntityHasDeletedAt: true,
      migrationHasDeletedAt: true,
      mapperHasDeletedAt: true,
      repositoryHidesDeletedRows: true,
      readerHidesDeletedRows: true,
      removesRows: false,
      boundedSortField: true,
    });
  });

  it('applies configured soft-delete behavior to direct entity generation', async () => {
    const fixturePath = path.join(testDir, 'direct-entity');
    await fs.ensureDir(fixturePath);
    await fs.writeJson(path.join(fixturePath, '.dddrc.json'), { features: { softDelete: false } });

    resetConfigCache();
    await generateEntity('Invoice', {
      module: 'billing',
      path: fixturePath,
      fields: 'amount:decimal reference:string',
    });

    const modulePath = path.join(fixturePath, 'src/modules/billing');
    const generatedFiles = await Promise.all(
      [
        'domain/aggregates/invoice.aggregate.ts',
        'infrastructure/persistence/mappers/invoice.persistence-mapper.ts',
        'infrastructure/persistence/repositories/invoice.typeorm.repository.ts',
        'infrastructure/persistence/orm-entities/invoice.orm-entity.ts',
      ].map((file) => fs.readFile(path.join(modulePath, file), 'utf-8')),
    );

    expect(generatedFiles.join('\n')).not.toMatch(/deletedAt|deleted_at/);
    expect(await compileGeneratedProject(fixturePath)).toEqual([]);
  });

  it('names sort fields per aggregate in a shared module', async () => {
    const fixturePath = path.join(testDir, 'shared-module-sorting');
    await fs.ensureDir(fixturePath);

    resetConfigCache();
    for (const aggregate of ['Invoice', 'CreditMemo']) {
      await generateAll(aggregate, {
        module: 'billing',
        path: fixturePath,
        fields: 'amount:decimal reference:string',
      });
    }

    const readModels = path.join(fixturePath, 'src/modules/billing/application/read-models');
    const invoice = await fs.readFile(path.join(readModels, 'invoice.read-model.ts'), 'utf-8');
    const creditMemo = await fs.readFile(
      path.join(readModels, 'credit-memo.read-model.ts'),
      'utf-8',
    );

    expect(invoice).toContain('export const InvoiceSortField = {');
    expect(creditMemo).toContain('export const CreditMemoSortField = {');
    expect(await compileGeneratedProject(fixturePath)).toEqual([]);
  });

  it('keeps s characters and resolves the configured module root for repository generation', async () => {
    const fixturePath = path.join(testDir, 'repository-command-naming');
    await fs.ensureDir(fixturePath);

    await generateRepository('CloseChecklistDefinition', {
      module: 'close-orchestration',
      path: fixturePath,
    });

    const modulePath = path.join(fixturePath, 'src/modules/close-orchestration');
    expect(
      await fs.pathExists(
        path.join(modulePath, 'domain/ports/close-checklist-definition.repository.port.ts'),
      ),
    ).toBe(true);
    expect(
      await fs.pathExists(
        path.join(
          modulePath,
          'infrastructure/persistence/repositories/close-checklist-definition.typeorm.repository.ts',
        ),
      ),
    ).toBe(true);
    expect(await fs.pathExists(path.join(fixturePath, 'src/close-orchestration'))).toBe(false);
  });

  async function generateFixture(
    fixtureName: string,
    softDelete: boolean | undefined,
  ): Promise<PersistenceSummary> {
    const fixturePath = path.join(testDir, fixtureName);
    await fs.ensureDir(fixturePath);
    if (softDelete !== undefined) {
      await fs.writeJson(path.join(fixturePath, '.dddrc.json'), { features: { softDelete } });
    }

    resetConfigCache();
    await generateAll('Invoice', {
      module: 'billing',
      path: fixturePath,
      fields: EVERY_FIELD_TYPE,
    });

    expect(await compileGeneratedProject(fixturePath)).toEqual([]);
    return summarizeFixture(fixturePath);
  }
});

async function summarizeFixture(fixturePath: string): Promise<PersistenceSummary> {
  const modulePath = path.join(fixturePath, 'src/modules/billing');
  const read = (file: string) => fs.readFile(path.join(modulePath, file), 'utf-8');
  const [aggregate, ormEntity, mapper, repository, reader, readModel] = await Promise.all([
    read('domain/aggregates/invoice.aggregate.ts'),
    read('infrastructure/persistence/orm-entities/invoice.orm-entity.ts'),
    read('infrastructure/persistence/mappers/invoice.persistence-mapper.ts'),
    read('infrastructure/persistence/repositories/invoice.typeorm.repository.ts'),
    read('infrastructure/persistence/readers/invoice.typeorm.reader.ts'),
    read('application/read-models/invoice.read-model.ts'),
  ]);
  const migrations = path.join(fixturePath, 'src/migrations');
  const [migrationFile] = await fs.readdir(migrations);
  const migration = await fs.readFile(path.join(migrations, migrationFile!), 'utf-8');

  return {
    aggregateHasDeletedAt: /deletedAt/.test(aggregate),
    ormEntityHasDeletedAt: /deleted_at/.test(ormEntity),
    migrationHasDeletedAt: /deleted_at/.test(migration),
    mapperHasDeletedAt: /deletedAt/.test(mapper),
    repositoryHidesDeletedRows: /deletedAt: IsNull\(\)/.test(repository),
    readerHidesDeletedRows: /deletedAt IS NULL/.test(reader),
    removesRows: /\.delete\(/.test(repository),
    boundedSortField:
      /export type InvoiceSortField = \(typeof InvoiceSortField\)/.test(readModel) &&
      /\.orderBy\(`invoice\.\$\{request\.sortBy\}`/.test(reader),
  };
}
