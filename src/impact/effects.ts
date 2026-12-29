import ts from 'typescript';
import { identifier, unwrap } from './reader/source';
import { http } from './effects/http';
import { messages } from './effects/messages';
import { outboxTopics, queryBuilders } from './effects/query-builders';
import { storage } from './effects/storage';
import { receiverName, text, unknown, type Effects } from './effects/values';

const random = new Set([
  'randomUUID',
  'randomBytes',
  'randomInt',
  'randomFill',
  'randomFillSync',
  'getRandomValues',
  'randomUUIDv7',
  'uuidv4',
  'uuidv7',
  'nanoid',
  'ulid',
]);

/** Structural effects only. Unrecognized calls are left to the project call and binding reader. */
export function readEffects(
  call: ts.CallExpression | ts.NewExpression,
  checker: ts.TypeChecker,
  models: ReadonlyMap<string, string> = new Map(),
): Effects | undefined {
  const target = unwrap(call.expression);
  const receiver =
    ts.isPropertyAccessExpression(target) || ts.isElementAccessExpression(target)
      ? unwrap(target.expression)
      : undefined;
  const member = identifier(target);
  if (!member) return;
  const owner = identifier(receiver);
  if (member === 'Date' && (!ts.isNewExpression(call) || !call.arguments?.length)) {
    return { effects: [{ kind: 'clock', name: 'Date', relation: 'reads', evidence: 'direct' }] };
  }
  if (ts.isNewExpression(call)) {
    if (!receiver && (member === 'URL' || member === 'Request' || member === 'Date'))
      return { effects: [] };
    return;
  }
  const imported =
    ts.isIdentifier(target) && checker.getSymbolAtLocation(target)?.declarations?.[0];
  const method =
    imported && ts.isImportSpecifier(imported) ? (imported.propertyName?.text ?? member) : member;
  const input = { call, checker, receiver, method };
  if (method === 'create' && owner === 'axios') return { effects: [] };
  if (method === 'createProducer' && receiver) return { effects: [] };
  if (
    (method === 'now' && (owner === 'Date' || owner === 'performance')) ||
    (method === 'hrtime' && owner === 'process')
  ) {
    return {
      effects: [
        { kind: 'clock', name: owner + '.' + method, relation: 'reads', evidence: 'direct' },
      ],
    };
  }
  const uuidImport = imported && ts.isImportSpecifier(imported) && imported.parent.parent.parent;
  const uuid =
    (method === 'v4' || method === 'v7') &&
    (owner === 'uuid' ||
      (uuidImport &&
        ts.isImportDeclaration(uuidImport) &&
        ts.isStringLiteral(uuidImport.moduleSpecifier) &&
        uuidImport.moduleSpecifier.text === 'uuid'));
  const source = !receiver
    ? !imported || ts.isImportSpecifier(imported) || imported.getSourceFile().isDeclarationFile
    : owner === 'crypto' || owner === 'webcrypto' || owner === 'Bun';
  if ((random.has(method) && source) || uuid || (method === 'random' && owner === 'Math')) {
    return {
      effects: [
        {
          kind: 'random',
          name: method === 'random' ? 'Math.random' : uuid ? 'uuid' + method : method,
          relation: 'reads',
          evidence: 'direct',
        },
      ],
    };
  }
  if (
    ((method === 'get' || method === 'getOrThrow') &&
      /\b(?:config|configService|env|environment)\b/i.test(receiverName(input))) ||
    method === 'getenv'
  ) {
    const name = text(checker, call.arguments[0]);
    return name && /^[\w.-]{1,160}$/.test(name)
      ? { effects: [{ kind: 'env', name, relation: 'reads', evidence: 'direct' }] }
      : unknown('Configuration key is dynamic');
  }
  return (
    queryBuilders(input, models) ??
    storage(input) ??
    http(input) ??
    outboxTopics(input) ??
    messages(input)
  );
}
