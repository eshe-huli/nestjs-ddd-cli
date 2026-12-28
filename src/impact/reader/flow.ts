import ts from 'typescript';
import { ImpactNode } from '../model';
import { Graph, Frames, isCallable } from './graph';
import { identifier, unwrap } from './source';

type Invocation = ts.CallExpression | ts.NewExpression;
type Walk = (at: ts.Node, from: ImpactNode, frames: Frames) => void;

function operation(expr: ts.Expression) {
  const receiver = ts.isPropertyAccessExpression(expr) ? identifier(expr.expression) : undefined;
  const key = identifier(expr);
  const transaction =
    /^(transaction|withTransaction|runInTransaction|transactional|\$transaction)$/i.test(
      key ?? '',
    ) ||
    (key === 'run' && /^(unitOfWork|uow)$/i.test(receiver ?? ''));
  return { key, transaction, receiver };
}

function callback(call: Invocation, frames: Frames, marker: string): Frames {
  const { key, transaction } = operation(call.expression);
  if (transaction) return [...frames, { kind: 'transaction', label: 'transaction' + marker }];
  if (/^(afterCommit|onCommit|runOnTransactionCommit)$/i.test(key ?? '')) {
    return [...frames, { kind: 'afterCommit', label: 'onCommit' + marker }];
  }
  if (
    key &&
    /^(map|flatMap|filter|reduce|forEach|every|some|find|findIndex|forEachAsync)$/.test(key)
  ) {
    return [...frames, { kind: 'loop', label: key + marker }];
  }
  if (key === 'catch' || key === 'then') return [...frames, { kind: 'opt', label: key + marker }];
  return frames;
}

function commit(statement: ts.Statement): boolean {
  const expr = ts.isExpressionStatement(statement)
    ? statement.expression
    : ts.isVariableStatement(statement)
      ? statement.declarationList.declarations[0]?.initializer
      : undefined;
  if (!expr || !ts.isAwaitExpression(expr)) return false;
  const target = unwrap(expr.expression);
  return ts.isCallExpression(target) && operation(target.expression).transaction;
}

/** Traverse in expression evaluation order. A frame is a source constraint,
 * never a claim about whether a branch was taken or a transaction committed. */
export function walkFlow(
  graph: Graph,
  call: (at: Invocation, from: ImpactNode, frames: Frames) => void,
  property: Walk,
): Walk {
  const visit: Walk = (node, from, frames) => {
    const marker = () => ' @' + graph.locate(node).line;
    const branch = (body: ts.Node, kind: Frames[number]['kind'], label: string) =>
      visit(body, from, [...frames, { kind, label }]);
    if (
      ts.isTypeNode(node) ||
      ts.isDecorator(node) ||
      ts.isImportDeclaration(node) ||
      ts.isExportDeclaration(node)
    )
      return;
    if (isCallable(node)) {
      const own = graph.functions.get(node);
      const target = own ?? from;
      const current = own ? [] : frames;
      for (const parameter of node.parameters) {
        if (parameter.initializer) {
          visit(parameter.initializer, target, [
            ...current,
            { kind: 'opt', label: 'default argument' + marker() },
          ]);
        }
      }
      visit(node.body, target, current);
      return;
    }
    if (ts.isBlock(node) || ts.isSourceFile(node)) {
      let current = frames;
      for (const statement of node.statements) {
        visit(statement, from, current);
        if (commit(statement))
          current = [
            ...frames,
            { kind: 'afterCommit', label: 'afterCommit @' + graph.locate(statement).line },
          ];
      }
      return;
    }
    if (ts.isIfStatement(node) || ts.isConditionalExpression(node)) {
      const condition = ts.isIfStatement(node) ? node.expression : node.condition;
      const yes = ts.isIfStatement(node) ? node.thenStatement : node.whenTrue;
      const no = ts.isIfStatement(node) ? node.elseStatement : node.whenFalse;
      visit(condition, from, frames);
      const prefix = (ts.isIfStatement(node) ? 'if' : 'conditional') + marker();
      branch(yes, no ? 'alt' : 'opt', prefix + (no ? ': then' : ''));
      if (no) branch(no, 'alt', prefix + ': else');
      return;
    }
    if (ts.isSwitchStatement(node)) {
      visit(node.expression, from, frames);
      node.caseBlock.clauses.forEach((clause, index) =>
        branch(
          clause,
          'alt',
          'switch' +
            marker() +
            (ts.isDefaultClause(clause) ? ': default' : ': case ' + (index + 1)),
        ),
      );
      return;
    }
    if (ts.isForOfStatement(node) || ts.isForInStatement(node) || ts.isForStatement(node)) {
      if (node.initializer) visit(node.initializer, from, frames);
      const label = 'for' + marker();
      if (!ts.isForStatement(node)) visit(node.expression, from, frames);
      else if (node.condition) branch(node.condition, 'loop', label);
      branch(node.statement, 'loop', label);
      if (ts.isForStatement(node) && node.incrementor) branch(node.incrementor, 'loop', label);
      return;
    }
    if (ts.isDoStatement(node) || ts.isWhileStatement(node)) {
      node.forEachChild((child) => branch(child, 'loop', 'while' + marker()));
      return;
    }
    if (ts.isTryStatement(node)) {
      visit(node.tryBlock, from, frames);
      if (node.catchClause) branch(node.catchClause, 'opt', 'catch' + marker());
      if (node.finallyBlock) visit(node.finallyBlock, from, frames);
      return;
    }
    if (ts.isThrowStatement(node)) {
      branch(node.expression, 'break', 'throw' + marker());
      return;
    }
    if (
      ts.isBinaryExpression(node) &&
      [
        ts.SyntaxKind.AmpersandAmpersandToken,
        ts.SyntaxKind.BarBarToken,
        ts.SyntaxKind.QuestionQuestionToken,
      ].includes(node.operatorToken.kind)
    ) {
      visit(node.left, from, frames);
      branch(node.right, 'opt', 'short circuit' + marker());
      return;
    }
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      const { key, receiver } = operation(node.expression);
      const concurrent = receiver === 'Promise' && /^(all|allSettled|race|any)$/.test(key ?? '');
      const active: Frames = ts.isOptionalChain(node)
        ? [...frames, { kind: 'opt', label: 'optional' + marker() }]
        : frames;
      const args: Frames = concurrent
        ? [...active, { kind: 'par', label: 'Promise.' + key + marker() }]
        : active;
      visit(node.expression, from, frames);
      const callbacks: ts.Expression[] = [];
      for (const argument of node.arguments ?? []) {
        const value = unwrap(argument);
        const fn =
          (ts.isIdentifier(value) || ts.isPropertyAccessExpression(value)) && graph.lookup(value);
        if (
          ts.isFunctionExpression(value) ||
          ts.isArrowFunction(value) ||
          (fn && !fn.name.endsWith('.constructor'))
        )
          callbacks.push(value);
        else visit(argument, from, args);
      }
      call(node, from, active);
      for (const value of callbacks) {
        const context = callback(node, args, marker());
        if (ts.isFunctionExpression(value) || ts.isArrowFunction(value))
          visit(value, from, context);
        else {
          const fn = graph.lookup(value);
          if (fn)
            graph.edge(
              from,
              fn,
              from.kind === 'test' ? 'tests' : 'calls',
              'possible',
              value,
              context,
            );
        }
      }
      return;
    }
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node))
      property(node, from, frames);
    node.forEachChild((child) => visit(child, from, frames));
  };
  return visit;
}
