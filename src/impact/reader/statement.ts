import ts from 'typescript';
import type { Library } from './library';
import { symbolAt } from './source';

const OPENS = /^(?:transaction|\$transaction|transactional|withTransaction|runInTransaction)$/i;
/** Query-builder members that take a function and make its result part of the same statement. */
const BUILDS_ON =
  /^(?:with|withRecursive|\$if|\$call|expression|onConflict|using|where|set|values|select|from)$/;
const BUILDS =
  /\.(?:with|insertInto|updateTable|deleteFrom|selectFrom|insert|update|delete|createQueryBuilder)\(/;
const RUNS = /\.(?:execute\w*|getMany|getOne|getRawMany|getRawOne)\(\s*\)$/;

const isWrapper = (
  node: ts.Node,
): node is ts.ParenthesizedExpression | ts.AsExpression | ts.NonNullExpression =>
  ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node);

const isBuilding = (expr: ts.Expression | undefined): boolean =>
  expr !== undefined &&
  !ts.isAwaitExpression(expr) &&
  BUILDS.test(expr.getText()) &&
  !RUNS.test(expr.getText());

/**
 * The database statement a call helps to build, as the position it starts at. A query builder
 * writes one statement over many calls, `db.with('a', (q) => q.insertInto(...)).updateTable(...)`,
 * and may keep it in a variable while it grows. One statement is all or nothing by itself.
 */
export function statementOf(
  checker: ts.TypeChecker,
  library: Library,
  node: ts.CallExpression,
): number {
  let top: ts.Node = node;
  for (;;) {
    const up: ts.Node = top.parent;
    const chained =
      ((ts.isPropertyAccessExpression(up) || ts.isCallExpression(up)) && up.expression === top) ||
      isWrapper(up);
    const part =
      ts.isCallExpression(up) &&
      (ts.isArrowFunction(top) || ts.isFunctionExpression(top)) &&
      ts.isPropertyAccessExpression(up.expression) &&
      !OPENS.test(up.expression.name.text) &&
      !/^(?:execute|then|run)$/.test(up.expression.name.text) &&
      (BUILDS_ON.test(up.expression.name.text) || library.isLibrary(up.expression));
    const body = ts.isArrowFunction(up) && up.body === top;
    if (!chained && !part && !body) break;
    top = up;
  }
  return (growingIn(checker, top.parent) ?? grownFrom(checker, top) ?? top).getStart();
}

/** `query = db.with(...)`: the variable that holds the statement. */
function growingIn(checker: ts.TypeChecker, up: ts.Node): ts.Node | undefined {
  if (ts.isVariableDeclaration(up)) return isBuilding(up.initializer) ? up : undefined;
  if (!ts.isBinaryExpression(up) || up.operatorToken.kind !== ts.SyntaxKind.EqualsToken) return;
  let left: ts.Expression = up.left;
  while (isWrapper(left)) left = left.expression;
  return isBuilding(up.right) ? symbolAt(checker, left)?.valueDeclaration : undefined;
}

/** `query.updateTable(...)`, where `query` holds a statement that was begun before. */
function grownFrom(checker: ts.TypeChecker, top: ts.Node): ts.Node | undefined {
  let root = top;
  while (ts.isCallExpression(root) || ts.isPropertyAccessExpression(root) || isWrapper(root))
    root = root.expression;
  const held = ts.isIdentifier(root) ? symbolAt(checker, root)?.valueDeclaration : undefined;
  if (!held || !ts.isVariableDeclaration(held)) return;
  if (isBuilding(held.initializer)) return held;
  let grows = false;
  const visit = (node: ts.Node): void => {
    if (grows) return;
    if (ts.isBinaryExpression(node) && growingIn(checker, node) === held) grows = true;
    ts.forEachChild(node, visit);
  };
  visit(held.parent.parent.parent);
  return grows ? held : undefined;
}
