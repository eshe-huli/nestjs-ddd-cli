import * as path from 'path';
import chalk from 'chalk';
import { writeFileOnce } from '../../utils/file.utils';
import { platformRoot } from '../../layout/layout';
import { renderTemplateSync } from '../../generation/render';

const FILES = [
  'message.types',
  'messaging.settings',
  'rabbitmq.connection',
  'message.publisher',
  'subscribe.decorator',
  'message.consumer',
  'messaging.module',
  'index',
];

export async function applyMessageQueueRecipe(basePath: string) {
  const target = path.join(platformRoot(basePath), 'messaging');
  for (const file of FILES) {
    await writeFileOnce(
      path.join(target, `${file}.ts`),
      renderTemplateSync(`recipes/message-queue/${file}.ts.hbs`),
    );
  }
  console.log(
    chalk.gray(
      '  Import MessagingModule and set RABBITMQ_URL. Publish with MessagePublisher.publish(type, payload);\n' +
        '  consume with @Subscribe({ queue, routingKeys }) on any provider. Handlers dedupe on message.id.',
    ),
  );
}
