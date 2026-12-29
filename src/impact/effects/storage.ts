import ts from 'typescript';
import { decorators, identifier, symbolAt, unwrap } from '../reader/source';
import { readSql, tableName } from './sql';
import {
  field,
  receiverName,
  resolve,
  text,
  typeOf,
  unknown,
  type Effect,
  type Effects,
  type Invocation,
} from './values';

const reads = new Set([
  'find',
  'findBy',
  'findOne',
  'findOneBy',
  'findOneById',
  'findOneOrFail',
  'findOneByOrFail',
  'findAndCount',
  'findAndCountBy',
  'findByIds',
  'count',
  'countBy',
  'exists',
  'existsBy',
  'exist',
  'sum',
  'average',
  'minimum',
  'maximum',
  'preload',
]);
const writes = new Set([
  'save',
  'insert',
  'update',
  'upsert',
  'delete',
  'remove',
  'softDelete',
  'softRemove',
  'restore',
  'recover',
  'increment',
  'decrement',
  'clear',
  'deleteAll',
  'updateAll',
]);
const selections = new Set([
  'getOne',
  'getOneOrFail',
  'getMany',
  'getManyAndCount',
  'getRawOne',
  'getRawMany',
  'getRawAndEntities',
  'getCount',
  'getExists',
  'stream',
]);
const builders = new Set([
  'createQueryBuilder',
  'from',
  'into',
  'select',
  'addSelect',
  'where',
  'andWhere',
  'orWhere',
  'set',
  'values',
  'setParameter',
  'setParameters',
  'leftJoin',
  'rightJoin',
  'innerJoin',
  'leftJoinAndSelect',
  'innerJoinAndSelect',
  'groupBy',
  'addGroupBy',
  'having',
  'orderBy',
  'addOrderBy',
  'limit',
  'offset',
  'take',
  'skip',
  'returning',
  'orIgnore',
  'orUpdate',
  'setLock',
  'withDeleted',
  'distinct',
  'distinctOn',
  'clone',
  'getSql',
  'getQuery',
]);

type Table = Pick<Effect, 'name' | 'evidence'>;
function table(name?: string): Table | undefined {
  if (name && name.length <= 180 && tableName.test(name)) return { name, evidence: 'direct' };
  return;
}

function entity(checker: ts.TypeChecker, node?: ts.Node): Table | undefined {
  if (!node) return;
  if (ts.isTypeReferenceNode(node)) node = node.typeName;
  if (ts.isExpression(node)) {
    node = resolve(checker, node) ?? node;
    if (ts.isStringLiteralLike(node)) return table(node.text);
    if (ts.isNewExpression(node)) node = node.expression;
  }
  const cls =
    symbolAt(checker, node)?.declarations?.find(ts.isClassDeclaration) ??
    checker.getTypeAtLocation(node).getSymbol()?.declarations?.find(ts.isClassDeclaration);
  if (!cls?.name) return;
  const mapping = decorators(cls, checker).find(
    (d) => d.name === 'Entity' || d.name === 'ViewEntity',
  );
  if (!mapping) return;
  const [first, second] = mapping.args;
  const options = second ?? first;
  const name = text(checker, first) ?? text(checker, field(checker, options, 'name'));
  const schemaNode = field(checker, options, 'schema');
  const schema = text(checker, schemaNode);
  if (schemaNode && schema === undefined) return;
  if (name) return table(schema ? schema + '.' + name : name);
  if (first && (!ts.isObjectLiteralExpression(unwrap(first)) || field(checker, options, 'name')))
    return;
  // A custom naming strategy can override TypeORM's default.
  const defaultName = cls.name.text
    .replace(/([A-Z])([A-Z][a-z])/g, '$1_$2')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase();
  const fallback = schema ? schema + '.' + defaultName : defaultName;
  return table(fallback) ? { name: fallback, evidence: 'inferred' } : undefined;
}

interface Source {
  table?: Table;
  manager?: boolean;
  builder?: boolean;
  write?: boolean;
  joins?: (Table | undefined)[];
}

function repository(
  checker: ts.TypeChecker,
  receiver: ts.Expression,
  depth = 0,
): Source | undefined {
  if (depth > 32) return;
  const expr = resolve(checker, receiver) ?? receiver;
  if (
    ts.isCallExpression(expr) &&
    ts.isIdentifier(expr.expression) &&
    expr.expression.text === 'getRepository'
  )
    return { table: entity(checker, expr.arguments[0]) };
  if (ts.isCallExpression(expr) && ts.isPropertyAccessExpression(expr.expression)) {
    const method = expr.expression.name.text;
    const target = expr.expression.expression;
    const first = expr.arguments[0];
    if (method === 'getRepository' || method === 'getTreeRepository') {
      return { table: entity(checker, first) };
    }
    if (method === 'createQueryBuilder') {
      const base = repository(checker, target, depth + 1);
      // On a repository the first string is the alias, never a table.
      const targetTable =
        expr.arguments.length > 1 || !text(checker, first) ? entity(checker, first) : undefined;
      return { builder: true, table: base?.table ?? targetTable };
    }
    if (builders.has(method) || writes.has(method)) {
      const base = repository(checker, target, depth + 1);
      if (!base?.builder) return;
      if (method === 'from' || method === 'into') base.table = entity(checker, first);
      if (method.includes('Join')) {
        // A relation path such as "order.items" is not a physical table.
        const joined = text(checker, first)?.includes('.') ? undefined : entity(checker, first);
        (base.joins ??= []).push(joined);
      }
      if (writes.has(method)) {
        base.write = true;
        if (method === 'update') base.table = entity(checker, first) ?? base.table;
      }
      return base;
    }
    if (method === 'manager') return { manager: true };
  }
  const declaration = symbolAt(checker, receiver)?.valueDeclaration;
  const metadata = declaration ? decorators(declaration, checker) : [];
  const injected = metadata.find((d) => d.name === 'InjectRepository');
  if (injected) return { table: entity(checker, injected.args[0]) };
  // A domain port can also be called Repository. Follow its provider binding instead.
  const token = metadata.find((d) => d.name === 'Inject')?.args[0];
  if (token) {
    if (ts.isCallExpression(token) && identifier(token.expression) === 'getRepositoryToken') {
      return { table: entity(checker, token.arguments[0]) };
    }
    return;
  }
  const type = typeOf(checker, receiver);
  if (type && ts.isTypeReferenceNode(type)) {
    const reference = checker.getSymbolAtLocation(type.typeName)?.declarations?.[0];
    const name = identifier(
      reference && ts.isImportSpecifier(reference) && reference.propertyName
        ? reference.propertyName
        : type.typeName,
    );
    if (name === 'Repository' || name === 'TreeRepository' || name === 'MongoRepository') {
      if (!type.typeArguments?.length && reference && !ts.isImportSpecifier(reference)) return;
      return { table: entity(checker, type.typeArguments?.[0]) };
    }
    if (name === 'EntityManager' || name === 'DataSource') return { manager: true };
    if (name?.endsWith('QueryBuilder')) {
      return {
        builder: true,
        table: entity(checker, type.typeArguments?.[0]),
        write: /^(Insert|Delete|Update|SoftDelete)/.test(name),
      };
    }
  }
  if (expr !== receiver) return repository(checker, expr, depth + 1);
  if (ts.isCallExpression(expr)) {
    // A small repository accessor often has an inferred return type, while
    // third-party declarations are deliberately absent from the source index.
    const accessor = symbolAt(checker, expr.expression)?.valueDeclaration;
    if (accessor && (ts.isMethodDeclaration(accessor) || ts.isFunctionDeclaration(accessor))) {
      const statements = accessor.body?.statements;
      const only = statements?.length === 1 && statements[0];
      if (only && ts.isReturnStatement(only) && only.expression) {
        return repository(checker, only.expression, depth + 1);
      }
    }
  }
  if (identifier(receiver) === 'manager' || identifier(receiver) === 'entityManager')
    return { manager: true };
  return;
}

/** Members of pg, slonik and pg-promise that also run a text. */
const runsText = new Set([
  'raw',
  'unsafe',
  'one',
  'maybeOne',
  'many',
  'any',
  'manyFirst',
  'oneFirst',
  'none',
  'manyOrNone',
  'oneOrNone',
  '$queryRawUnsafe',
  '$executeRawUnsafe',
]);

/** The text of sql`...`, with the names that sql.table('x') and the like fill in. */
function template(checker: ts.TypeChecker, node?: ts.Expression): string | undefined {
  const value = resolve(checker, node);
  if (!value || !ts.isTaggedTemplateExpression(value)) return;
  if (ts.isNoSubstitutionTemplateLiteral(value.template)) return value.template.text;
  return (
    value.template.head.text +
    value.template.templateSpans
      .map(
        (span) =>
          (filledIn(checker, span.expression) ?? placeholder(checker, span.expression)) +
          span.literal.text,
      )
      .join('')
  );
}
/** A tag binds a plain value as a parameter. Anything else may be a piece of SQL. */
function placeholder(checker: ts.TypeChecker, node: ts.Expression): string {
  const plain =
    ts.TypeFlags.StringLike |
    ts.TypeFlags.NumberLike |
    ts.TypeFlags.BooleanLike |
    ts.TypeFlags.Null;
  const type = checker.getTypeAtLocation(node);
  const parts = type.isUnion() ? type.types : [type];
  return parts.every((part) => part.flags & plain) ? '?' : '\0';
}
function filledIn(checker: ts.TypeChecker, node: ts.Expression): string | undefined {
  const value = unwrap(node);
  if (!ts.isCallExpression(value)) return;
  if (!/^(?:table|ref|id|identifier|into)$/.test(identifier(value.expression) ?? '')) return;
  const first = resolve(checker, value.arguments[0]);
  const names = first && ts.isArrayLiteralExpression(first) ? [...first.elements] : [first];
  const parts = names.map((name) => name && text(checker, name));
  return parts.every((part) => part && tableName.test(part)) ? parts.join('.') : undefined;
}
/** Settings, locks and transactions touch no table's rows. */
const withoutRows = (sql: string): boolean =>
  /^\s*(?:set|show|begin|start\s+transaction|commit|end|rollback|savepoint|release|vacuum|analyze|reindex|notify|listen|unlisten|(?:create|drop|alter)\s+(?!table\b)|select\s+(?!.*\bfrom\b))/is.test(
    sql,
  );

export function storage(input: Invocation): Effects | undefined {
  const { checker, call, method, receiver } = input;
  const first = call.arguments[0];
  // Kysely and Drizzle write sql`...`.execute(db): the text stands before the call.
  if (method === 'execute' && receiver) {
    const tagged = template(checker, receiver);
    if (tagged !== undefined) return withoutRows(tagged) ? { effects: [] } : readSql(tagged);
  }
  if (method === 'query' || method === 'execute' || runsText.has(method)) {
    const source = field(checker, first, 'text') ?? first;
    const sql = template(checker, source) ?? text(checker, source);
    if (sql !== undefined && receiver && withoutRows(sql)) return { effects: [] };
    if (runsText.has(method) && !(sql && /^\s*(?:select|with|delete|update|insert)\b/i.test(sql)))
      return;
    if (
      (sql &&
        /^\s*(?:select|with|delete|update|insert|truncate|create|drop|alter|merge|replace|--|\/\*)\b/i.test(
          sql,
        )) ||
      (/\b(?:db|sql|pg|pool|manager|queryRunner|dataSource|database|entityManager|connection)\b/i.test(
        receiverName(input),
      ) &&
        method === 'query')
    ) {
      return readSql(sql);
    }
  }
  if (!receiver) return;
  if (
    method === 'getRepository' ||
    method === 'getTreeRepository' ||
    method === 'createQueryBuilder'
  )
    return { effects: [] };
  if (
    !reads.has(method) &&
    !writes.has(method) &&
    !builders.has(method) &&
    !selections.has(method) &&
    method !== 'create' &&
    method !== 'execute' &&
    method !== 'query'
  )
    return;
  const source = repository(checker, receiver);
  if (!source) return;
  if (method === 'create') return { effects: [] };
  if (method === 'query') return readSql(text(checker, first));
  if (source.builder) {
    if (!selections.has(method) && method !== 'execute') return { effects: [] };
  } else if (!reads.has(method) && !writes.has(method)) return;
  const primary = source.manager ? entity(checker, first) : source.table;
  const writing = source.write || writes.has(method);
  if (!primary) return unknown('TypeORM table could not be resolved', writing ? 'writes' : 'reads');
  const effects: Effect[] = [
    {
      kind: 'table',
      ...primary,
      relation: writing ? 'writes' : 'reads',
    },
  ];
  for (const join of source.joins ?? []) {
    if (join) effects.push({ kind: 'table', ...join, relation: 'reads' });
  }
  return source.joins?.includes(undefined)
    ? { effects, unresolved: 'Query builder join target is unresolved' }
    : { effects };
}
