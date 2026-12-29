import ts from 'typescript';
import { identifier, symbolAt } from '../reader/source';
import { tableName } from './sql';
import { resolve, text, unknown, type Effect, type Effects, type Invocation } from './values';

const table = (name: string, relation: 'reads' | 'writes'): Effects => ({
  effects: tableName.test(name) ? [{ kind: 'table', name, relation, evidence: 'direct' }] : [],
});

const KYSELY_WRITES = /^(?:insertInto|updateTable|deleteFrom|replaceInto|mergeInto)$/;
const KYSELY_READS =
  /^(?:selectFrom|innerJoin|leftJoin|rightJoin|fullJoin|innerJoinLateral|leftJoinLateral)$/;

/** `.with('recent', ...)` names a step of the same query: reading `recent` reads no table. */
function namedHere(node: ts.Node, name: string): boolean {
  const body = ts.findAncestor(
    node,
    (up) => ts.isMethodDeclaration(up) || ts.isFunctionDeclaration(up) || ts.isSourceFile(up),
  );
  let found = false;
  const visit = (at: ts.Node): void => {
    if (found) return;
    if (ts.isCallExpression(at) && /^with(?:Recursive)?$/.test(identifier(at.expression) ?? '')) {
      const first = at.arguments[0];
      if (first && ts.isStringLiteralLike(first) && first.text.split('(')[0] === name) found = true;
    }
    ts.forEachChild(at, visit);
  };
  if (body) visit(body);
  return found;
}

function kysely({ checker, call, method }: Invocation): Effects | undefined {
  const relation = KYSELY_WRITES.test(method)
    ? 'writes'
    : KYSELY_READS.test(method)
      ? 'reads'
      : undefined;
  if (!relation) return;
  const written = text(checker, call.arguments[0]);
  if (written === undefined) {
    if (/Join/.test(method)) return;
    // `selectFrom((q) => ...)` reads what the query inside it names.
    const value = resolve(checker, call.arguments[0]);
    return relation === 'reads' &&
      value &&
      !ts.isIdentifier(value) &&
      !ts.isTemplateExpression(value)
      ? { effects: [] }
      : unknown('Query table is dynamic', relation);
  }
  // `users as u`: TypeORM's joins name an entity or a relation path, never this.
  const name = written.replace(/\s+as\s+.*$/i, '');
  if (/Join$/.test(method) && !startsLikeKysely(call)) return;
  return relation === 'reads' && namedHere(call, name) ? { effects: [] } : table(name, relation);
}
function startsLikeKysely(call: ts.CallExpression): boolean {
  let at: ts.Expression = call.expression;
  while (ts.isPropertyAccessExpression(at) || ts.isCallExpression(at)) {
    if (
      ts.isPropertyAccessExpression(at) &&
      /^(?:selectFrom|updateTable|deleteFrom)$/.test(at.name.text)
    )
      return true;
    at = at.expression;
  }
  return false;
}

function drizzle({ checker, call, method }: Invocation): Effects | undefined {
  const relation = /^(?:insert|update|delete)$/.test(method)
    ? 'writes'
    : /^(?:from|innerJoin|leftJoin|rightJoin|fullJoin)$/.test(method)
      ? 'reads'
      : undefined;
  const first = call.arguments[0];
  if (!relation || !first) return;
  const made = symbolAt(checker, first)?.valueDeclaration;
  if (!made || !ts.isVariableDeclaration(made) || !made.initializer) return;
  if (!ts.isCallExpression(made.initializer)) return;
  const maker = identifier(made.initializer.expression);
  if (!/^(?:pgTable|mysqlTable|sqliteTable|table)$/.test(maker ?? '')) return;
  const name = text(checker, made.initializer.arguments[0]);
  return name ? table(name, relation) : undefined;
}

const PRISMA_READS =
  /^(?:findUnique|findUniqueOrThrow|findFirst|findFirstOrThrow|findMany|count|aggregate|groupBy)$/;
const PRISMA_WRITES =
  /^(?:create|createMany|createManyAndReturn|update|updateMany|updateManyAndReturn|upsert|delete|deleteMany)$/;

function prisma(
  { receiver, method }: Invocation,
  models: ReadonlyMap<string, string>,
): Effects | undefined {
  if (!models.size || !receiver || !ts.isPropertyAccessExpression(receiver)) return;
  const name = models.get(receiver.name.text.toLowerCase());
  if (!name) return;
  if (PRISMA_READS.test(method)) return table(name, 'reads');
  return PRISMA_WRITES.test(method) ? table(name, 'writes') : undefined;
}

/** Drizzle, Prisma and Kysely name their tables in the call itself. */
export function queryBuilders(
  input: Invocation,
  models: ReadonlyMap<string, string>,
): Effects | undefined {
  return drizzle(input) ?? prisma(input, models) ?? kysely(input);
}

/** Model names of a Prisma schema with their tables: `model Payment { @@map("payments") }`. */
export function prismaModels(schema: string): Map<string, string> {
  const models = new Map<string, string>();
  for (const [, name = '', body = ''] of schema.matchAll(/^model\s+(\w+)\s*\{([\s\S]*?)^\}/gm))
    models.set(name.toLowerCase(), /@@map\(\s*(?:name:\s*)?"([^"]+)"/.exec(body)?.[1] ?? name);
  return models;
}

const SENT = /^(?:add|publish|append|enqueue|enqueueHandoff)$/;
/** Messages written to an outbox: the `name` or `topic` next to a `payload` in the call. */
export function outboxTopics({ checker, call, method, receiver }: Invocation): Effects | undefined {
  if (!receiver || !SENT.test(method) || !/outbox/i.test(identifier(receiver) ?? '')) return;
  const effects: Effect[] = [];
  let dynamic = false;
  const visit = (node: ts.Node): void => {
    if (ts.isObjectLiteralExpression(node)) {
      const at = (key: string) => node.properties.find((entry) => identifier(entry.name) === key);
      const name = at('name') ?? at('topic');
      if (name && at('payload')) {
        const value = ts.isPropertyAssignment(name)
          ? text(checker, name.initializer)
          : ts.isShorthandPropertyAssignment(name)
            ? text(checker, name.name)
            : undefined;
        if (value && /^[\w][\w./:-]{0,199}$/.test(value))
          effects.push({
            kind: 'topic',
            name: value,
            relation: 'publishes',
            evidence: 'inferred',
            async: true,
          });
        else dynamic = true;
        return;
      }
    }
    ts.forEachChild(node, visit);
  };
  call.arguments.forEach(visit);
  if (!effects.length)
    return dynamic ? { ...unknown('Messaging topic is dynamic'), touch: 'publishes' } : undefined;
  return dynamic
    ? { effects, unresolved: 'Messaging topic is dynamic', touch: 'publishes' }
    : { effects };
}
