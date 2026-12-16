import chalk from 'chalk';
import { generateShared } from './generate-shared';
import { generateDomainServiceItem, ItemOptions } from '../generation/items';

/** A domain service: a rule that belongs to no single aggregate (INTENT). */
export async function generateDomainService(name: string, options: ItemOptions): Promise<void> {
  await generateDomainServiceItem(name, options);
}

/** Domain services need no base class; the kernel holds errors and events. */
export async function setupDomainServiceInfrastructure(basePath: string): Promise<void> {
  console.log(
    chalk.gray('Domain services need no base class; writing the kernel with "ddd shared".'),
  );
  await generateShared({ path: basePath });
}
