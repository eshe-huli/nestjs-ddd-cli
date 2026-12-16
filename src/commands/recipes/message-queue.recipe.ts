import * as path from 'path';
import chalk from 'chalk';
import { ensureDir, writeFile } from '../../utils/file.utils';
import { platformRoot } from '../../layout/layout';
import { renderTemplateSync } from '../../generation/render';

export async function applyMessageQueueRecipe(basePath: string) {
  const platformFolder = platformRoot(basePath);
  const mqPath = path.join(platformFolder, 'messaging');

  await ensureDir(mqPath);
  await ensureDir(path.join(mqPath, 'producers'));
  await ensureDir(path.join(mqPath, 'consumers'));
  await ensureDir(path.join(mqPath, 'decorators'));

  // Message types
  const messageTypesContent = renderTemplateSync('recipes/message-queue/message.types.ts.hbs');
  await writeFile(path.join(mqPath, 'message.types.ts'), messageTypesContent);

  // RabbitMQ Connection
  const connectionContent = renderTemplateSync('recipes/message-queue/rabbitmq.connection.ts.hbs');
  await writeFile(path.join(mqPath, 'rabbitmq.connection.ts'), connectionContent);

  // Message Producer
  const producerContent = renderTemplateSync(
    'recipes/message-queue/producers/message.producer.ts.hbs',
  );
  await writeFile(path.join(mqPath, 'producers/message.producer.ts'), producerContent);

  // Message Consumer
  const consumerContent = renderTemplateSync(
    'recipes/message-queue/consumers/message.consumer.ts.hbs',
  );
  await writeFile(path.join(mqPath, 'consumers/message.consumer.ts'), consumerContent);

  // Subscribe decorator
  const subscribeDecoratorContent = renderTemplateSync(
    'recipes/message-queue/decorators/subscribe.decorator.ts.hbs',
  );
  await writeFile(
    path.join(mqPath, 'decorators/subscribe.decorator.ts'),
    subscribeDecoratorContent,
  );

  // Messaging module
  const moduleContent = renderTemplateSync('recipes/message-queue/messaging.module.ts.hbs');
  await writeFile(path.join(mqPath, 'messaging.module.ts'), moduleContent);

  // Index exports
  await writeFile(
    path.join(mqPath, 'index.ts'),
    renderTemplateSync('recipes/message-queue/index.ts.hbs'),
  );

  await writeFile(
    path.join(mqPath, 'producers/index.ts'),
    `export * from "./message.producer";
`,
  );

  await writeFile(
    path.join(mqPath, 'consumers/index.ts'),
    `export * from "./message.consumer";
`,
  );

  await writeFile(
    path.join(mqPath, 'decorators/index.ts'),
    `export * from "./subscribe.decorator";
`,
  );

  console.log(chalk.green('  ✓ Message types and interfaces'));
  console.log(chalk.green('  ✓ RabbitMQ connection manager with reconnection'));
  console.log(chalk.green('  ✓ Message producer (publish, sendToQueue, delayed)'));
  console.log(chalk.green('  ✓ Message consumer with retry and DLQ'));
  console.log(chalk.green('  ✓ @Subscribe decorator'));
  console.log(chalk.green('  ✓ Messaging module with auto-discovery'));
}
