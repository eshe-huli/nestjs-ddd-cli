import * as fs from 'fs-extra';
import * as path from 'path';
import { cosmiconfig, cosmiconfigSync } from 'cosmiconfig';
import type { Accepted, OrderRule } from '../impact/model';

export interface DddConfig {
  /** Folder layout the project generates into; 4 is the ring layout of 4.0. */
  layout?: number;
  /** Existing applications own their infrastructure unless they explicitly run ddd shared. */
  foundation?: 'managed' | 'project';
  impact?: {
    service?: string;
    limits?: Record<string, string[]>;
    /** Order rules, checked by `ddd impact rules`. */
    rules?: OrderRule[];
    /** Types or packages whose calls leave the service, beyond the ones ddd knows. */
    network?: string[];
    accept?: Accepted[];
  };
  orm: 'typeorm' | 'prisma' | 'mikro-orm';
  database: 'postgres' | 'mysql' | 'mongodb' | 'sqlite';
  naming: {
    table: 'snake_case' | 'camelCase' | 'PascalCase';
    dto: 'snake_case' | 'camelCase';
    file: 'kebab-case' | 'snake_case';
  };
  features: {
    delete: boolean;
    softDelete: boolean;
    hardDelete: boolean;
  };
  paths: {
    modules: string;
    migrations: string;
    shared: string;
    platform: string;
    connectors: string;
  };
  templates: {
    custom?: string;
  };
}

const DEFAULT_CONFIG: DddConfig = {
  orm: 'typeorm',
  database: 'postgres',
  naming: {
    table: 'snake_case',
    dto: 'camelCase',
    file: 'kebab-case',
  },
  features: {
    delete: true,
    softDelete: true,
    hardDelete: false,
  },
  paths: {
    modules: 'src/modules',
    migrations: 'src/migrations',
    shared: 'src/shared',
    platform: 'src/platform',
    connectors: 'src/connectors',
  },
  templates: {},
};

// Never reuse one app's foundation policy for another app in a workspace.
const configs = new Map<string, DddConfig>();

export async function loadConfig(basePath = process.cwd()): Promise<DddConfig> {
  const key = path.resolve(basePath);
  const cached = configs.get(key);
  if (cached) return cached;
  const result = await cosmiconfig('ddd').search(key);
  return remember(key, result?.config);
}

export function loadConfigSync(basePath = process.cwd()): DddConfig {
  const key = path.resolve(basePath);
  const cached = configs.get(key);
  if (cached) return cached;
  return remember(key, cosmiconfigSync('ddd').search(key)?.config);
}

function remember(key: string, value?: Partial<DddConfig>): DddConfig {
  if (value?.foundation !== undefined && !['project', 'managed'].includes(value.foundation)) {
    throw new Error('The foundation setting must be "project" or "managed".');
  }
  const config = mergeConfig(DEFAULT_CONFIG, value ?? {});
  configs.set(key, config);
  return config;
}

export function resetConfigCache(): void {
  configs.clear();
}

/**
 * Deep merge configuration objects
 */
function mergeConfig(defaults: DddConfig, overrides: Partial<DddConfig>): DddConfig {
  return {
    layout: overrides.layout ?? defaults.layout,
    ...(overrides.foundation && { foundation: overrides.foundation }),
    ...(overrides.impact && { impact: overrides.impact }),
    orm: overrides.orm || defaults.orm,
    database: overrides.database || defaults.database,
    naming: {
      ...defaults.naming,
      ...(overrides.naming || {}),
    },
    features: {
      ...defaults.features,
      ...(overrides.features || {}),
    },
    paths: {
      ...defaults.paths,
      ...(overrides.paths || {}),
    },
    templates: {
      ...defaults.templates,
      ...(overrides.templates || {}),
    },
  };
}

/**
 * Get a specific config value
 */
export async function getConfigValue<K extends keyof DddConfig>(
  key: K,
  basePath?: string,
): Promise<DddConfig[K]> {
  const config = await loadConfig(basePath);
  return config[key];
}

/**
 * Create a default .dddrc.json file in the specified directory
 */
export async function createDefaultConfig(basePath: string): Promise<void> {
  const configPath = path.join(basePath, '.dddrc.json');

  const configContent = {
    $schema: 'https://unpkg.com/nestjs-ddd-cli/ddd.schema.json',
    ...DEFAULT_CONFIG,
    layout: 4,
  };

  await fs.writeJson(configPath, configContent, { spaces: 2 });
}

const STEPS = {
  type: 'array',
  minItems: 1,
  items: { type: 'string', pattern: '^(read|write|ask|send|publish)(:.+)?$' },
};
const ORDER_SCHEMA = {
  rules: {
    type: 'array',
    description:
      'Order rules for ddd impact rules. The id of a built-in rule replaces it; "off": true turns it off.',
    items: {
      type: 'object',
      required: ['id'],
      additionalProperties: false,
      properties: {
        id: { type: 'string' },
        says: { type: 'string', description: 'The rule in words, shown with each finding' },
        never: { ...STEPS, description: 'Steps that must not happen inside a transaction' },
        inside: { type: 'string', enum: ['transaction'] },
        before: { ...STEPS, description: 'Steps that need an earlier step' },
        need: { ...STEPS, description: 'What must certainly have happened before them' },
        together: { ...STEPS, description: 'Steps that belong in one transaction' },
        except: STEPS,
        entry: {
          type: 'array',
          minItems: 1,
          items: { type: 'string', enum: ['route', 'consumer', 'job', 'event', 'function'] },
          description: 'Only check these entry points',
        },
        off: { type: 'boolean' },
      },
    },
  },
  network: {
    type: 'array',
    items: { type: 'string', minLength: 1 },
    description: 'Types or packages whose calls leave the service, beyond the ones ddd knows',
  },
  accept: {
    type: 'array',
    description: 'Findings that were looked at and are fine',
    items: {
      type: 'object',
      required: ['rule', 'in', 'because'],
      additionalProperties: false,
      properties: {
        rule: { type: 'string', minLength: 1 },
        in: { type: 'string', minLength: 1, description: 'A function, a file or an entry point' },
        because: { type: 'string', minLength: 1 },
      },
    },
  },
};

/**
 * Generate JSON schema for configuration validation
 */
export function getConfigSchema(): object {
  return {
    $schema: 'http://json-schema.org/draft-07/schema#',
    title: 'NestJS DDD CLI Configuration',
    type: 'object',
    properties: {
      layout: {
        type: 'integer',
        enum: [4],
        description:
          'Folder layout: 4 is the ring layout (contracts, domain, application, infrastructure, transport)',
      },
      foundation: {
        type: 'string',
        enum: ['managed', 'project'],
        default: 'managed',
        description:
          'Use project to preserve existing shared code, platform wiring and database migrations during generation.',
      },
      impact: {
        type: 'object',
        properties: {
          service: { type: 'string', minLength: 1 },
          limits: {
            type: 'object',
            additionalProperties: {
              type: 'array',
              items: { type: 'string', minLength: 1 },
              uniqueItems: true,
            },
          },
          ...ORDER_SCHEMA,
        },
      },
      orm: {
        type: 'string',
        enum: ['typeorm', 'prisma', 'mikro-orm'],
        default: 'typeorm',
        description:
          'ORM for persistence. Version 4 generates TypeORM only; prisma and mikro-orm projects stay on nestjs-ddd-cli 3.',
      },
      database: {
        type: 'string',
        enum: ['postgres', 'mysql', 'mongodb', 'sqlite'],
        default: 'postgres',
        description: 'Database type',
      },
      naming: {
        type: 'object',
        properties: {
          table: {
            type: 'string',
            enum: ['snake_case', 'camelCase', 'PascalCase'],
            default: 'snake_case',
          },
          dto: {
            type: 'string',
            enum: ['snake_case', 'camelCase'],
            default: 'camelCase',
          },
          file: {
            type: 'string',
            enum: ['kebab-case', 'snake_case'],
            default: 'kebab-case',
          },
        },
      },
      features: {
        type: 'object',
        properties: {
          delete: {
            type: 'boolean',
            default: true,
            description: 'Generate the generic aggregate deletion surface',
          },
          softDelete: { type: 'boolean', default: true },
          hardDelete: {
            type: 'boolean',
            default: false,
            description:
              'Version 3 only: an explicit hardDelete compatibility helper beside soft delete. Version 4 removes rows only when softDelete is false.',
          },
        },
      },
      paths: {
        type: 'object',
        properties: {
          modules: { type: 'string', default: 'src/modules' },
          migrations: { type: 'string', default: 'src/migrations' },
          shared: { type: 'string', default: 'src/shared' },
          platform: { type: 'string', default: 'src/platform' },
          connectors: { type: 'string', default: 'src/connectors' },
        },
      },
      templates: {
        type: 'object',
        properties: {
          custom: {
            type: 'string',
            description: 'Path to custom templates directory',
          },
        },
      },
    },
  };
}
