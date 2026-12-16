import * as fs from 'fs';
import * as path from 'path';
import chalk from 'chalk';
import { ensureDir, writeFile } from '../utils/file.utils';
import { renderTemplateSync } from '../generation/render';

export interface TestScaffoldOptions {
  path?: string;
  module?: string;
  type?: 'unit' | 'integration' | 'e2e' | 'all';
  coverage?: boolean;
}

interface EntityInfo {
  name: string;
  moduleName: string;
  fields: Array<{ name: string; type: string }>;
  hasRelations: boolean;
}

export async function generateTestScaffold(
  entityName: string,
  options: TestScaffoldOptions = {},
): Promise<void> {
  console.log(chalk.bold.blue(`\n🧪 Generating Test Scaffold for ${entityName}\n`));

  const basePath = options.path || process.cwd();
  const moduleName = options.module || entityName.toLowerCase();
  const modulePath = path.join(basePath, 'src/modules', moduleName);

  if (!fs.existsSync(modulePath)) {
    console.log(chalk.red(`❌ Module "${moduleName}" not found.`));
    return;
  }

  // Find entity and extract info
  const entityInfo = await extractEntityInfo(modulePath, entityName);

  if (!entityInfo) {
    console.log(chalk.yellow(`⚠️ Entity "${entityName}" not found, generating generic tests.`));
  }

  const testType = options.type || 'all';

  // Generate test factory
  await generateFactory(modulePath, entityName, entityInfo);

  // Generate unit tests
  if (testType === 'unit' || testType === 'all') {
    await generateUnitTests(modulePath, entityName, entityInfo);
  }

  // Generate integration tests
  if (testType === 'integration' || testType === 'all') {
    await generateIntegrationTests(modulePath, entityName, entityInfo);
  }

  // Generate E2E tests
  if (testType === 'e2e' || testType === 'all') {
    await generateE2ETests(basePath, moduleName, entityName, entityInfo);
  }

  console.log(chalk.green(`\n✅ Test scaffold generated for ${entityName}`));
}

async function extractEntityInfo(
  modulePath: string,
  entityName: string,
): Promise<EntityInfo | null> {
  const entityFiles = findFiles(modulePath, '.entity.ts');
  const entityFile = entityFiles.find((f) =>
    path.basename(f).toLowerCase().includes(entityName.toLowerCase()),
  );

  if (!entityFile) return null;

  const content = fs.readFileSync(entityFile, 'utf-8');
  const fields: Array<{ name: string; type: string }> = [];

  // Extract fields
  const fieldRegex = /@Column[^)]*\)\s*(\w+)(?:\?)?:\s*(\w+)/g;
  let match;

  while ((match = fieldRegex.exec(content)) !== null) {
    fields.push({ name: match[1], type: match[2] });
  }

  const hasRelations =
    content.includes('@ManyToOne') ||
    content.includes('@OneToMany') ||
    content.includes('@OneToOne') ||
    content.includes('@ManyToMany');

  return {
    name: entityName,
    moduleName: path.basename(modulePath),
    fields,
    hasRelations,
  };
}

async function generateFactory(
  modulePath: string,
  entityName: string,
  info: EntityInfo | null,
): Promise<void> {
  const testPath = path.join(modulePath, '__tests__');
  const factoriesPath = path.join(testPath, 'factories');
  await ensureDir(factoriesPath);

  const pascalName = toPascalCase(entityName);
  const camelName = toCamelCase(entityName);

  const fieldGenerators =
    info?.fields
      .map((f) => {
        const generator = getFieldGenerator(f.name, f.type);
        return `    ${f.name}: ${generator},`;
      })
      .join('\n') || renderTemplateSync('test/scaffold/default-factory-fields.fragment.hbs');

  const content = renderTemplateSync('test/scaffold/factory.ts.hbs', {
    pascalName,
    kebabEntityName: toKebabCase(entityName),
    fieldsLinesValue:
      info?.fields.map((f) => `  ${f.name}?: ${mapToTsType(f.type)};`).join('\n') ||
      '  name?: string;',
    fieldGenerators,
    fieldsLinesValue2:
      info?.fields
        .map(
          (f) => `  with${toPascalCase(f.name)}(${f.name}: ${mapToTsType(f.type)}): this {
    this.data.${f.name} = ${f.name};
    return this;
  }`,
        )
        .join('\n\n') ||
      `  withName(name: string): this {
    this.data.name = name;
    return this;
  }`,
  });

  await writeFile(path.join(factoriesPath, `${toKebabCase(entityName)}.factory.ts`), content);
  console.log(chalk.green(`  ✓ Factory: ${entityName}Factory`));
}

async function generateUnitTests(
  modulePath: string,
  entityName: string,
  info: EntityInfo | null,
): Promise<void> {
  const testPath = path.join(modulePath, '__tests__/unit');
  await ensureDir(testPath);

  const pascalName = toPascalCase(entityName);
  const camelName = toCamelCase(entityName);

  // Service unit test
  const serviceTestContent = renderTemplateSync('test/scaffold/service.spec.ts.hbs', {
    pascalName,
    kebabEntityName: toKebabCase(entityName),
    camelName,
  });

  await writeFile(
    path.join(testPath, `${toKebabCase(entityName)}.service.spec.ts`),
    serviceTestContent,
  );
  console.log(chalk.green(`  ✓ Unit test: ${entityName}Service`));

  // Entity unit test
  const entityTestContent = renderTemplateSync('test/scaffold/entity.spec.ts.hbs', {
    pascalName,
    kebabEntityName: toKebabCase(entityName),
    camelName,
  });

  await writeFile(
    path.join(testPath, `${toKebabCase(entityName)}.entity.spec.ts`),
    entityTestContent,
  );
  console.log(chalk.green(`  ✓ Unit test: ${entityName} Entity`));
}

async function generateIntegrationTests(
  modulePath: string,
  entityName: string,
  info: EntityInfo | null,
): Promise<void> {
  const testPath = path.join(modulePath, '__tests__/integration');
  await ensureDir(testPath);

  const pascalName = toPascalCase(entityName);
  const camelName = toCamelCase(entityName);

  const content = renderTemplateSync('test/scaffold/integration.spec.ts.hbs', {
    pascalName,
    kebabEntityName: toKebabCase(entityName),
    camelName,
  });

  await writeFile(path.join(testPath, `${toKebabCase(entityName)}.integration.spec.ts`), content);
  console.log(chalk.green(`  ✓ Integration test: ${entityName}Service`));
}

async function generateE2ETests(
  basePath: string,
  moduleName: string,
  entityName: string,
  info: EntityInfo | null,
): Promise<void> {
  const e2ePath = path.join(basePath, 'test');
  await ensureDir(e2ePath);

  const pascalName = toPascalCase(entityName);
  const kebabName = toKebabCase(entityName);
  const pluralName = kebabName + 's';

  const content = renderTemplateSync('test/scaffold/e2e-spec.ts.hbs', {
    pascalName,
    pluralName,
    kebabName,
  });

  await writeFile(path.join(e2ePath, `${toKebabCase(entityName)}.e2e-spec.ts`), content);
  console.log(chalk.green(`  ✓ E2E test: ${entityName}Controller`));
}

function getFieldGenerator(name: string, type: string): string {
  const generators: Record<string, string> = {
    string: 'faker.lorem.word()',
    number: 'faker.number.int({ min: 1, max: 1000 })',
    boolean: 'faker.datatype.boolean()',
    Date: 'faker.date.past()',
    text: 'faker.lorem.paragraph()',
  };

  // Special cases based on field name
  if (name.includes('email')) return 'faker.internet.email()';
  if (name.includes('name')) return 'faker.person.fullName()';
  if (name.includes('firstName')) return 'faker.person.firstName()';
  if (name.includes('lastName')) return 'faker.person.lastName()';
  if (name.includes('url') || name.includes('Url')) return 'faker.internet.url()';
  if (name.includes('phone')) return 'faker.phone.number()';
  if (name.includes('address')) return 'faker.location.streetAddress()';
  if (name.includes('price') || name.includes('amount'))
    return 'faker.number.float({ min: 0, max: 1000, fractionDigits: 2 })';
  if (name.includes('description') || name.includes('bio')) return 'faker.lorem.paragraph()';

  return generators[type] || 'faker.lorem.word()';
}

function mapToTsType(type: string): string {
  const map: Record<string, string> = {
    string: 'string',
    number: 'number',
    boolean: 'boolean',
    Date: 'Date',
    text: 'string',
  };
  return map[type] || 'any';
}

function findFiles(dir: string, extension: string): string[] {
  const files: string[] = [];
  function scan(d: string) {
    if (!fs.existsSync(d)) return;
    const entries = fs.readdirSync(d, { withFileTypes: true });
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) scan(p);
      else if (e.name.endsWith(extension)) files.push(p);
    }
  }
  scan(dir);
  return files;
}

function toPascalCase(str: string): string {
  return str
    .split(/[-_\s]+/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join('');
}

function toCamelCase(str: string): string {
  const pascal = toPascalCase(str);
  return pascal.charAt(0).toLowerCase() + pascal.slice(1);
}

function toKebabCase(str: string): string {
  return str
    .replace(/([a-z])([A-Z])/g, '$1-$2')
    .replace(/[\s_]+/g, '-')
    .toLowerCase();
}
