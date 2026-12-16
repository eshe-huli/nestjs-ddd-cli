import * as fs from 'fs';
import * as path from 'path';
import chalk from 'chalk';
import { writeFile } from '../utils/file.utils';

export interface EnvManagerOptions {
  path?: string;
  environment?: string;
}

interface EnvVariable {
  name: string;
  value?: string;
  type: 'string' | 'number' | 'boolean' | 'url' | 'secret';
  required: boolean;
  description?: string;
  default?: string;
  example?: string;
}

interface EnvSchema {
  variables: EnvVariable[];
  groups: Array<{
    name: string;
    variables: string[];
  }>;
}

export async function initEnvManager(
  basePath: string,
  _options: EnvManagerOptions = {},
): Promise<void> {
  console.log(chalk.bold.blue('\n🔐 Initializing Environment Management\n'));

  // Generate environment schema
  await generateEnvSchema(basePath);

  // Generate environment files
  await generateEnvFiles(basePath);

  // Typed settings and their boot validation are the foundation's (EDGE):
  // src/platform/config/env.schema.ts is the only reader of the environment.
  console.log(
    chalk.gray(
      '  Add each setting to src/platform/config/env.schema.ts; the service refuses to start without it.',
    ),
  );

  console.log(chalk.green('\n✅ Environment management configured!'));
}

async function generateEnvSchema(basePath: string): Promise<void> {
  const schema: EnvSchema = {
    variables: [
      // Application
      {
        name: 'NODE_ENV',
        type: 'string',
        required: true,
        default: 'development',
        description: 'Application environment',
      },
      {
        name: 'PORT',
        type: 'number',
        required: false,
        default: '3000',
        description: 'Server port',
      },
      {
        name: 'HOST',
        type: 'string',
        required: false,
        default: '0.0.0.0',
        description: 'Server host',
      },
      {
        name: 'API_PREFIX',
        type: 'string',
        required: false,
        default: 'api',
        description: 'API route prefix',
      },

      // Database
      {
        name: 'DATABASE_URL',
        type: 'url',
        required: true,
        description: 'Database connection URL',
        example: 'postgres://user:pass@localhost:5432/db',
      },
      {
        name: 'DATABASE_SSL',
        type: 'boolean',
        required: false,
        default: 'false',
        description: 'Enable SSL for database',
      },
      {
        name: 'DATABASE_POOL_SIZE',
        type: 'number',
        required: false,
        default: '10',
        description: 'Database connection pool size',
      },

      // Authentication
      { name: 'JWT_SECRET', type: 'secret', required: true, description: 'JWT signing secret' },
      {
        name: 'JWT_EXPIRATION',
        type: 'string',
        required: false,
        default: '7d',
        description: 'JWT token expiration',
      },
      {
        name: 'REFRESH_TOKEN_SECRET',
        type: 'secret',
        required: false,
        description: 'Refresh token secret',
      },

      // Redis
      {
        name: 'REDIS_URL',
        type: 'url',
        required: false,
        description: 'Redis connection URL',
        example: 'redis://localhost:6379',
      },

      // External Services
      { name: 'SMTP_HOST', type: 'string', required: false, description: 'SMTP server host' },
      {
        name: 'SMTP_PORT',
        type: 'number',
        required: false,
        default: '587',
        description: 'SMTP server port',
      },
      { name: 'SMTP_USER', type: 'string', required: false, description: 'SMTP username' },
      { name: 'SMTP_PASS', type: 'secret', required: false, description: 'SMTP password' },

      // AWS
      {
        name: 'AWS_REGION',
        type: 'string',
        required: false,
        default: 'us-east-1',
        description: 'AWS region',
      },
      { name: 'AWS_ACCESS_KEY_ID', type: 'secret', required: false, description: 'AWS access key' },
      {
        name: 'AWS_SECRET_ACCESS_KEY',
        type: 'secret',
        required: false,
        description: 'AWS secret key',
      },
      { name: 'S3_BUCKET', type: 'string', required: false, description: 'S3 bucket name' },

      // Monitoring
      {
        name: 'SENTRY_DSN',
        type: 'url',
        required: false,
        description: 'Sentry DSN for error tracking',
      },
      {
        name: 'LOG_LEVEL',
        type: 'string',
        required: false,
        default: 'info',
        description: 'Log level (debug, info, warn, error)',
      },
    ],
    groups: [
      { name: 'Application', variables: ['NODE_ENV', 'PORT', 'HOST', 'API_PREFIX'] },
      { name: 'Database', variables: ['DATABASE_URL', 'DATABASE_SSL', 'DATABASE_POOL_SIZE'] },
      {
        name: 'Authentication',
        variables: ['JWT_SECRET', 'JWT_EXPIRATION', 'REFRESH_TOKEN_SECRET'],
      },
      { name: 'Redis', variables: ['REDIS_URL'] },
      { name: 'Email', variables: ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS'] },
      {
        name: 'AWS',
        variables: ['AWS_REGION', 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'S3_BUCKET'],
      },
      { name: 'Monitoring', variables: ['SENTRY_DSN', 'LOG_LEVEL'] },
    ],
  };

  await writeFile(path.join(basePath, 'env.schema.json'), JSON.stringify(schema, null, 2));
  console.log(chalk.green('  ✓ env.schema.json'));
}

async function generateEnvFiles(basePath: string): Promise<void> {
  const schemaPath = path.join(basePath, 'env.schema.json');
  const schema: EnvSchema = JSON.parse(fs.readFileSync(schemaPath, 'utf-8'));

  // .env.example
  let example = '# Environment Variables\n# Copy this file to .env and fill in the values\n\n';

  for (const group of schema.groups) {
    example += `# ${group.name}\n`;
    for (const varName of group.variables) {
      const variable = schema.variables.find((v) => v.name === varName);
      if (variable) {
        if (variable.description) {
          example += `# ${variable.description}\n`;
        }
        const value = variable.example || variable.default || '';
        example += `${variable.name}=${value}\n`;
      }
    }
    example += '\n';
  }

  await writeFile(path.join(basePath, '.env.example'), example);
  console.log(chalk.green('  ✓ .env.example'));

  // .env.development
  let dev = '# Development Environment\n\n';
  dev += 'NODE_ENV=development\n';
  dev += 'PORT=3000\n';
  dev += 'HOST=localhost\n\n';
  dev += '# Database\n';
  dev += 'DATABASE_URL=postgres://postgres:postgres@localhost:5432/app_dev\n\n';
  dev += '# Auth\n';
  dev += 'JWT_SECRET=dev-secret-change-in-production\n';
  dev += 'JWT_EXPIRATION=1d\n\n';
  dev += '# Logging\n';
  dev += 'LOG_LEVEL=debug\n';

  await writeFile(path.join(basePath, '.env.development'), dev);
  console.log(chalk.green('  ✓ .env.development'));

  // .env.test
  let test = '# Test Environment\n\n';
  test += 'NODE_ENV=test\n';
  test += 'PORT=3001\n\n';
  test += '# Database (use separate test database)\n';
  test += 'DATABASE_URL=postgres://postgres:postgres@localhost:5432/app_test\n\n';
  test += '# Auth\n';
  test += 'JWT_SECRET=test-secret\n\n';
  test += '# Logging\n';
  test += 'LOG_LEVEL=error\n';

  await writeFile(path.join(basePath, '.env.test'), test);
  console.log(chalk.green('  ✓ .env.test'));

  // .env.production.example
  let prod = '# Production Environment\n# DO NOT commit actual production values!\n\n';
  prod += 'NODE_ENV=production\n';
  prod += 'PORT=3000\n';
  prod += 'HOST=0.0.0.0\n\n';
  prod += '# Database (use connection pooler in production)\n';
  prod += 'DATABASE_URL=\n';
  prod += 'DATABASE_SSL=true\n';
  prod += 'DATABASE_POOL_SIZE=20\n\n';
  prod += '# Auth (use strong secrets)\n';
  prod += 'JWT_SECRET=\n';
  prod += 'JWT_EXPIRATION=7d\n\n';
  prod += '# Monitoring\n';
  prod += 'SENTRY_DSN=\n';
  prod += 'LOG_LEVEL=info\n';

  await writeFile(path.join(basePath, '.env.production.example'), prod);
  console.log(chalk.green('  ✓ .env.production.example'));
}

export async function validateEnvCommand(basePath: string): Promise<void> {
  console.log(chalk.bold.blue('\n🔍 Validating Environment Variables\n'));

  const schemaPath = path.join(basePath, 'env.schema.json');

  if (!fs.existsSync(schemaPath)) {
    console.log(chalk.yellow('No env.schema.json found. Run `ddd env init` first.'));
    return;
  }

  const schema: EnvSchema = JSON.parse(fs.readFileSync(schemaPath, 'utf-8'));
  const errors: string[] = [];
  const warnings: string[] = [];

  for (const variable of schema.variables) {
    const value = process.env[variable.name];

    if (variable.required && !value) {
      errors.push(`Missing required variable: ${variable.name}`);
    } else if (!value && variable.default) {
      warnings.push(`Using default for ${variable.name}: ${variable.default}`);
    }

    if (value && variable.type === 'number' && isNaN(Number(value))) {
      errors.push(`${variable.name} should be a number, got: ${value}`);
    }

    if (value && variable.type === 'boolean' && !['true', 'false', '1', '0'].includes(value)) {
      errors.push(`${variable.name} should be a boolean, got: ${value}`);
    }

    if (value && variable.type === 'url') {
      try {
        new URL(value);
      } catch {
        errors.push(`${variable.name} should be a valid URL, got: ${value}`);
      }
    }
  }

  if (errors.length > 0) {
    console.log(chalk.red('❌ Validation Errors:'));
    errors.forEach((e) => console.log(chalk.red(`  • ${e}`)));
  }

  if (warnings.length > 0) {
    console.log(chalk.yellow('\n⚠️ Warnings:'));
    warnings.forEach((w) => console.log(chalk.yellow(`  • ${w}`)));
  }

  if (errors.length === 0) {
    console.log(chalk.green('✅ All environment variables are valid!'));
  } else {
    process.exit(1);
  }
}
