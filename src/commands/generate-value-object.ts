import chalk from 'chalk';
import { generateShared } from './generate-shared';
import { generateValueObjectItem, ItemOptions } from '../generation/items';

/**
 * A value object in a module's domain/value-objects, or with --shared in the
 * kernel. Fields use the --fields syntax; without fields it holds one string.
 */
export async function generateValueObject(name: string, options: ItemOptions): Promise<void> {
  await generateValueObjectItem(name, options);
}

/** The value-object base, Money, Percentage and IDs are part of the kernel. */
export async function setupValueObjects(basePath: string): Promise<void> {
  console.log(chalk.gray('Value-object bases come with the kernel; writing it with "ddd shared".'));
  await generateShared({ path: basePath });
}
