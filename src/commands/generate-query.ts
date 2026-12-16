import { generateQueryItem, ItemOptions } from '../generation/items';

/** One read: query, handler and read model in application/ (INTENT, DATA). */
export async function generateQuery(queryName: string, options: ItemOptions): Promise<void> {
  await generateQueryItem(queryName, options);
}
