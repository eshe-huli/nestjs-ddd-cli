import { describe, it, expect, beforeEach, afterEach } from '@jest/globals';
import * as fs from 'fs-extra';
import * as path from 'path';
import { generateEvent } from '../../src/commands/generate-event';
import { generateController } from '../../src/commands/generate-controller';
import { generateDto } from '../../src/commands/generate-dto';
import { generateDomainService } from '../../src/commands/generate-domain-service';
import { generateModule } from '../../src/commands/generate-module';
import { createMigration, resolveMigrationOutputPath } from '../../src/commands/migration';
import { generateQuery } from '../../src/commands/generate-query';
import { generateService } from '../../src/commands/generate-service';
import { generateUseCase } from '../../src/commands/generate-usecase';
import { getDryRunFiles, resetDryRunFiles } from '../../src/utils/file.utils';

describe('Command Generators', () => {
  const testDir = path.join(__dirname, '../.test-commands-output');
  beforeEach(async () => {
    resetDryRunFiles();
    await fs.ensureDir(testDir);
    await fs.emptyDir(testDir);
  });

  afterEach(async () => {
    await fs.remove(testDir);
  });

  const moduleFile = (moduleName: string, file: string) =>
    path.join(testDir, 'src/modules', moduleName, file);
  const read = (moduleName: string, file: string) =>
    fs.readFile(moduleFile(moduleName, file), 'utf-8');

  describe('Service Generator', () => {
    it('generates a domain service and registers it with the module', async () => {
      await generateModule('test-module', { path: testDir });
      await generateService('TestService', { module: 'test-module', path: testDir });

      const content = await read('test-module', 'domain/services/test.domain-service.ts');
      expect(content).toContain('export class TestDomainService');
      expect(content).not.toContain('@Injectable()');

      const serviceIndex = await read('test-module', 'domain/services/index.ts');
      expect(serviceIndex).toContain('import { TestDomainService } from "./test.domain-service";');
      expect(serviceIndex).toContain(
        '{ provide: TestDomainService, useFactory: () => new TestDomainService() },',
      );
      expect(await read('test-module', 'test-module.module.ts')).toContain(
        '...DomainServiceProviders,',
      );
    });

    it('keeps domain services in the owning module and refuses one without a module', async () => {
      await generateModule('certifications', { path: testDir });
      await generateDomainService('RetryPolicy', { module: 'certifications', path: testDir });

      expect(
        await fs.pathExists(
          moduleFile('certifications', 'domain/services/retry-policy.domain-service.ts'),
        ),
      ).toBe(true);
      await expect(generateDomainService('RetryPolicy', { path: testDir })).rejects.toThrow(
        'Name the owning module with -m <module>',
      );
    });
  });

  describe('Controller Generator', () => {
    it('generates a registered transport controller shell', async () => {
      await generateModule('fne-certifications', { path: testDir });
      await generateController('FneCertificationController', {
        module: 'fne-certifications',
        path: testDir,
      });

      const controller = await read(
        'fne-certifications',
        'transport/http/controllers/fne-certification.controller.ts',
      );
      const controllerIndex = await read(
        'fne-certifications',
        'transport/http/controllers/index.ts',
      );

      expect(controller).toContain('@Controller("fne-certifications")');
      expect(controller).not.toContain('ControllerController');
      expect(controllerIndex).toContain('FneCertificationController');
    });
  });

  describe('Use Case Generator', () => {
    it('generates the command, its handler and the use case, each registered', async () => {
      await generateModule('fne-connections', { path: testDir });
      await generateUseCase('ConfigureFneConnectionCommand', {
        module: 'fne-connections',
        path: testDir,
      });

      const commands = 'application/commands';
      expect(
        await read('fne-connections', `${commands}/configure-fne-connection.command.ts`),
      ).toContain('export class ConfigureFneConnectionCommand');
      expect(
        await read('fne-connections', `${commands}/configure-fne-connection.handler.ts`),
      ).toContain('export class ConfigureFneConnectionHandler');
      const useCase = await read(
        'fne-connections',
        'application/use-cases/configure-fne-connection.use-case.ts',
      );
      expect(useCase).toContain('export class ConfigureFneConnectionUseCase');
      expect(useCase).not.toContain('CommandCommand');
      expect(await read('fne-connections', `${commands}/index.ts`)).toContain(
        'ConfigureFneConnectionHandler',
      );
      expect(await read('fne-connections', 'application/use-cases/index.ts')).toContain(
        'ConfigureFneConnectionUseCase',
      );
    });
  });

  describe('Event Generator', () => {
    it('generates a domain event named once', async () => {
      await generateModule('test-module', { path: testDir });
      await generateEvent('TestEvent', { module: 'test-module', path: testDir });

      const content = await read('test-module', 'domain/events/test.event.ts');
      expect(content).toContain('export class TestEvent extends DomainEvent<TestPayload>');
      expect(content).toContain('readonly name = "test-module.test";');
      expect(content).not.toContain('TestEventEvent');
    });
  });

  describe('DTO Generator', () => {
    it('generates a request DTO for create and update', async () => {
      await generateModule('inventory', { path: testDir });
      await generateDto('CreateProduct', { module: 'inventory', path: testDir, kind: 'create' });

      const dto = await read(
        'inventory',
        'transport/http/dto/requests/create-product.request.dto.ts',
      );
      expect(dto).toContain('export class CreateProductRequestDto');
    });

    it('generates a response DTO', async () => {
      await generateModule('inventory', { path: testDir });
      await generateDto('Product', { module: 'inventory', path: testDir, kind: 'response' });

      const dto = await read('inventory', 'transport/http/dto/responses/product.response.dto.ts');
      expect(dto).toContain('export class ProductResponseDto');
    });

    it('normalizes conventional filter-query names without duplicating the suffix', async () => {
      await generateModule('inventory', { path: testDir });
      await generateDto('ProductFilterQuery', {
        module: 'inventory',
        path: testDir,
        kind: 'filter-query',
      });

      const content = await read('inventory', 'transport/http/dto/requests/product.filter.dto.ts');
      expect(content).toContain('export class ProductFilterDto');
      expect(content).not.toContain('QueryFilter');
    });

    it('renders typed optional fields in a filter DTO and imports every validator', async () => {
      await generateModule('inventory', { path: testDir });
      await generateDto('ProductPreview', {
        module: 'inventory',
        path: testDir,
        kind: 'filter',
        fields: 'limit:int:optional asOfDate:date:optional search:string:optional',
      });

      const content = await read(
        'inventory',
        'transport/http/dto/requests/product-preview.filter.dto.ts',
      );

      expect(content).toContain('export class ProductPreviewFilterDto');
      expect(content).toContain('limit?: number | null;');
      expect(content).toContain('asOfDate?: string | null;');
      expect(content).toContain('search?: string | null;');
      expect(content).toContain(
        'import { IsISO8601, IsInt, IsOptional, IsString, Matches, MaxLength } from "class-validator";',
      );
    });

    it('previews DTO generation without writing files on dry-run', async () => {
      await generateModule('inventory', { path: testDir, dryRun: true });
      await generateDto('UpdateProduct', {
        module: 'inventory',
        path: testDir,
        kind: 'update',
        dryRun: true,
      });

      const target =
        'src/modules/inventory/transport/http/dto/requests/update-product.request.dto.ts';
      expect(await fs.pathExists(path.join(testDir, target))).toBe(false);
      const plannedFiles = getDryRunFiles().map((change) =>
        path.relative(testDir, change.filePath),
      );
      expect(plannedFiles).toContain(target);
    });

    it('rejects unknown DTO kinds with allowed kind guidance', async () => {
      await generateModule('inventory', { path: testDir });

      await expect(
        generateDto('Product', { module: 'inventory', path: testDir, kind: 'invalid-kind' }),
      ).rejects.toThrow('Unknown DTO kind "invalid-kind". Use request, response or filter.');
    });
  });

  describe('Query Generator', () => {
    it('generates a query, its handler and read model, registered once', async () => {
      await generateModule('test-module', { path: testDir });
      await generateQuery('GetTestQuery', { module: 'test-module', path: testDir });

      const query = await read('test-module', 'application/queries/get-test.query.ts');
      const handler = await read('test-module', 'application/queries/get-test.handler.ts');
      expect(query).toContain('export class GetTestQuery');
      expect(query).not.toContain('QueryQuery');
      expect(handler).toContain('export class GetTestHandler');
      expect(handler).toContain('IQueryHandler');
      expect(
        await fs.pathExists(
          moduleFile('test-module', 'application/read-models/test.read-model.ts'),
        ),
      ).toBe(true);

      const queryIndex = await read('test-module', 'application/queries/index.ts');
      expect(queryIndex).toContain('import { GetTestHandler } from "./get-test.handler";');
      expect(queryIndex).toContain('export const QueryHandlers = [\n  GetTestHandler,\n];');
    });
  });

  describe('Dry-run generation', () => {
    it('reports focused generators without writing module files', async () => {
      const options = { module: 'certifications', path: testDir, dryRun: true };

      await generateModule('certifications', { path: testDir, dryRun: true });
      await generateController('Certification', options);
      await generateService('CertificationGateway', options);
      await generateUseCase('RequestCertification', options);
      await generateEvent('CertificationRequested', options);
      await generateQuery('GetCertification', options);

      expect(await fs.pathExists(path.join(testDir, 'src'))).toBe(false);
      const plannedFiles = getDryRunFiles().map((change) =>
        path.relative(testDir, change.filePath),
      );
      const module = 'src/modules/certifications';
      for (const file of [
        'transport/http/controllers/certification.controller.ts',
        'domain/services/certification-gateway.domain-service.ts',
        'application/commands/request-certification.command.ts',
        'application/commands/request-certification.handler.ts',
        'application/use-cases/request-certification.use-case.ts',
        'domain/events/certification-requested.event.ts',
        'application/queries/get-certification.handler.ts',
      ]) {
        expect(plannedFiles).toContain(`${module}/${file}`);
      }
    });

    it('previews a migration in a custom directory without writing it', async () => {
      const migrationsPath = path.join(testDir, 'src/migrations');

      await createMigration(testDir, {
        name: 'AccountingBaseline',
        path: migrationsPath,
        dryRun: true,
      });

      expect(await fs.pathExists(migrationsPath)).toBe(false);
      expect(
        getDryRunFiles().some(
          (change) =>
            path.dirname(change.filePath) === migrationsPath &&
            path.basename(change.filePath).endsWith('-accounting-baseline.ts'),
        ),
      ).toBe(true);
    });

    it('allows a shared migration directory inside a monorepo workspace', async () => {
      const workspacePath = path.join(testDir, 'workspace');
      const appPath = path.join(workspacePath, 'apps/accounting-api');
      const migrationsPath = path.join(workspacePath, 'packages/infra/src/migrations');
      await fs.ensureDir(path.join(workspacePath, '.git'));
      await fs.ensureDir(appPath);

      await createMigration(appPath, {
        name: 'CustomerSettlementFields',
        path: '../../packages/infra/src/migrations',
        dryRun: true,
      });

      expect(
        getDryRunFiles().some(
          (change) =>
            path.dirname(change.filePath) === migrationsPath &&
            path.basename(change.filePath).endsWith('-customer-settlement-fields.ts'),
        ),
      ).toBe(true);
    });

    it('rejects a migration directory outside the workspace', async () => {
      const workspacePath = path.join(testDir, 'workspace');
      const appPath = path.join(workspacePath, 'apps/accounting-api');
      await fs.ensureDir(path.join(workspacePath, '.git'));
      await fs.ensureDir(appPath);

      expect(() =>
        resolveMigrationOutputPath(appPath, '../../../outside', 'src/database/migrations'),
      ).toThrow('Migration path escapes the project workspace');
    });
  });
});
