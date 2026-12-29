import ts from 'typescript';
import type { Evidence, NodeKind, Relation } from '../model';
import { identifier, symbolAt, unwrap } from '../reader/source';

export interface Effect {
  kind: NodeKind;
  name: string;
  relation: Relation;
  evidence: Evidence;
  async?: boolean;
  /** Changes the shape of a table, and no rows. */
  structure?: true;
}

export interface Effects {
  effects: Effect[];
  unresolved?: string;
  /** What the unresolved part does, where that much is known. */
  touch?: 'reads' | 'writes' | 'requests' | 'publishes';
  /** The HTTP method of an unresolved request. */
  verb?: string;
}

export interface Invocation {
  checker: ts.TypeChecker;
  call: ts.CallExpression;
  method: string;
  receiver?: ts.Expression;
}

export const unknown = (unresolved: string, touch?: Effects['touch'], verb?: string): Effects => ({
  effects: [],
  unresolved,
  ...(touch && { touch }),
  ...(verb && { verb }),
});

/** Follow static bindings only. Never evaluate a getter, function or application module. */
export function resolve(checker: ts.TypeChecker, node?: ts.Expression): ts.Expression | undefined {
  if (!node) return;
  let expr = unwrap(node);
  for (let depth = 0; depth < 20; depth++) {
    if (ts.isAwaitExpression(expr)) {
      expr = unwrap(expr.expression);
      continue;
    }
    if (!ts.isIdentifier(expr) && !ts.isPropertyAccessExpression(expr)) break;
    const symbol = ts.isShorthandPropertyAssignment(expr.parent)
      ? checker.getShorthandAssignmentValueSymbol(expr.parent)
      : symbolAt(checker, expr);
    const decl = symbol?.valueDeclaration;
    if (
      !decl ||
      !(
        ts.isPropertyAssignment(decl) ||
        ts.isEnumMember(decl) ||
        (ts.isVariableDeclaration(decl) && decl.parent.flags & ts.NodeFlags.Const) ||
        (ts.isPropertyDeclaration(decl) &&
          ts.getCombinedModifierFlags(decl) & ts.ModifierFlags.Readonly)
      ) ||
      !decl.initializer
    )
      break;
    expr = unwrap(decl.initializer);
  }
  return expr;
}

export function field(checker: ts.TypeChecker, object: ts.Expression | undefined, key: string) {
  const value = resolve(checker, object);
  if (!value || !ts.isObjectLiteralExpression(value)) return;
  // An unknown spread or computed key after a field can replace that field.
  for (let i = value.properties.length - 1; i >= 0; i--) {
    const entry = value.properties[i]!;
    if (ts.isSpreadAssignment(entry) || (entry.name && ts.isComputedPropertyName(entry.name)))
      return;
    if (identifier(entry.name) !== key) continue;
    if (ts.isPropertyAssignment(entry)) return entry.initializer;
    if (ts.isShorthandPropertyAssignment(entry)) return entry.name;
    return;
  }
  return;
}

/** Interpolated expressions remain placeholders, including literal token values. */
export function text(checker: ts.TypeChecker, node?: ts.Expression, depth = 0): string | undefined {
  if (!node || depth > 12) return;
  const expr = resolve(checker, node);
  if (!expr) return;
  if (ts.isStringLiteralLike(expr)) return expr.text;
  if (ts.isTemplateExpression(expr)) {
    return expr.head.text + expr.templateSpans.map((span) => '\0' + span.literal.text).join('');
  }
  if (ts.isBinaryExpression(expr) && expr.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = text(checker, expr.left, depth + 1);
    const right = text(checker, expr.right, depth + 1);
    if (left !== undefined || right !== undefined) {
      const value = (left ?? '\0') + (right ?? '\0');
      return value.length <= 65536 ? value : undefined;
    }
  }
  return;
}

export function typeOf(checker: ts.TypeChecker, node: ts.Expression) {
  const decl = symbolAt(
    checker,
    ts.isCallExpression(node) ? node.expression : node,
  )?.valueDeclaration;
  return decl &&
    (ts.isVariableDeclaration(decl) ||
      ts.isParameter(decl) ||
      ts.isPropertyDeclaration(decl) ||
      ts.isMethodDeclaration(decl) ||
      ts.isFunctionDeclaration(decl) ||
      ts.isPropertySignature(decl) ||
      ts.isMethodSignature(decl))
    ? decl.type
    : undefined;
}

export function receiverName({ checker, receiver }: Invocation): string {
  if (!receiver) return '';
  const type = typeOf(checker, receiver);
  const name = type && ts.isTypeReferenceNode(type) ? identifier(type.typeName) : undefined;
  return [identifier(receiver), name].filter(Boolean).join(' ');
}
