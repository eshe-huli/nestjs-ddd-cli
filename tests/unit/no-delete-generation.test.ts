import { afterEach, describe, expect, it } from '@jest/globals';
import * as fs from 'fs-extra';
import * as path from 'path';
import { generateAll } from '../../src/commands/generate-all';
import { resetConfigCache } from '../../src/utils/config.utils';

describe('No-delete aggregate generation', () => {
  const testDir = path.join(__dirname, '../.test-no-delete-output');

  afterEach(async () => {
    resetConfigCache();
    await fs.remove(testDir);
  });

  it.each([
    ['CLI option', false],
    ['configuration', undefined],
  ] as const)('omits the full deletion surface through %s', async (_source, deleteOption) => {
    await fs.ensureDir(testDir);
    if (deleteOption === undefined) {
      await fs.writeJson(path.join(testDir, '.dddrc.json'), { features: { delete: false } });
      resetConfigCache();
    }

    await generateAll('LedgerAccount', {
      module: 'ledger',
      path: testDir,
      fields: 'code:string balance:money',
      delete: deleteOption,
    });

    const modulePath = path.join(testDir, 'src/modules/ledger');
    const read = (file: string) => fs.readFile(path.join(modulePath, file), 'utf-8');
    const [controller, repository, aggregate, commandIndex, useCaseIndex] = await Promise.all([
      read('transport/http/controllers/ledger-account.controller.ts'),
      read('infrastructure/persistence/repositories/ledger-account.typeorm.repository.ts'),
      read('domain/aggregates/ledger-account.aggregate.ts'),
      read('application/commands/index.ts'),
      read('application/use-cases/index.ts'),
    ]);

    for (const file of [
      'application/commands/delete-ledger-account.command.ts',
      'application/commands/delete-ledger-account.handler.ts',
      'application/use-cases/delete-ledger-account.use-case.ts',
      'domain/events/ledger-account-deleted.event.ts',
    ]) {
      expect(await fs.pathExists(path.join(modulePath, file))).toBe(false);
    }
    expect(controller).not.toMatch(/@Delete|DeleteLedgerAccountCommand/);
    expect(repository).not.toMatch(/delete/i);
    expect(aggregate).not.toMatch(/delete/i);
    expect(commandIndex).not.toContain('DeleteLedgerAccount');
    expect(useCaseIndex).not.toContain('DeleteLedgerAccount');
  });
});
