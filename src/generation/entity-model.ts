import { Artifact, ModuleLayout } from '../layout/layout';
import {
  toCamelCase,
  toKebabCase,
  toPascalCase,
  toPlural,
  toSnakeCase,
} from '../utils/naming.utils';
import {
  bindAggregate,
  buildEntityFields,
  classValidatorImports,
  EntityFields,
  FieldModel,
  Vocabulary,
} from './fields';

export interface EntityOptions {
  fields?: string;
  publicId?: boolean;
  /** False with --no-delete. */
  delete?: boolean;
  softDelete: boolean;
}

interface VocabularyRef extends Vocabulary {
  importPath: string;
}

interface UniqueFieldModel extends FieldModel {
  findMethod: string;
  findParams: string;
  findArgs: string;
  whereShorthand: string;
  errorClass: string;
  errorImport: string;
  errorArtifact: Artifact;
  /** The unique index that also guards the value against concurrent writers. */
  constraint: string;
}

interface TransportFieldModel extends FieldModel {
  createValue: string;
  changeValue: string;
}

/**
 * Everything the aggregate templates need about one entity, computed once:
 * names, artifacts, fields per ring and the SQL of its table.
 */
export function buildEntityModel(layout: ModuleLayout, entityName: string, options: EntityOptions) {
  const kebab = toKebabCase(entityName);
  const pascal = toPascalCase(kebab);
  const camel = toCamelCase(kebab);
  const plural = toKebabCase(toPlural(kebab));
  const pluralPascal = toPascalCase(plural);
  const pluralCamel = toCamelCase(plural);
  const label = kebab.replace(/-/g, ' ');
  const labelPlural = plural.replace(/-/g, ' ');
  const table = toSnakeCase(plural);
  const ef: EntityFields = buildEntityFields(kebab, options.fields);
  const publicId = options.publicId === true;
  const deleteEnabled = options.delete !== false;
  const softDelete = deleteEnabled && options.softDelete;
  const hardDelete = deleteEnabled && !options.softDelete;
  const tenant = ef.tenantField !== undefined;
  const updateEnabled = ef.updateFields.length > 0;

  const a = {
    aggregate: layout.artifact('aggregate', kebab),
    idVo: layout.artifact('valueObject', `${kebab}-id`),
    notFoundError: layout.artifact('domainError', `${kebab}-not-found`),
    createdEvent: layout.artifact('domainEvent', `${kebab}-created`),
    updatedEvent: layout.artifact('domainEvent', `${kebab}-updated`),
    deletedEvent: layout.artifact('domainEvent', `${kebab}-deleted`),
    repositoryPort: layout.artifact('repositoryPort', kebab),
    createCommand: layout.artifact('command', `create-${kebab}`),
    createHandler: layout.artifact('commandHandler', `create-${kebab}`),
    updateCommand: layout.artifact('command', `update-${kebab}`),
    updateHandler: layout.artifact('commandHandler', `update-${kebab}`),
    deleteCommand: layout.artifact('command', `delete-${kebab}`),
    deleteHandler: layout.artifact('commandHandler', `delete-${kebab}`),
    createUseCase: layout.artifact('useCase', `create-${kebab}`),
    updateUseCase: layout.artifact('useCase', `update-${kebab}`),
    deleteUseCase: layout.artifact('useCase', `delete-${kebab}`),
    createOperationKey: layout.artifact('operationKey', `create-${kebab}`),
    updateOperationKey: layout.artifact('operationKey', `update-${kebab}`),
    deleteOperationKey: layout.artifact('operationKey', `delete-${kebab}`),
    getQuery: layout.artifact('query', `get-${kebab}-by-id`),
    getHandler: layout.artifact('queryHandler', `get-${kebab}-by-id`),
    listQuery: layout.artifact('query', `list-${plural}`),
    listHandler: layout.artifact('queryHandler', `list-${plural}`),
    readModel: layout.artifact('readModel', kebab),
    readerPort: layout.artifact('applicationPort', `${kebab}-reader`),
    ormEntity: layout.artifact('ormEntity', kebab),
    persistenceMapper: layout.artifact('persistenceMapper', kebab),
    repository: layout.artifact('typeOrmRepository', kebab),
    reader: layout.artifact('typeOrmReader', kebab),
    controller: layout.artifact('controller', kebab),
    createRequest: layout.artifact('requestDto', `create-${kebab}`),
    updateRequest: layout.artifact('requestDto', `update-${kebab}`),
    listFilter: layout.artifact('filterDto', `list-${plural}`),
    response: layout.artifact('responseDto', kebab),
    requestMapper: layout.artifact('requestMapper', kebab),
    responseMapper: layout.artifact('responseMapper', kebab),
  };

  const vocabularies: VocabularyRef[] = ef.vocabularies.map((vocabulary) => ({
    ...vocabulary,
    importPath: layout.artifact('vocabulary', vocabulary.fileBase).importPath,
  }));
  const vocabularyOf = (field: FieldModel) =>
    vocabularies.find((vocabulary) => vocabulary.name === field.vocabulary?.name);
  const vocabulariesOf = (fields: FieldModel[]) =>
    dedupe(
      fields.flatMap((field) => {
        const vocabulary = vocabularyOf(field);
        return vocabulary ? [vocabulary] : [];
      }),
    );

  const fields = ef.fields.map((field) => ({
    ...field,
    toRow: field.toRow.map((statement) => bindAggregate(statement, camel)),
  }));
  const byName = (field: FieldModel) =>
    fields.find((candidate) => candidate.name === field.name) as FieldModel;

  const uniqueFields: UniqueFieldModel[] = ef.uniqueFields.map((field) => {
    const errorArtifact = layout.artifact(
      'domainError',
      `${kebab}-${toKebabCase(field.name)}-taken`,
    );
    const valueType = field.domainType.replace(/ \| null$/, '');
    return {
      ...byName(field),
      findMethod: `findBy${field.pascal}`,
      findParams:
        tenant && !field.isTenant
          ? `tenantId: string, ${field.name}: ${valueType}`
          : `${field.name}: ${valueType}`,
      findArgs: tenant && !field.isTenant ? `tenantId, ${field.name}` : field.name,
      whereShorthand: tenant && !field.isTenant ? `tenantId, ${field.name}` : field.name,
      errorClass: errorArtifact.className,
      errorImport: errorArtifact.importPath,
      errorArtifact,
      constraint: `uq_${table}_${field.snake}`,
    };
  });
  const uniqueUpdateFields = uniqueFields.filter((field) => !field.isServerOwned);

  const readFields = fields.filter((field) => !field.isTenant);
  const transportFields = (list: FieldModel[]): TransportFieldModel[] =>
    list.map((field) => ({ ...byName(field), ...transportValues(field) }));
  const createFields = transportFields(ef.createFields);
  const updateFields = transportFields(ef.updateFields);

  const externalId = publicId ? 'publicId' : 'id';
  const serverOwnedKeys = [
    ...(publicId ? ['"publicId"'] : []),
    ...ef.serverOwnedFields.map((field) => `"${field.name}"`),
  ];
  const otherServerOwned = ef.serverOwnedFields.filter((field) => !field.isTenant);

  const sortFields = [
    { key: 'CreatedAt', value: 'createdAt' },
    { key: 'UpdatedAt', value: 'updatedAt' },
    ...ef.sortable
      .filter((field) => !field.isTenant)
      .map((field) => ({ key: field.pascal, value: field.name })),
  ];

  const routeBase = plural;
  const timestamp = Date.now();

  return {
    module: {
      name: layout.name,
      pascal: layout.pascal,
      camel: layout.camel,
      label: layout.name.replace(/-/g, ' '),
    },
    e: {
      kebab,
      pascal,
      camel,
      plural,
      pluralPascal,
      pluralCamel,
      label,
      labelPlural,
      route: routeBase,
      eventPrefix: `${layout.name}.${kebab}`,
      codePrefix: `${layout.name.replace(/-/g, '_')}.${toSnakeCase(kebab)}`,
    },
    a,
    table,
    fields,
    createFields,
    updateFields,
    readFields,
    uniqueFields,
    uniqueUpdateFields,
    vocabularies,
    uniqueVocabularies: vocabulariesOf(uniqueFields),
    uniqueUpdateVocabularies: vocabulariesOf(uniqueUpdateFields),
    readVocabularies: vocabulariesOf(readFields),
    createVocabularies: vocabulariesOf(createFields),
    updateVocabularies: vocabulariesOf(updateFields),
    sortFields,
    publicId,
    deleteEnabled,
    softDelete,
    hardDelete,
    updateEnabled,
    mutates: updateEnabled || deleteEnabled,
    tenant,
    externalId,
    externalIdAccess: publicId ? 'publicId' : 'id.value',
    externalIdLabel: publicId ? 'public ID' : 'ID',
    externalColumn: externalId,
    lockMethod: publicId ? 'lockByPublicId' : 'lockById',
    lockParam: publicId ? 'publicId: string' : `id: ${a.idVo.className}`,
    lockArg: publicId ? `${camel}Id` : `${a.idVo.className}.fromString(${camel}Id)`,
    lockWhere: publicId ? 'publicId' : 'id: id.value',
    toRowStatements: fields.flatMap((field) => field.toRow),
    createFieldsType: serverOwnedKeys.length
      ? `Omit<Create${pascal}Input, ${serverOwnedKeys.join(' | ')}>`
      : `Create${pascal}Input`,
    updatableKeys: ef.updateFields.length
      ? ef.updateFields.map((field) => `"${field.name}"`).join(' | ')
      : 'never',
    otherServerOwned,
    otherServerOwnedKeys: otherServerOwned.map((field) => `"${field.name}"`).join(' | '),
    otherServerOwnedNames: otherServerOwned.map((field) => field.name).join(', '),
    operations: {
      create: `${layout.name}.create-${kebab}`,
      update: `${layout.name}.update-${kebab}`,
      delete: `${layout.name}.delete-${kebab}`,
    },
    perms: {
      create: `${layout.name}.create`,
      view: `${layout.name}.view`,
      update: `${layout.name}.update`,
      delete: `${layout.name}.delete`,
    },
    ormIndexes: ormIndexes(table, uniqueFields, publicId, softDelete, tenant),
    ormChecks: enumChecks(table, fields),
    sql: tableSql(table, fields, uniqueFields, publicId, softDelete, tenant),
    migration: {
      timestamp,
      className: `Create${toPascalCase(table)}${timestamp}`,
      fileName: `${timestamp}-create-${toKebabCase(table)}.ts`,
    },
    createDtoApiImports: dtoApiImports(createFields),
    createDtoValidators: classValidatorImports(createFields, 'requestDecorators'),
    createDtoNeedsType: createFields.some((field) => field.isMoney),
    updateDtoValidators: classValidatorImports(updateFields, 'updateDecorators'),
    updateDtoNeedsType: updateFields.some((field) => field.isMoney),
    has: {
      ...ef.has,
      createMoney: createFields.some((field) => field.isMoney),
      updateMoney: updateFields.some((field) => field.isMoney),
      readMoney: readFields.some((field) => field.isMoney),
      requestMoney:
        createFields.some((field) => field.isMoney) || updateFields.some((field) => field.isMoney),
      optionalUpdate: updateFields.some((field) => field.isOptional),
    },
  };
}

export type EntityModel = ReturnType<typeof buildEntityModel>;

function transportValues(field: FieldModel): { createValue: string; changeValue: string } {
  const source = `request.${field.name}`;
  const converts = field.requestToDomain !== source;
  if (!field.isOptional) {
    return { createValue: field.requestToDomain, changeValue: field.requestToDomain };
  }
  const optionalValue = converts
    ? `${source} === undefined || ${source} === null ? null : ${field.requestToDomain}`
    : `${source} ?? null`;
  return {
    createValue: optionalValue,
    changeValue: converts ? `${source} === null ? null : ${field.requestToDomain}` : source,
  };
}

function dedupe<T extends { name: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    if (seen.has(item.name)) return false;
    seen.add(item.name);
    return true;
  });
}

function dtoApiImports(fields: FieldModel[]): string {
  const imports = new Set<string>();
  for (const field of fields) {
    imports.add(field.isOptional ? 'ApiPropertyOptional' : 'ApiProperty');
  }
  if (imports.size === 0) imports.add('ApiProperty');
  return [...imports].sort().join(', ');
}

interface OrmIndex {
  name: string;
  properties: string;
  unique: boolean;
  where?: string;
}

function ormIndexes(
  table: string,
  uniqueFields: UniqueFieldModel[],
  publicId: boolean,
  softDelete: boolean,
  tenant: boolean,
): OrmIndex[] {
  const live = softDelete ? '"deleted_at" IS NULL' : undefined;
  const indexes: OrmIndex[] = [];
  if (publicId) {
    indexes.push({ name: `uq_${table}_public_id`, properties: '"publicId"', unique: true });
  }
  for (const field of uniqueFields) {
    const properties =
      tenant && !field.isTenant ? `"tenantId", "${field.name}"` : `"${field.name}"`;
    indexes.push({ name: `uq_${table}_${field.snake}`, properties, unique: true, where: live });
  }
  indexes.push({
    name: `ix_${table}_list`,
    properties: tenant ? '"tenantId", "createdAt"' : '"createdAt"',
    unique: false,
    where: live,
  });
  return indexes;
}

interface EnumCheck {
  name: string;
  expression: string;
}

/**
 * One CHECK per enum column. The migration creates them and the ORM entity
 * declares them by the same name, so a later migration:generate keeps them.
 */
function enumChecks(table: string, fields: FieldModel[]): EnumCheck[] {
  return fields.flatMap((field) => {
    if (field.kind !== 'enum' || !field.vocabulary) return [];
    const values = field.vocabulary.members.map((member) => `'${member.value}'`).join(', ');
    const expression = field.isArray
      ? `"${field.snake}" <@ ARRAY[${values}]::varchar[]`
      : `"${field.snake}" IN (${values})`;
    return [{ name: `ck_${table}_${field.snake}`, expression }];
  });
}

function tableSql(
  table: string,
  fields: FieldModel[],
  uniqueFields: UniqueFieldModel[],
  publicId: boolean,
  softDelete: boolean,
  tenant: boolean,
): { columns: string[]; indexes: string[] } {
  const columns = ['"id" uuid PRIMARY KEY', ...fields.flatMap((field) => field.sqlColumns)];
  if (publicId) columns.push('"public_id" uuid NOT NULL');
  columns.push('"created_at" timestamptz NOT NULL', '"updated_at" timestamptz NOT NULL');
  if (softDelete) columns.push('"deleted_at" timestamptz');
  for (const check of enumChecks(table, fields)) {
    columns.push(`CONSTRAINT "${check.name}" CHECK (${check.expression})`);
  }

  const live = softDelete ? ' WHERE "deleted_at" IS NULL' : '';
  const indexes: string[] = [];
  if (publicId) {
    indexes.push(`CREATE UNIQUE INDEX "uq_${table}_public_id" ON "${table}" ("public_id")`);
  }
  for (const field of uniqueFields) {
    const columnsOf =
      tenant && !field.isTenant ? `"tenant_id", "${field.snake}"` : `"${field.snake}"`;
    indexes.push(
      `CREATE UNIQUE INDEX "uq_${table}_${field.snake}" ON "${table}" (${columnsOf})${live}`,
    );
  }
  const listColumns = tenant ? '"tenant_id", "created_at"' : '"created_at"';
  indexes.push(`CREATE INDEX "ix_${table}_list" ON "${table}" (${listColumns})${live}`);
  return { columns, indexes };
}
