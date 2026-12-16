import * as fs from 'fs-extra';
import * as path from 'path';
import { cosmiconfig, cosmiconfigSync } from 'cosmiconfig';

export interface DddConfig {
  /** Folder layout the project generates into; 4 is the ring layout of 4.0. */
  layout?: number;
  orm: 'typeorm' | 'prisma' | 'mikro-orm';
  database: 'postgres' | 'mysql' | 'mongodb' | 'sqlite';
  naming: {
    table: 'snake_case' | 'camelCase' | 'PascalCase';
    dto: 'snake_case' | 'camelCase';
    file: 'kebab-case' | 'snake_case';
  };
  features: {
    swagger: boolean;
    pagination: boolean;
    delete: boolean;
    softDelete: boolean;
    hardDelete: boolean;
    timestamps: boolean;
    tests: boolean;
    events: boolean;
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
    swagger: true,
    pagination: true,
    delete: true,
    softDelete: true,
    hardDelete: false,
    timestamps: true,
    tests: false,
    events: false,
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

let cachedConfig: DddConfig | null = null;

/**
 * Load configuration from .dddrc.json or ddd.config.js
 */
export async function loadConfig(basePath?: string): Promise<DddConfig> {
  if (cachedConfig) {
    return cachedConfig;
  }

  const searchPath = basePath || process.cwd();

  try {
    const explorer = cosmiconfig('ddd');
    const result = await explorer.search(searchPath);

    if (result && result.config) {
      cachedConfig = mergeConfig(DEFAULT_CONFIG, result.config);
      return cachedConfig;
    }
  } catch (error) {
    // Ignore errors, use defaults
  }

  cachedConfig = DEFAULT_CONFIG;
  return cachedConfig;
}

/** The same configuration as loadConfig, for commands that write synchronously. */
export function loadConfigSync(basePath?: string): DddConfig {
  if (cachedConfig) {
    return cachedConfig;
  }
  try {
    const result = cosmiconfigSync('ddd').search(basePath || process.cwd());
    if (result && result.config) {
      cachedConfig = mergeConfig(DEFAULT_CONFIG, result.config);
      return cachedConfig;
    }
  } catch {
    // Ignore errors, use defaults
  }
  cachedConfig = DEFAULT_CONFIG;
  return cachedConfig;
}

/**
 * Reset cached config (useful for testing)
 */
export function resetConfigCache(): void {
  cachedConfig = null;
}

/**
 * Deep merge configuration objects
 */
function mergeConfig(defaults: DddConfig, overrides: Partial<DddConfig>): DddConfig {
  return {
    layout: overrides.layout ?? defaults.layout,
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
          swagger: { type: 'boolean', default: true },
          pagination: { type: 'boolean', default: true },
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
          timestamps: { type: 'boolean', default: true },
          tests: { type: 'boolean', default: false },
          events: { type: 'boolean', default: false },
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
