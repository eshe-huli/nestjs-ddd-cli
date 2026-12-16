import { generateEventItem, ItemOptions } from '../generation/items';

/** A domain event in domain/events (EVENT). */
export async function generateEvent(eventName: string, options: ItemOptions): Promise<void> {
  await generateEventItem(eventName, options);
}
