import * as path from 'path';
import chalk from 'chalk';
import { ensureDir, writeFile } from '../../utils/file.utils';
import { platformRoot } from '../../layout/layout';
import { renderTemplateSync } from '../../generation/render';

export async function applyMultiTenancyRecipe(basePath: string) {
  const platformFolder = platformRoot(basePath);
  const tenantPath = path.join(platformFolder, 'tenancy');

  await ensureDir(tenantPath);
  await ensureDir(path.join(tenantPath, 'middleware'));
  await ensureDir(path.join(tenantPath, 'guards'));
  await ensureDir(path.join(tenantPath, 'decorators'));

  // Tenant context
  const tenantContextContent = renderTemplateSync('recipes/multi-tenancy/tenant.context.ts.hbs');
  await writeFile(path.join(tenantPath, 'tenant.context.ts'), tenantContextContent);

  // Tenant middleware
  const tenantMiddlewareContent = renderTemplateSync(
    'recipes/multi-tenancy/middleware/tenant.middleware.ts.hbs',
  );
  await writeFile(
    path.join(tenantPath, 'middleware/tenant.middleware.ts'),
    tenantMiddlewareContent,
  );

  // Tenant guard
  const tenantGuardContent = renderTemplateSync('recipes/multi-tenancy/guards/tenant.guard.ts.hbs');
  await writeFile(path.join(tenantPath, 'guards/tenant.guard.ts'), tenantGuardContent);

  // Tenant-aware repository
  const tenantRepositoryContent = renderTemplateSync(
    'recipes/multi-tenancy/tenant-aware.repository.ts.hbs',
  );
  await writeFile(path.join(tenantPath, 'tenant-aware.repository.ts'), tenantRepositoryContent);

  // Tenant decorator
  const tenantDecoratorContent = renderTemplateSync(
    'recipes/multi-tenancy/decorators/tenant.decorator.ts.hbs',
  );
  await writeFile(path.join(tenantPath, 'decorators/tenant.decorator.ts'), tenantDecoratorContent);

  // Tenant module
  const tenantModuleContent = renderTemplateSync('recipes/multi-tenancy/tenant.module.ts.hbs');
  await writeFile(path.join(tenantPath, 'tenant.module.ts'), tenantModuleContent);

  // Index exports
  await writeFile(
    path.join(tenantPath, 'index.ts'),
    renderTemplateSync('recipes/multi-tenancy/index.ts.hbs'),
  );

  await writeFile(
    path.join(tenantPath, 'middleware/index.ts'),
    `export * from "./tenant.middleware";
`,
  );

  await writeFile(
    path.join(tenantPath, 'guards/index.ts'),
    `export * from "./tenant.guard";
`,
  );

  await writeFile(
    path.join(tenantPath, 'decorators/index.ts'),
    `export * from "./tenant.decorator";
`,
  );

  console.log(chalk.green('  ✓ Tenant context with AsyncLocalStorage'));
  console.log(chalk.green('  ✓ Multiple tenant resolvers (subdomain, header, path, JWT)'));
  console.log(chalk.green('  ✓ Tenant middleware'));
  console.log(chalk.green('  ✓ Tenant feature guard'));
  console.log(chalk.green('  ✓ Tenant isolation guard'));
  console.log(chalk.green('  ✓ Tenant-aware repository base class'));
  console.log(chalk.green('  ✓ Tenant decorators (@CurrentTenant, @TenantId)'));
  console.log(chalk.green('  ✓ Tenant module with strategy selection'));
}
