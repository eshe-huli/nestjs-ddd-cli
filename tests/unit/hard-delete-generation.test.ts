import { afterEach, describe, expect, it } from '@jest/globals';
import * as fs from 'fs-extra';
import * as path from 'path';
import { generateAll } from '../../src/commands/generate-all';
import { resetConfigCache } from '../../src/utils/config.utils';

describe('Deletion persistence', () => {
  const testDir = path.join(__dirname, '../.test-hard-delete-output');

  afterEach(async () => {
    resetConfigCache();
    await fs.remove(testDir);
  });

  it('soft-deletes by default: deleted rows are never found and never removed', async () => {
    const repository = await generateRepository('soft-default', {});
    expect(repository).toContain('deletedAt: IsNull()');
    expect(repository).not.toContain('.delete(');
  });

  it('removes the row only when soft delete is switched off', async () => {
    const repository = await generateRepository('physical', { softDelete: false });
    expect(repository).toContain('await this.rows().delete({ id: invoice.id.value });');
    expect(repository).not.toContain('deletedAt');
  });

  it('refuses Prisma: version 4 generates TypeORM persistence only', async () => {
    const fixturePath = path.join(testDir, 'prisma');
    await fs.ensureDir(fixturePath);
    await fs.writeJson(path.join(fixturePath, '.dddrc.json'), { orm: 'prisma' });
    resetConfigCache();
    await expect(
      generateAll('Invoice', { module: 'billing', path: fixturePath, fields: 'amount:money' }),
    ).rejects.toThrow('TypeORM persistence only');
    expect(await fs.pathExists(path.join(fixturePath, 'src'))).toBe(false);
  });

  async function generateRepository(
    fixtureName: string,
    features: Record<string, boolean>,
  ): Promise<string> {
    const fixturePath = path.join(testDir, fixtureName);
    await fs.ensureDir(fixturePath);
    await fs.writeJson(path.join(fixturePath, '.dddrc.json'), { features });

    resetConfigCache();
    await generateAll('Invoice', { module: 'billing', path: fixturePath, fields: 'amount:money' });

    return fs.readFile(
      path.join(
        fixturePath,
        'src/modules/billing/infrastructure/persistence/repositories/invoice.typeorm.repository.ts',
      ),
      'utf-8',
    );
  }
});
