import {
  generatePortItem,
  generateProvider,
  PortOptions,
  ProviderOptions,
} from '../generation/providers';

/** ddd provider <name> -m <module> --port <port> [--webhooks] */
export async function addProvider(providerName: string, options: ProviderOptions): Promise<void> {
  await generateProvider(providerName, options);
}

/** ddd generate port <name> -m <module> [--owner] */
export async function generatePort(portName: string, options: PortOptions): Promise<void> {
  await generatePortItem(portName, options);
}
