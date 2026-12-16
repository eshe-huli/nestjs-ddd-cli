import * as path from 'path';
import chalk from 'chalk';
import { ensureDir, writeFile } from '../../utils/file.utils';
import { platformRoot } from '../../layout/layout';
import { renderTemplateSync } from '../../generation/render';

export async function applyMiddlewareRecipe(basePath: string) {
  const platformFolder = platformRoot(basePath);
  const middlewarePath = path.join(platformFolder, 'middleware');
  const guardsPath = path.join(platformFolder, 'guards');
  const interceptorsPath = path.join(platformFolder, 'interceptors');

  await ensureDir(middlewarePath);
  await ensureDir(guardsPath);
  await ensureDir(interceptorsPath);

  // Request Logger Middleware
  const loggerMiddlewareContent = renderTemplateSync(
    'recipes/middleware/request-logger.middleware.ts.hbs',
  );
  await writeFile(
    path.join(middlewarePath, 'request-logger.middleware.ts'),
    loggerMiddlewareContent,
  );

  // Correlation ID Middleware
  const correlationMiddlewareContent = renderTemplateSync(
    'recipes/middleware/correlation-id.middleware.ts.hbs',
  );
  await writeFile(
    path.join(middlewarePath, 'correlation-id.middleware.ts'),
    correlationMiddlewareContent,
  );

  // Permission Guard
  const permissionGuardContent = renderTemplateSync('recipes/middleware/permission.guard.ts.hbs');
  await writeFile(path.join(guardsPath, 'permission.guard.ts'), permissionGuardContent);

  // Resource Owner Guard
  const resourceOwnerGuardContent = renderTemplateSync(
    'recipes/middleware/resource-owner.guard.ts.hbs',
  );
  await writeFile(path.join(guardsPath, 'resource-owner.guard.ts'), resourceOwnerGuardContent);

  // Transform Response Interceptor
  const transformInterceptorContent = renderTemplateSync(
    'recipes/middleware/transform-response.interceptor.ts.hbs',
  );
  await writeFile(
    path.join(interceptorsPath, 'transform-response.interceptor.ts'),
    transformInterceptorContent,
  );

  // Timing Interceptor
  const timingInterceptorContent = renderTemplateSync(
    'recipes/middleware/timing.interceptor.ts.hbs',
  );
  await writeFile(path.join(interceptorsPath, 'timing.interceptor.ts'), timingInterceptorContent);

  // Timeout Interceptor
  const timeoutInterceptorContent = renderTemplateSync(
    'recipes/middleware/timeout.interceptor.ts.hbs',
  );
  await writeFile(path.join(interceptorsPath, 'timeout.interceptor.ts'), timeoutInterceptorContent);

  // Index exports
  await writeFile(
    path.join(middlewarePath, 'index.ts'),
    `export * from "./request-logger.middleware";
export * from "./correlation-id.middleware";
`,
  );

  await writeFile(
    path.join(guardsPath, 'index.ts'),
    `export * from "./permission.guard";
export * from "./resource-owner.guard";
`,
  );

  await writeFile(
    path.join(interceptorsPath, 'index.ts'),
    renderTemplateSync('recipes/middleware/index.ts.hbs'),
  );

  console.log(chalk.green('  ✓ Request Logger Middleware'));
  console.log(chalk.green('  ✓ Correlation ID Middleware with AsyncLocalStorage'));
  console.log(chalk.green('  ✓ Permission Guard with @Permissions decorator'));
  console.log(chalk.green('  ✓ Resource Owner Guard'));
  console.log(chalk.green('  ✓ Transform Response Interceptor'));
  console.log(chalk.green('  ✓ Timing Interceptor'));
  console.log(chalk.green('  ✓ Timeout Interceptor'));
}
