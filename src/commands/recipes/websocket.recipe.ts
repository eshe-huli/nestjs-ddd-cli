import * as path from 'path';
import chalk from 'chalk';
import { ensureDir, writeFileOnce } from '../../utils/file.utils';
import { platformRoot } from '../../layout/layout';
import { renderTemplateSync } from '../../generation/render';

export async function applyWebSocketRecipe(basePath: string) {
  const platformFolder = platformRoot(basePath);
  const wsPath = path.join(platformFolder, 'websocket');

  await ensureDir(wsPath);
  await ensureDir(path.join(wsPath, 'gateways'));
  await ensureDir(path.join(wsPath, 'decorators'));
  await ensureDir(path.join(wsPath, 'guards'));

  // Base Gateway
  const baseGatewayContent = renderTemplateSync('recipes/websocket/gateways/base.gateway.ts.hbs');
  await writeFileOnce(path.join(wsPath, 'gateways/base.gateway.ts'), baseGatewayContent);

  // Events Gateway
  const eventsGatewayContent = renderTemplateSync(
    'recipes/websocket/gateways/events.gateway.ts.hbs',
  );
  await writeFileOnce(path.join(wsPath, 'gateways/events.gateway.ts'), eventsGatewayContent);

  // Presence service
  const presenceServiceContent = renderTemplateSync('recipes/websocket/presence.service.ts.hbs');
  await writeFileOnce(path.join(wsPath, 'presence.service.ts'), presenceServiceContent);

  // WS JWT Guard
  const wsJwtGuardContent = renderTemplateSync('recipes/websocket/guards/ws-jwt.guard.ts.hbs');
  await writeFileOnce(path.join(wsPath, 'guards/ws-jwt.guard.ts'), wsJwtGuardContent);

  // WebSocket module
  const wsModuleContent = renderTemplateSync('recipes/websocket/websocket.module.ts.hbs');
  await writeFileOnce(path.join(wsPath, 'websocket.module.ts'), wsModuleContent);

  // Index exports
  await writeFileOnce(
    path.join(wsPath, 'index.ts'),
    renderTemplateSync('recipes/websocket/index.ts.hbs'),
  );

  await writeFileOnce(
    path.join(wsPath, 'gateways/index.ts'),
    `export * from "./base.gateway";
export * from "./events.gateway";
`,
  );

  await writeFileOnce(
    path.join(wsPath, 'guards/index.ts'),
    `export * from "./ws-jwt.guard";
`,
  );

  console.log(chalk.green('  ✓ Base WebSocket Gateway with room management'));
  console.log(chalk.green('  ✓ Events Gateway (join/leave rooms, messaging, typing)'));
  console.log(chalk.green('  ✓ Presence Service (online/offline tracking)'));
  console.log(chalk.green('  ✓ WebSocket JWT Guard'));
  console.log(chalk.green('  ✓ WebSocket Module'));
}
