import ts from 'typescript';
import type { FlowStep, Handed, ImpactNode } from '../model';
import { Graph, Frames, isCallable } from './graph';
import { decorators, identifier, symbolAt, unwrap } from './source';

type Invocation = ts.CallExpression | ts.NewExpression;
type Walk = (at: ts.Node, from: ImpactNode, frames: Frames) => FlowStep[];

/** What the readers made of one call. */
export interface Answer {
  /** Tables, topics, requests and the like that the call itself names. */
  effects: FlowStep[];
  /** Links to the project code that answers. */
  target?: number[];
  /** The code that answers is one known function, not a port or a library. */
  direct?: boolean;
  /** What is behind the call runs elsewhere or later. */
  stop?: boolean;
  /** Nobody could say what the call does. */
  lost?: string;
  /** Functions one of which runs, when a constant may hold several. */
  candidates?: (ts.ArrowFunction | ts.FunctionExpression)[];
}

function operation(expr: ts.Expression) {
  const receiver = ts.isPropertyAccessExpression(expr) ? identifier(expr.expression) : undefined;
  const key = identifier(expr);
  // `db.transaction().execute(work)`, as Kysely writes it.
  const chained =
    key === 'execute' &&
    ts.isPropertyAccessExpression(expr) &&
    ts.isCallExpression(expr.expression) &&
    /\.(?:transaction\(\)|setIsolationLevel\([^)]*\))$/.test(expr.expression.getText());
  const transaction =
    chained ||
    /^(transaction|withTransaction|runInTransaction|inTransaction|transactional|\$transaction)$/i.test(
      key ?? '',
    ) ||
    (key === 'run' && /^(unitOfWork|uow)$/i.test(receiver ?? ''));
  return { key, transaction, receiver };
}
const afterwards = /^(afterCommit|onCommit|runOnTransactionCommit)$/i;
const repeats = /^(map|flatMap|filter|reduce|forEach|every|some|find|findIndex|forEachAsync)$/;

function callback(call: Invocation, frames: Frames, marker: string): Frames {
  const { key, transaction } = operation(call.expression);
  if (transaction) return [...frames, { kind: 'transaction', label: 'transaction' + marker }];
  if (afterwards.test(key ?? ''))
    return [...frames, { kind: 'afterCommit', label: 'onCommit' + marker }];
  if (key && repeats.test(key)) return [...frames, { kind: 'loop', label: key + marker }];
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

/** The branch ends the function. */
function leaves(node: ts.Node | undefined): boolean {
  const last = node && ts.isBlock(node) ? node.statements[node.statements.length - 1] : node;
  return last !== undefined && (ts.isReturnStatement(last) || ts.isThrowStatement(last));
}

/** `client.query('BEGIN')` and its end, `runner.startTransaction()` and the like. */
function boundary(call: Invocation): 'begin' | 'end' | undefined {
  const expr = call.expression;
  if (!ts.isPropertyAccessExpression(expr)) return;
  const key = expr.name.text;
  if (/^(?:startTransaction|beginTransaction)$/.test(key)) return 'begin';
  if (/^(?:commitTransaction|rollbackTransaction)$/.test(key)) return 'end';
  const first = call.arguments?.[0];
  if (!/^(?:query|execute|raw|unsafe)$/.test(key) || !first || !ts.isStringLiteralLike(first))
    return;
  if (/^\s*(?:BEGIN|START\s+TRANSACTION)\b/i.test(first.text)) return 'begin';
  return /^\s*(?:COMMIT|END|ROLLBACK(?!\s+(?:\w+\s+)?TO\b))\b/i.test(first.text)
    ? 'end'
    : undefined;
}

/** Traverse in expression evaluation order. A frame is a source constraint,
 * never a claim about whether a branch was taken or a transaction committed.
 * The links and the ordered steps come from this one walk. */
export function walkFlow(
  graph: Graph,
  answer: (at: Invocation, from: ImpactNode, frames: Frames) => Answer,
  property: Walk,
): Walk {
  const lineOf = (node: ts.Node) => graph.locate(node).line;
  const visit: Walk = (node, from, frames) => {
    const line = () => lineOf(node);
    const marker = () => ' @' + line();
    const inside = (body: ts.Node, kind: Frames[number]['kind'], label: string) =>
      visit(body, from, [...frames, { kind, label }]);
    const choice = (
      label: string,
      branches: Extract<FlowStep, { kind: 'choice' }>['branches'],
      caught?: true,
    ): FlowStep[] =>
      branches.some((branch) => branch.steps.length || branch.leaves)
        ? [{ kind: 'choice', line: line(), label, branches, ...(caught && { caught }) }]
        : [];
    if (
      ts.isTypeNode(node) ||
      ts.isDecorator(node) ||
      ts.isImportDeclaration(node) ||
      ts.isExportDeclaration(node)
    )
      return [];
    if (isCallable(node)) {
      const own = graph.functions.get(node);
      const target = own ?? from;
      const current = own ? [] : frames;
      const steps: FlowStep[] = [];
      for (const parameter of node.parameters) {
        if (!parameter.initializer) continue;
        const label = 'default argument' + marker();
        const given = visit(parameter.initializer, target, [...current, { kind: 'opt', label }]);
        steps.push(...choice(label, [{ label, steps: given }]));
      }
      steps.push(...visit(node.body, target, current));
      if (!own) return steps;
      const wrapped = decorators(node, graph.checker).some((decorator) =>
        /^(?:Transactional|Transaction|UseTransaction)$/.test(decorator.name ?? ''),
      );
      graph.flows.set(own.id, wrapped ? [{ kind: 'transaction', line: line(), steps }] : steps);
      // Declaring a function runs nothing.
      return [];
    }
    if (ts.isBlock(node) || ts.isSourceFile(node)) {
      let current = frames;
      const steps: FlowStep[] = [];
      for (const statement of node.statements) {
        steps.push(...visit(statement, from, current));
        if (commit(statement))
          current = [
            ...frames,
            { kind: 'afterCommit', label: 'afterCommit @' + graph.locate(statement).line },
          ];
      }
      return steps;
    }
    if (ts.isIfStatement(node) || ts.isConditionalExpression(node)) {
      const condition = ts.isIfStatement(node) ? node.expression : node.condition;
      const yes = ts.isIfStatement(node) ? node.thenStatement : node.whenTrue;
      const no = ts.isIfStatement(node) ? node.elseStatement : node.whenFalse;
      const before = visit(condition, from, frames);
      const prefix = (ts.isIfStatement(node) ? 'if' : 'conditional') + marker();
      const first = prefix + (no ? ': then' : '');
      const branches = [
        {
          label: first,
          steps: inside(yes, no ? 'alt' : 'opt', first),
          ...(leaves(yes) && { leaves: true as const }),
        },
      ];
      if (no) {
        const label = prefix + ': else';
        branches.push({
          label,
          steps: inside(no, 'alt', label),
          ...(leaves(no) && { leaves: true as const }),
        });
      }
      return [...before, ...choice(prefix, branches)];
    }
    if (ts.isSwitchStatement(node)) {
      const before = visit(node.expression, from, frames);
      const prefix = 'switch' + marker();
      const branches = node.caseBlock.clauses.map((clause, index) => {
        const label = prefix + (ts.isDefaultClause(clause) ? ': default' : ': case ' + (index + 1));
        return { label, steps: inside(clause, 'alt', label) };
      });
      return [...before, ...choice(prefix, branches)];
    }
    const loop = (label: string, steps: FlowStep[]): FlowStep[] =>
      steps.length ? [{ kind: 'loop', line: line(), label, steps }] : [];
    if (ts.isForOfStatement(node) || ts.isForInStatement(node) || ts.isForStatement(node)) {
      const before = node.initializer ? visit(node.initializer, from, frames) : [];
      const label = 'for' + marker();
      const steps: FlowStep[] = [];
      if (!ts.isForStatement(node)) before.push(...visit(node.expression, from, frames));
      else if (node.condition) steps.push(...inside(node.condition, 'loop', label));
      steps.push(...inside(node.statement, 'loop', label));
      if (ts.isForStatement(node) && node.incrementor)
        steps.push(...inside(node.incrementor, 'loop', label));
      return [...before, ...loop(label, steps)];
    }
    if (ts.isDoStatement(node) || ts.isWhileStatement(node)) {
      const label = 'while' + marker();
      const steps: FlowStep[] = [];
      node.forEachChild((child) => {
        steps.push(...inside(child, 'loop', label));
      });
      return loop(label, steps);
    }
    if (ts.isTryStatement(node)) {
      const tried = visit(node.tryBlock, from, frames);
      const prefix = 'try' + marker();
      const label = 'catch' + marker();
      const failed = node.catchClause ? inside(node.catchClause, 'opt', label) : [];
      const last = node.finallyBlock ? visit(node.finallyBlock, from, frames) : [];
      if (!failed.length) return [...tried, ...last];
      const out = leaves(node.catchClause?.block) && { leaves: true as const };
      const branches = [
        { label: prefix, steps: tried },
        { label, steps: failed, ...out },
      ];
      return [...choice(prefix, branches, true), ...last];
    }
    if (ts.isThrowStatement(node)) return inside(node.expression, 'break', 'throw' + marker());
    if (
      ts.isBinaryExpression(node) &&
      [
        ts.SyntaxKind.AmpersandAmpersandToken,
        ts.SyntaxKind.BarBarToken,
        ts.SyntaxKind.QuestionQuestionToken,
      ].includes(node.operatorToken.kind)
    ) {
      const before = visit(node.left, from, frames);
      const label = 'short circuit' + marker();
      return [...before, ...choice(label, [{ label, steps: inside(node.right, 'opt', label) }])];
    }
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) return invoke(node, from, frames);
    const steps =
      ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)
        ? property(node, from, frames)
        : [];
    node.forEachChild((child) => {
      const found = visit(child, from, frames);
      // A function that is only stored or returned doesn't run here.
      if (!isCallable(child)) steps.push(...found);
    });
    return steps;
  };

  /** A parameter that is itself a function: the caller's code runs where it is called. */
  function parameter(node: ts.Expression): { of: string; index: number } | undefined {
    const value = unwrap(node);
    if (!ts.isIdentifier(value)) return;
    const held = symbolAt(graph.checker, value)?.valueDeclaration;
    if (!held || !ts.isParameter(held) || !held.type || !isFunctionType(held.type)) return;
    const owner = graph.functions.get(held.parent);
    return owner && { of: owner.id, index: held.parent.parameters.indexOf(held) };
  }
  function isFunctionType(type: ts.TypeNode): boolean {
    if (ts.isFunctionTypeNode(type)) return true;
    if (ts.isParenthesizedTypeNode(type)) return isFunctionType(type.type);
    if (!ts.isTypeReferenceNode(type)) return false;
    const alias = symbolAt(graph.checker, type.typeName)?.declarations?.[0];
    return Boolean(alias && ts.isTypeAliasDeclaration(alias) && isFunctionType(alias.type));
  }

  function invoke(node: Invocation, from: ImpactNode, frames: Frames): FlowStep[] {
    const line = lineOf(node);
    const marker = ' @' + line;
    const { key, receiver, transaction } = operation(node.expression);
    const concurrent = receiver === 'Promise' && /^(all|allSettled|race|any)$/.test(key ?? '');
    const active: Frames = ts.isOptionalChain(node)
      ? [...frames, { kind: 'opt', label: 'optional' + marker }]
      : frames;
    const args: Frames = concurrent
      ? [...active, { kind: 'par', label: 'Promise.' + key + marker }]
      : active;
    const before = visit(node.expression, from, frames);
    const callbacks: { value: ts.Expression; index: number }[] = [];
    const handed: Handed[] = [];
    (node.arguments ?? []).forEach((argument, index) => {
      const value = unwrap(argument);
      const fn =
        (ts.isIdentifier(value) || ts.isPropertyAccessExpression(value)) && graph.lookup(value);
      handed.push(parameter(value) ?? null);
      if (
        ts.isFunctionExpression(value) ||
        ts.isArrowFunction(value) ||
        (fn && !fn.name.endsWith('.constructor'))
      )
        callbacks.push({ value, index });
      else if (concurrent && index === 0 && ts.isArrayLiteralExpression(value)) {
        const branches = value.elements
          // A function in the list is only a value there.
          .map((element) => ({ steps: isCallable(element) ? [] : visit(element, from, args) }))
          .filter(({ steps }) => steps.length);
        const all = key === 'all' && { all: true as const };
        if (branches.length) before.push({ kind: 'parallel', line, branches, ...all });
      } else before.push(...visit(argument, from, args));
    });
    const given = parameter(node.expression);
    const found: Answer = given ? { effects: [] } : answer(node, from, active);
    for (const { value, index } of callbacks) {
      const context = callback(node, args, marker);
      if (ts.isFunctionExpression(value) || ts.isArrowFunction(value)) {
        handed[index] = { steps: visit(value, from, context) };
        continue;
      }
      const fn = graph.lookup(value);
      if (!fn) continue;
      const kind = from.kind === 'test' ? 'tests' : 'calls';
      const links = graph.linked(from, () =>
        graph.edge(from, fn, kind, 'possible', value, context),
      );
      handed[index] = { steps: [{ kind: 'use', links }] };
    }
    if (given)
      return [
        ...before,
        { kind: 'given', ...given, line, after: graph.last(from), frames: active },
      ];
    const edge = boundary(node);
    if (edge) return [...before, { kind: edge, line }];

    /** A library runs the functions it is handed here. */
    const runs = (): FlowStep[] => {
      const steps = handed.flatMap((item): FlowStep[] => {
        if (!item) return [];
        if ('steps' in item) return item.steps;
        return [
          {
            kind: 'given',
            ...item,
            line,
            after: graph.last(from),
            frames: callback(node, args, marker),
          },
        ];
      });
      if (!steps.length) return [];
      const label = (key ?? 'callback') + marker;
      if (key && repeats.test(key)) return [{ kind: 'loop', line, label, steps }];
      if (key === 'catch') return [{ kind: 'choice', line, label, branches: [{ label, steps }] }];
      return [{ kind: 'block', line, steps }];
    };
    const { effects, target, lost } = found;
    // The project's own wrapper says by itself where its transaction opens.
    if (transaction && !found.direct && (handed.some(Boolean) || key === '$transaction')) {
      const work = handed.some(Boolean) ? runs() : before.splice(0);
      const port: FlowStep[] = target ? [{ kind: 'use', links: target, stop: true }] : [];
      return [...before, ...port, { kind: 'transaction', line, steps: work }];
    }
    if (afterwards.test(key ?? '')) {
      const port: FlowStep[] = target ? [{ kind: 'use', links: target, stop: true }] : [];
      return [...before, ...port, { kind: 'after', line, steps: runs() }];
    }
    if (found.candidates) {
      const label = 'one of these' + marker;
      const branches = found.candidates.map((fn, index) => {
        const name = label + ': ' + (index + 1);
        const own = graph.functions.get(fn);
        const context: Frames = [...active, { kind: 'alt', label: name }];
        const steps: FlowStep[] = own
          ? [
              {
                kind: 'use',
                links: graph.linked(from, () =>
                  graph.edge(from, own, 'calls', 'possible', node, context),
                ),
              },
            ]
          : visit(fn.body, from, context);
        return { label: name, steps };
      });
      return [...before, { kind: 'choice', line, label, branches }];
    }
    if (target?.length) {
      const hint = effects.flatMap((step) => (step.kind === 'use' ? step.links : []));
      const calls = target.filter((link) => !hint.includes(link));
      return [
        ...before,
        {
          kind: 'use',
          links: calls,
          ...(handed.some(Boolean) && { args: handed }),
          ...(hint.length && !found.stop && { hint }),
          ...(found.stop && { stop: true as const }),
        },
        ...(found.stop ? effects : []),
      ];
    }
    if (lost) return [...before, { kind: 'unsure', touch: 'calls', line, reason: lost }, ...runs()];
    return [...before, ...effects, ...runs()];
  }
  return visit;
}
