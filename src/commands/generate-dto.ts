import { generateDtoItem, ItemOptions } from '../generation/items';

/** A request, filter or response DTO in transport/http/dto (EDGE). */
export async function generateDto(dtoName: string, options: ItemOptions): Promise<void> {
  await generateDtoItem(dtoName, options);
}
