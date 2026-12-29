import ts from 'typescript';
import { ImpactNode, Location } from '../model';
import { Graph, Frames } from './graph';
import { decorators, identifier, symbolAt, property, valueOf, unwrap } from './source';

interface Token {
  key: string | ts.Symbol;
  name: string;
}
interface Binding {
  target?: ts.Expression;
  at: ts.Node;
  alias: boolean;
}
export interface Injected {
  name: string;
  bound: boolean;
  classes: string[];
  location: Location;
}
interface Resolved {
  declaration?: ts.ClassLikeDeclaration;
  at: ts.Node;
}

function forward(expr: ts.Expression) {
  const arg =
    ts.isCallExpression(expr) && identifier(expr.expression) === 'forwardRef' && expr.arguments[0];
  if (arg && ts.isArrowFunction(arg) && !ts.isBlock(arg.body)) return arg.body;
  return expr;
}

/** A factory with one unconditional constructor result identifies its implementation.
 * Never invoke project code or guess what a conditional or indirect factory returns.
 */
function factoryTarget(checker: ts.TypeChecker, object: ts.ObjectLiteralExpression) {
  const factory = property(object, 'useFactory');
  if (!factory || object.properties.some((item) => ts.isSpreadAssignment(item))) return;
  const fn = valueOf(checker, factory);
  if (!ts.isArrowFunction(fn) && !ts.isFunctionExpression(fn)) return;
  let body: ts.ConciseBody = fn.body;
  if (ts.isBlock(body)) {
    const [statement] = body.statements;
    if (
      body.statements.length !== 1 ||
      !statement ||
      !ts.isReturnStatement(statement) ||
      !statement.expression
    )
      return;
    body = statement.expression;
  }
  const result = unwrap(body);
  if (!ts.isNewExpression(result)) return;
  const target = unwrap(result.expression);
  if (!ts.isIdentifier(target) && !ts.isPropertyAccessExpression(target)) return;
  if (!symbolAt(checker, target)?.declarations?.some(ts.isClassLike)) return;
  return target;
}

/** Bind a *use* of an injected port to matching concrete methods. Scope matters:
 * a token shared by save() and find() must not make every read reach save(). */
export class Providers {
  private readonly providers = new Map<Token['key'], Binding[]>();
  private readonly ports = new Map<string, Map<Token['key'], ImpactNode>>();
  readonly global: Array<{ name: string; expr: ts.Expression }> = [];

  constructor(private readonly graph: Graph) {}

  private token(source: ts.Expression): Token | undefined {
    const { checker } = this.graph;
    const expr = unwrap(forward(source));
    const value = valueOf(checker, expr);
    if (ts.isStringLiteralLike(value)) {
      const name = identifier(value);
      if (name)
        return {
          key: name,
          name: ts.isIdentifier(expr) ? (symbolAt(checker, expr)?.name ?? expr.text) : name,
        };
      return;
    }
    if (!ts.isIdentifier(expr) && !ts.isPropertyAccessExpression(expr)) return;
    const symbol = symbolAt(checker, expr);
    const name = symbol?.name && symbol.name !== 'default' ? symbol.name : identifier(expr);
    if (!name) return;
    // A Symbol('description') has an identity, independent of the description.
    return { name, key: symbol ?? name };
  }

  register(object: ts.ObjectLiteralExpression): void {
    const provide = property(object, 'provide');
    const existing = property(object, 'useExisting');
    const target =
      existing ?? property(object, 'useClass') ?? factoryTarget(this.graph.checker, object);
    if (!provide || !(target || property(object, 'useFactory') || property(object, 'useValue')))
      return;
    const token = this.token(provide);
    if (!token) return;
    const entries = this.providers.get(token.key) ?? [];
    entries.push({ target, at: object, alias: Boolean(existing) });
    this.providers.set(token.key, entries);
    if (target && /^APP_(GUARD|INTERCEPTOR|PIPE)$/.test(token.name)) {
      this.global.push({ name: token.name, expr: target });
    }
  }

  private resolve(key: Token['key'], at: ts.Node, seen = new Set<Token['key']>()): Resolved[] {
    if (seen.has(key)) return [{ at }];
    const bindings = this.providers.get(key);
    if (!bindings) {
      return [
        {
          declaration: typeof key === 'string' ? undefined : key.declarations?.find(ts.isClassLike),
          at,
        },
      ];
    }
    const next = new Set(seen).add(key);
    return bindings.flatMap((binding) => {
      const passed = binding.target && this.passed(binding.target);
      if (passed?.length)
        return passed.flatMap((expr) => {
          const ref = this.token(expr);
          const declaration =
            ref && typeof ref.key !== 'string'
              ? ref.key.declarations?.find(ts.isClassLike)
              : undefined;
          return [{ declaration, at: expr }];
        });
      if (binding.target) {
        const ref = this.token(binding.target);
        if (ref && binding.alias) return this.resolve(ref.key, binding.at, next);
        if (ref && typeof ref.key !== 'string') {
          return [{ declaration: ref.key.declarations?.find(ts.isClassLike), at: binding.at }];
        }
      }
      return [{ at: binding.at }];
    });
  }

  /** `static register(gateway: Type) { ... useClass: gateway }`: the callers name the class. */
  private passed(target: ts.Expression): ts.Expression[] {
    const { checker, project } = this.graph;
    const parameter = symbolAt(checker, unwrap(target))?.valueDeclaration;
    if (!parameter || !ts.isParameter(parameter)) return [];
    if (!this.calls) {
      this.calls = new Map();
      const visit = (node: ts.Node): void => {
        const made = ts.isCallExpression(node) && checker.getResolvedSignature(node)?.declaration;
        if (made && !made.getSourceFile().isDeclarationFile && ts.isCallExpression(node))
          this.calls!.set(made, [...(this.calls!.get(made) ?? []), node]);
        ts.forEachChild(node, visit);
      };
      project.sources
        .filter((source) => this.graph.file(source).kind !== 'test')
        .forEach((source) => visit(source));
    }
    const index = parameter.parent.parameters.indexOf(parameter);
    return (this.calls.get(parameter.parent) ?? []).flatMap((call) => call.arguments[index] ?? []);
  }
  private calls: Map<ts.Node, ts.CallExpression[]> | undefined;

  /** What each constructor argument of a class is, and the classes that can answer it. */
  injected(cls: ts.ClassLikeDeclaration): Injected[] {
    const { checker } = this.graph;
    const made = cls.members.find(ts.isConstructorDeclaration);
    return (made?.parameters ?? []).map((field) => {
      const written = decorators(field, checker).find((decorator) => decorator.name === 'Inject');
      const type =
        field.type && ts.isTypeReferenceNode(field.type)
          ? symbolAt(checker, field.type.typeName)
          : undefined;
      const token = written?.args[0]
        ? this.token(written.args[0])
        : type && { key: type, name: type.name };
      const found = token ? this.resolve(token.key, field) : [];
      return {
        name: token?.name ?? identifier(field.name) ?? '',
        bound: Boolean(token && this.providers.has(token.key)),
        classes: found.flatMap((item) => item.declaration?.name?.text ?? []),
        location: this.graph.locate(field),
      };
    });
  }

  targets(expr: ts.Expression, method: string): ImpactNode[] {
    const ref = this.token(ts.isNewExpression(expr) ? expr.expression : expr);
    if (!ref) return [];
    const result: ImpactNode[] = [];
    for (const item of this.resolve(ref.key, expr)) {
      const target = item.declaration && this.graph.method(item.declaration, method);
      if (target) result.push(target);
    }
    return result;
  }

  private injection(receiver: ts.Expression) {
    const { checker } = this.graph;
    const value = unwrap(receiver);
    const symbol = symbolAt(checker, valueOf(checker, value));
    for (const field of symbol?.declarations ?? []) {
      if (!ts.isParameter(field) && !ts.isPropertyDeclaration(field)) continue;
      const injected = decorators(field, checker).find((decorator) => decorator.name === 'Inject');
      if (injected?.args[0]) return { token: this.token(injected.args[0]), at: injected.at };
      if (field.type && ts.isTypeReferenceNode(field.type)) {
        const type = symbolAt(checker, field.type.typeName);
        if (type && this.providers.has(type))
          return { token: { name: type.name, key: type }, at: field };
      }
    }
    return;
  }

  connect(from: ImpactNode, call: ts.CallExpression, frames: Frames): boolean {
    const expr = unwrap(call.expression);
    if (!ts.isPropertyAccessExpression(expr) && !ts.isElementAccessExpression(expr)) return false;
    const injection = this.injection(expr.expression);
    if (!injection) return false;
    const { at, token } = injection;
    const method = identifier(expr);
    if (!token || !method) {
      this.graph.unknown(from, call, 'Dynamic injection token or port method');
      return true;
    }
    const key = token.name + '.' + method;
    const known = this.ports.get(key) ?? new Map<Token['key'], ImpactNode>();
    let port = known.get(token.key);
    if (!port) {
      port = this.graph.node(
        'port',
        token.name,
        at,
        { module: from.module },
        this.graph.distinct('port', key, at),
      );
      known.set(token.key, port);
      this.ports.set(key, known);
      const candidates = this.resolve(token.key, at);
      for (const candidate of candidates) {
        const target = candidate.declaration && this.graph.method(candidate.declaration, method);
        if (target) {
          this.graph.edge(
            port,
            target,
            'binds',
            candidates.length === 1 ? 'bound' : 'possible',
            candidate.at,
          );
        } else
          this.graph.unknown(
            port,
            candidate.at,
            'No static provider implementation for port method',
          );
      }
    }
    this.graph.edge(from, port, 'needs', 'direct', call, frames);
    return true;
  }
}
