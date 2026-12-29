import ts from 'typescript';
import { FlowStep, ImpactGraph, ImpactNode } from './model';
import { readEffects } from './effects';
import { Graph, Frames, isCallable } from './reader/graph';
import { walkFlow, type Answer } from './reader/flow';
import { Library } from './reader/library';
import { statementOf } from './reader/statement';
import { loadProject } from './reader/project';
import { Providers } from './reader/providers';
import { Nest } from './reader/nest';
import { identifier, symbolAt, unwrap, valueOf } from './reader/source';

function environment(graph: Graph, node: ts.Node, from: ImpactNode, frames: Frames): void {
  if (!ts.isPropertyAccessExpression(node) && !ts.isElementAccessExpression(node)) return;
  const receiver = node.expression;
  if (
    !ts.isPropertyAccessExpression(receiver) ||
    receiver.name.text !== 'env' ||
    !['process', 'Bun'].includes(identifier(receiver.expression) ?? '')
  )
    return;
  const key = identifier(node);
  if (!key || !/^[a-zA-Z_][\w]*$/.test(key)) {
    graph.unknown(from, node, 'Dynamic environment key');
    return;
  }
  const write =
    ts.isBinaryExpression(node.parent) &&
    node.parent.left === node &&
    node.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken;
  graph.edge(
    from,
    graph.node('env', key, node),
    write ? 'writes' : 'reads',
    'direct',
    node,
    frames,
  );
}

function indexSource(graph: Graph, providers: Providers) {
  const classes: ts.ClassLikeDeclaration[] = [];
  const consumers: ts.CallExpression[] = [];
  let testSource = false;
  const index = (node: ts.Node): void => {
    // Test module overrides are never evidence for application DI.
    if (!testSource && ts.isClassLike(node)) classes.push(node);
    if (isCallable(node)) graph.callable(node);
    if (!testSource && ts.isObjectLiteralExpression(node)) providers.register(node);
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) {
      const target = symbolAt(graph.checker, node.moduleSpecifier)?.declarations?.find(
        ts.isSourceFile,
      );
      if (target && !target.isDeclarationFile)
        graph.edge(graph.file(node.getSourceFile()), graph.file(target), 'imports', 'direct', node);
    }
    if (!testSource && ts.isCallExpression(node)) {
      const name = identifier(node.expression);
      const global =
        name === 'useGlobalGuards'
          ? 'APP_GUARD'
          : name === 'useGlobalInterceptors'
            ? 'APP_INTERCEPTOR'
            : name === 'useGlobalPipes'
              ? 'APP_PIPE'
              : undefined;
      if (global) for (const expr of node.arguments) providers.global.push({ name: global, expr });
      if (/\bKafkaConsumerModule\.register$/.test(node.expression.getText())) consumers.push(node);
    }
    ts.forEachChild(node, index);
  };
  for (const source of graph.project.sources) {
    testSource = graph.file(source).kind === 'test';
    index(source);
  }
  return { classes, consumers };
}

function callTarget(graph: Graph, expr: ts.Expression) {
  const direct = graph.lookup(expr);
  if (direct) return direct;
  const original = valueOf(graph.checker, expr);
  if (expr !== original) return graph.lookup(original);
  if (ts.isElementAccessExpression(expr)) {
    const method = identifier(expr);
    const target =
      method &&
      graph.checker.getTypeAtLocation(expr.expression).getProperty(method)?.valueDeclaration;
    if (target) return graph.functions.get(target);
  }
  return;
}

function testHelper(expr: ts.Expression) {
  let root = expr;
  while (ts.isPropertyAccessExpression(root) || ts.isCallExpression(root)) root = root.expression;
  if (!ts.isIdentifier(root)) return false;
  return /^(it|test|expect|describe|beforeEach|beforeAll|afterEach|afterAll|mock|jest|vi|spyOn)$/.test(
    root.text,
  );
}

function ordinary(
  graph: Graph,
  call: ts.CallExpression | ts.NewExpression,
  from: ImpactNode,
  frames: Frames,
) {
  const expr = unwrap(call.expression);
  const direct = callTarget(graph, expr);
  if (direct) {
    graph.edge(from, direct, from.kind === 'test' ? 'tests' : 'calls', 'direct', call, frames);
    return true;
  }
  // A class without a constructor runs the one it inherits.
  if (ts.isNewExpression(call) || expr.kind === ts.SyntaxKind.SuperKeyword) {
    const made = graph.checker.getResolvedSignature(call)?.declaration;
    const target = made && graph.functions.get(made);
    if (target && from.kind !== 'test') {
      graph.edge(from, target, 'calls', 'direct', call, frames);
      return true;
    }
    if (expr.kind === ts.SyntaxKind.SuperKeyword && !made) return true;
  }
  if (ts.isNewExpression(call) && symbolAt(graph.checker, expr)?.declarations?.some(ts.isClassLike))
    return true;
  if (ts.isElementAccessExpression(expr) && !identifier(expr)) return false;
  const declaration = symbolAt(graph.checker, expr)?.valueDeclaration;
  if (declaration?.getSourceFile().isDeclarationFile) return true;
  const name = identifier(expr);
  if (!name) return ts.isArrowFunction(expr) || ts.isFunctionExpression(expr);
  return graph.file(call.getSourceFile()).kind === 'test' && testHelper(expr);
}

/** A getter of the project runs code where it is read. */
function getter(graph: Graph, node: ts.Node, from: ImpactNode, frames: Frames): void {
  if (!ts.isPropertyAccessExpression(node) || !graph.getters.has(node.name.text)) return;
  const read = symbolAt(graph.checker, node.name)?.declarations?.find(ts.isGetAccessor);
  const target = read && graph.functions.get(read);
  if (target && from.kind !== 'test') graph.edge(from, target, 'calls', 'direct', node, frames);
}

/** Without a token or a provider, the classes that implement the type are what can answer. */
function implementations(
  graph: Graph,
  library: Library,
  call: ts.CallExpression | ts.NewExpression,
  from: ImpactNode,
  frames: Frames,
): boolean {
  const method = identifier(call.expression);
  const found = method
    ? library.implementations(call).flatMap((cls) => graph.method(cls, method) ?? [])
    : [];
  for (const target of new Set(found))
    graph.edge(from, target, 'calls', found.length > 1 ? 'possible' : 'inferred', call, frames);
  return found.length > 0;
}

/** Everything one project scan needs to know, before its functions are walked. */
export function indexProject(root: string, options: { service?: string } = {}) {
  const project = loadProject(root, options.service);
  const graph = new Graph(project);
  const providers = new Providers(graph);
  const nest = new Nest(graph, providers);
  const library = new Library(graph);
  const { classes, consumers } = indexSource(graph, providers);
  for (const cls of classes) {
    library.register(cls);
    nest.register(cls);
  }
  for (const call of consumers) nest.subscribe(call);
  return { project, graph, providers, nest, library, classes };
}

/** A static index followed by a semantic walk. Never evaluate the subject project. */
export function scanProject(root: string, options: { service?: string } = {}): ImpactGraph {
  const { project, graph, providers, nest, library } = indexProject(root, options);
  for (const diagnostic of project.program.getSyntacticDiagnostics()) {
    const file = diagnostic.file;
    if (file && !file.isDeclarationFile) {
      graph.unresolved.push({
        from: graph.file(file).id,
        file: project.relative(file.fileName),
        line: file.getLineAndCharacterOfPosition(diagnostic.start ?? 0).line + 1,
        reason: 'Source syntax error TS' + diagnostic.code,
      });
    }
  }
  const answer = (
    call: ts.CallExpression | ts.NewExpression,
    from: ImpactNode,
    frames: Frames,
  ): Answer => {
    const effects = readEffects(call, graph.checker, project.models);
    const line = graph.locate(call).line;
    const steps: FlowStep[] = [];
    const left = ts.isCallExpression(call) ? library.leaves(call, project.network) : undefined;
    const broker = left?.touch === 'publishes' ? left : undefined;
    for (const effect of effects?.effects ?? []) {
      const target = graph.node(effect.kind, effect.name, call);
      const links = graph.linked(from, () =>
        graph.edge(from, target, effect.relation, effect.evidence, call, frames, effect.async),
      );
      if (effect.structure) continue;
      const statement =
        effect.kind === 'table' && ts.isCallExpression(call)
          ? { statement: statementOf(graph.checker, library, call) }
          : {};
      const sends = broker && effect.kind === 'topic' && { sends: true as const };
      steps.push({ kind: 'use', links, ...statement, ...sends });
    }
    if (effects?.touch)
      steps.push({
        kind: 'unsure',
        touch: effects.touch,
        line,
        reason: effects.unresolved ?? 'Unresolved target',
        ...(effects.verb && { method: effects.verb }),
        ...(effects.touch === 'publishes' && broker && { name: broker.name }),
      });

    let direct = false;
    let resolved = false;
    const target = graph.linked(from, () => {
      resolved =
        ts.isCallExpression(call) &&
        (nest.dispatch(from, call, frames) || providers.connect(from, call, frames));
    });
    if (!resolved) {
      target.push(
        ...graph.linked(from, () => {
          resolved = direct = ordinary(graph, call, from, frames);
        }),
      );
    }
    const candidates =
      !resolved && !effects && ts.isCallExpression(call)
        ? library.candidates(call.expression)
        : undefined;
    if (!resolved && !candidates)
      target.push(
        ...graph.linked(from, () => {
          resolved = implementations(graph, library, call, from, frames);
        }),
      );
    const outside = !effects && !target.length ? left : undefined;
    if (outside) {
      const reason =
        outside.touch === 'publishes'
          ? 'Messaging topic is dynamic'
          : 'HTTP request destination is dynamic';
      steps.push({ kind: 'unsure', line, reason, ...outside });
      graph.unknown(from, call, reason);
    }
    let lost: string | undefined;
    if (effects?.unresolved) graph.unknown(from, call, effects.unresolved);
    else if (!effects && !resolved && !candidates && !outside && !library.runsNothingOfOurs(call)) {
      lost = ts.isElementAccessExpression(call.expression)
        ? 'Dynamic or unresolved method'
        : 'No static call target';
      graph.unknown(from, call, lost);
    }
    const port = target
      .map((order) => graph.edges.find((edge) => edge.from === from.id && edge.order === order))
      .find((edge) => edge?.kind === 'needs');
    return {
      effects: steps,
      ...(target.length && { target }),
      direct: direct && target.length > 0,
      // Domain events are delivered after the commit: each handler is an entry point of its own.
      ...(port && /event_?bus/i.test(graph.nodes.get(port.to)?.name ?? '') && { stop: true }),
      ...(lost && { lost }),
      ...(candidates && { candidates }),
    };
  };
  const visit = walkFlow(graph, answer, (node, from, frames) => {
    const links = graph.linked(from, () => {
      environment(graph, node, from, frames);
      getter(graph, node, from, frames);
    });
    return links.length ? [{ kind: 'use', links }] : [];
  });
  for (const source of project.sources) visit(source, graph.file(source), []);
  return graph.result();
}
