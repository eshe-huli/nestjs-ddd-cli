import { generateControllerItem, ItemOptions } from '../generation/items';

/** An HTTP controller in transport/http/controllers (INTENT). */
export async function generateController(
  controllerName: string,
  options: ItemOptions,
): Promise<void> {
  await generateControllerItem(controllerName, options);
}
