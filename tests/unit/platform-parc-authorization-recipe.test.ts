import { afterEach, describe, expect, it } from '@jest/globals';
import * as fs from 'fs-extra';
import * as path from 'path';
import { applyRecipe } from '../../src/commands/recipe';
import { applyPlatformParcAuthorizationRecipe } from '../../src/commands/recipes';
import { generateFoundation } from '../../src/generation/foundation';
import { loadProject } from '../../src/generation/project';
import { resetConfigCache } from '../../src/utils/config.utils';

describe('platform PARC authorization recipe', () => {
  const testDir = path.join(__dirname, '../.test-platform-parc-authorization-output');

  afterEach(async () => {
    await fs.remove(testDir);
    resetConfigCache();
  });

  it('binds the platform permission checker to a fail-closed PARC connector', async () => {
    await fs.ensureDir(testDir);
    await fs.writeFile(path.join(testDir, '.env.example'), 'EXISTING=true\n');
    await generateFoundation(await loadProject({ path: testDir }));

    expect(applyPlatformParcAuthorizationRecipe).toBeDefined();
    await applyRecipe('platform-parc-authorization', { path: testDir });

    const root = path.join(testDir, 'src/connectors/parc');
    const read = (file: string) => fs.readFile(path.join(root, file), 'utf-8');
    const payloads = await read('parc.payloads.ts');
    const client = await read('parc.client.ts');
    const adapter = await read('parc-permission-checker.adapter.ts');
    const config = await read('parc.config.ts');
    const authModule = await fs.readFile(
      path.join(testDir, 'src/platform/auth/auth.module.ts'),
      'utf-8',
    );
    const docs = await fs.readFile(
      path.join(testDir, 'docs/platform/parc-authorization.md'),
      'utf-8',
    );
    const env = await fs.readFile(path.join(testDir, '.env.parc.example'), 'utf-8');

    expect(payloads).toContain('readonly decisionReference: string;');
    expect(payloads).toContain('typeof allowed !== "boolean"');
    expect(client).toContain('/v1/decisions/check');
    expect(client).toContain('method: "POST"');
    expect(client).toContain('"x-internal-api-key": this.config.internalApiKey');
    expect(client).toContain('AbortSignal.timeout(this.config.timeoutMs)');
    expect(client).toContain('if (!response.ok)');
    expect(client).toContain('catch {');
    expect(adapter).toContain('context.tenantId === null || context.applicationId === null');
    expect(adapter).toContain('subjectId: context.principalId');
    expect(adapter).toContain('return { allowed: true, reference: decision.decisionReference };');
    expect(config).toContain('PARC_INTERNAL_API_KEY!: string;');
    expect(authModule).toContain(
      '{ provide: PERMISSION_CHECKER, useExisting: ParcPermissionCheckerAdapter }',
    );
    expect(authModule).toContain('ParcConnectorModule');
    expect(authModule).not.toContain('DenyAllPermissionCheckerAdapter');

    expect(env).toContain('PARC_URL=');
    expect(env).toContain('PARC_INTERNAL_API_KEY=');
    expect(await fs.readFile(path.join(testDir, '.env.example'), 'utf-8')).toBe('EXISTING=true\n');
    expect(docs).toContain('Owner invariants still apply after PARC allows access.');
    expect(docs).toContain(
      'record `decisionReference` in the same owner transaction as the protected',
    );
    expect(docs).toContain('it does not own\nbusiness truth.');
    expect(docs).toContain("It is not\nthe user's authorization");
  });
});
