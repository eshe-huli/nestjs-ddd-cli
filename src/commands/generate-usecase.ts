import { generateUseCaseItem, ItemOptions } from '../generation/items';

/** One intent: command, handler and use case in application/ (INTENT). */
export async function generateUseCase(useCaseName: string, options: ItemOptions): Promise<void> {
  await generateUseCaseItem(useCaseName, options);
}
