import ts from 'typescript';
import { ImpactGraph, ImpactNode } from './model';
import { readEffects } from './effects';
import { Graph, Frames, isCallable } from './reader/graph';
import { walkFlow } from './reader/flow';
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
    }
    ts.forEachChild(node, index);
  };
  for (const source of graph.project.sources) {
    testSource = graph.file(source).kind === 'test';
    index(source);
  }
  return classes;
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
  if (ts.isNewExpression(call) && symbolAt(graph.checker, expr)?.declarations?.some(ts.isClassLike))
    return true;
  if (ts.isElementAccessExpression(expr) && !identifier(expr)) return false;
  const declaration = symbolAt(graph.checker, expr)?.valueDeclaration;
  if (declaration?.getSourceFile().isDeclarationFile) return true;
  const name = identifier(expr);
  if (!name) return ts.isArrowFunction(expr) || ts.isFunctionExpression(expr);
  return graph.file(call.getSourceFile()).kind === 'test' && testHelper(expr);
}

/** A static index followed by a semantic walk. Never evaluate the subject project. */
export function scanProject(root: string, options: { service?: string } = {}): ImpactGraph {
  const project = loadProject(root, options.service);
  const graph = new Graph(project);
  const providers = new Providers(graph);
  const nest = new Nest(graph, providers);
  const classes = indexSource(graph, providers);
  for (const cls of classes) nest.register(cls);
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
  const visit = walkFlow(
    graph,
    (call, from, frames) => {
      const effects = readEffects(call, graph.checker);
      for (const effect of effects?.effects ?? []) {
        const target = graph.node(effect.kind, effect.name, call);
        graph.edge(from, target, effect.relation, effect.evidence, call, frames, effect.async);
      }
      const routed =
        ts.isCallExpression(call) &&
        (nest.dispatch(from, call, frames) || providers.connect(from, call, frames));
      const resolved = routed || ordinary(graph, call, from, frames);
      if (effects?.unresolved) graph.unknown(from, call, effects.unresolved);
      else if (!effects && !resolved) {
        graph.unknown(
          from,
          call,
          ts.isElementAccessExpression(call.expression)
            ? 'Dynamic or unresolved method'
            : 'No static call target',
        );
      }
    },
    (node, from, frames) => environment(graph, node, from, frames),
  );
  for (const source of project.sources) visit(source, graph.file(source), []);
  return graph.result();
}
