import { generateDomainServiceItem, ItemOptions } from '../generation/items';

/**
 * A domain service in domain/services. Application logic belongs in a use
 * case (ddd g usecase); there is no generic "service" role.
 */
export async function generateService(serviceName: string, options: ItemOptions): Promise<void> {
  await generateDomainServiceItem(serviceName, options);
}
