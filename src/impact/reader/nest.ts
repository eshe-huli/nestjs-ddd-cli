import ts from 'typescript';
import { ImpactNode } from '../model';
import { Graph, Frames } from './graph';
import { Providers } from './providers';
import {
  decorators,
  Decorator,
  identifier,
  property,
  strings,
  symbolAt,
  unwrap,
  valueOf,
} from './source';

const verbs = new Set([
  'Get',
  'Post',
  'Put',
  'Patch',
  'Delete',
  'Head',
  'Options',
  'All',
  'Search',
  'Sse',
]);
const lifecycle = new Set([
  'onModuleInit',
  'onApplicationBootstrap',
  'onModuleDestroy',
  'onApplicationShutdown',
  'beforeApplicationShutdown',
]);
const middleware = [
  { name: 'UseGuards', global: 'APP_GUARD', method: 'canActivate', role: 'guard' },
  { name: 'UseInterceptors', global: 'APP_INTERCEPTOR', method: 'intercept', role: 'interceptor' },
  { name: 'UsePipes', global: 'APP_PIPE', method: 'transform', role: 'pipe' },
] as const;

function messageType(checker: ts.TypeChecker, expr: ts.Expression) {
  const value = valueOf(checker, expr);
  const key = ts.isNewExpression(value) ? value.expression : value;
  const symbol = symbolAt(checker, key);
  const type = checker.getTypeAtLocation(value).getSymbol();
  const cls =
    symbol?.declarations?.find(ts.isClassLike) ?? type?.declarations?.find(ts.isClassLike);
  const name = cls?.name?.text ?? identifier(key);
  if (!name) return;
  return { name, identity: cls ?? name };
}

export class Nest {
  private readonly requests = new Map<string | ts.ClassLikeDeclaration, ImpactNode>();
  private readonly unhandled = new Map<string | ts.ClassLikeDeclaration, ImpactNode>();
  constructor(
    private readonly graph: Graph,
    private readonly providers: Providers,
  ) {}

  private pathOf(decorator?: Decorator): string[] {
    const first = decorator?.args[0];
    if (!first) return [''];
    const value = valueOf(this.graph.checker, first);
    const path = ts.isObjectLiteralExpression(value) ? property(value, 'path') : value;
    return path ? strings(this.graph.checker, path) : [''];
  }

  private protect(
    entry: ImpactNode,
    method: ts.MethodDeclaration,
    decoratorsOnRoute: Decorator[],
  ): void {
    for (const scope of middleware) {
      const dependencies = this.providers.global
        .filter((p) => p.name === scope.global)
        .map((p) => p.expr);
      for (const decorator of decoratorsOnRoute) {
        if (decorator.name === scope.name) dependencies.push(...decorator.args);
      }
      if (scope.role === 'pipe') {
        for (const param of method.parameters) {
          for (const decorator of decorators(param, this.graph.checker)) {
            if (
              !/^(Body|Param|Query|Headers|Payload|UploadedFiles?|Data)$/.test(decorator.name ?? '')
            )
              continue;
            for (const arg of decorator.args) {
              if (ts.isNewExpression(arg) || identifier(arg)?.endsWith('Pipe'))
                dependencies.push(arg);
            }
          }
        }
      }
      for (const expr of dependencies) {
        const methods = this.providers.targets(expr, scope.method);
        if (!methods.length)
          this.graph.unknown(entry, expr, 'Unresolved ' + scope.role + ' implementation');
        for (const target of methods) {
          target.role = scope.role;
          this.graph.edge(entry, target, 'enters', methods.length > 1 ? 'possible' : 'bound', expr);
        }
      }
    }
  }

  private consumer(
    method: ImpactNode,
    decorator: Pick<Decorator, 'args'> & { at: ts.Node },
    event = false,
  ): void {
    const argument = decorator.args[0];
    const value = argument && valueOf(this.graph.checker, argument);
    const pattern =
      value && ts.isObjectLiteralExpression(value)
        ? (property(value, 'topic') ?? property(value, 'cmd'))
        : value;
    const names = pattern ? strings(this.graph.checker, pattern).filter(Boolean) : [];
    if (!names.length) this.graph.unknown(method, decorator.at, 'Unresolved consumer pattern');
    method.role = 'consumer';
    for (const name of names.length ? names : [method.name]) {
      const entry = this.graph.node(
        'consumer',
        name,
        decorator.at,
        { module: method.module },
        event ? 'event:' + name : name,
      );
      if (names.length) {
        const topic = this.graph.node(event ? 'event' : 'topic', name, decorator.at);
        this.graph.edge(topic, entry, 'consumes', 'direct', decorator.at, [], true);
      }
      this.graph.edge(entry, method, 'enters', 'direct', decorator.at);
    }
  }

  private handlers(cls: ts.ClassLikeDeclaration, classDecorators: Decorator[]): void {
    const { checker } = this.graph;
    for (const dec of classDecorators) {
      const kind =
        dec.name === 'CommandHandler'
          ? 'command'
          : dec.name === 'QueryHandler'
            ? 'query'
            : dec.name === 'EventsHandler' || dec.name === 'EventHandler'
              ? 'event'
              : undefined;
      if (!kind) continue;
      const target = this.graph.method(cls, kind === 'event' ? 'handle' : 'execute');
      if (!target) {
        this.graph.unknown(this.graph.file(cls.getSourceFile()), dec.at, 'Missing handler method');
        continue;
      }
      target.role = 'handler';
      for (const arg of dec.args) {
        const request = messageType(checker, arg);
        if (!request) {
          this.graph.unknown(target, arg, 'Unresolved handler message');
          continue;
        }
        const { name, identity } = request;
        const existing = kind === 'event' ? undefined : this.requests.get(identity);
        const input =
          existing ??
          this.graph.node(
            kind,
            name,
            dec.at,
            { module: target.module },
            kind === 'event' ? name : this.graph.distinct(kind, name, dec.at),
          );
        if (kind !== 'event') this.requests.set(identity, input);
        this.graph.edge(input, target, 'handles', 'bound', dec.at, [], kind === 'event');
      }
    }
  }

  /** `KafkaConsumerModule.register({ topics }, Handler)`, as ddd's consumer recipe writes it. */
  subscribe(call: ts.CallExpression): void {
    const { checker } = this.graph;
    const [options, handler] = call.arguments;
    const settings = options && valueOf(checker, options);
    const topics =
      settings && ts.isObjectLiteralExpression(settings) ? property(settings, 'topics') : undefined;
    const cls = handler && symbolAt(checker, unwrap(handler))?.declarations?.find(ts.isClassLike);
    const method = cls && this.graph.method(cls, 'handle');
    if (topics && method) this.consumer(method, { args: [topics], at: call });
  }

  register(cls: ts.ClassLikeDeclaration): void {
    const { checker } = this.graph;
    const classDecorators = decorators(cls, checker);
    this.handlers(cls, classDecorators);
    const controller = classDecorators.find((dec) => dec.name === 'Controller');
    const processor = classDecorators.find((dec) => dec.name === 'Processor');
    for (const member of cls.members) {
      if (!ts.isMethodDeclaration(member)) continue;
      const fn = this.graph.functions.get(member);
      if (!fn) continue;
      const name = identifier(member.name);
      if (name && lifecycle.has(name)) fn.role = 'lifecycle';
      if (processor && name === 'process') this.consumer(fn, processor);
      const methodDecorators = decorators(member, checker);
      for (const dec of methodDecorators) {
        if (!dec.name) continue;
        if (verbs.has(dec.name)) {
          const prefixes = this.pathOf(controller);
          const suffixes = this.pathOf(dec);
          fn.role = 'controller';
          if (!prefixes.length || !suffixes.length)
            this.graph.unknown(fn, dec.at, 'Dynamic route path');
          for (const prefix of prefixes)
            for (const suffix of suffixes) {
              const path =
                '/' +
                [prefix, suffix]
                  .flatMap((part) => part.split('/'))
                  .filter(Boolean)
                  .join('/');
              const verb = dec.name === 'Sse' ? 'GET' : dec.name.toUpperCase();
              const entry = this.graph.node('route', verb + ' ' + path, dec.at, {
                module: fn.module,
              });
              this.protect(entry, member, [...classDecorators, ...methodDecorators]);
              this.graph.edge(entry, fn, 'enters', 'direct', dec.at);
            }
        } else if (/^(Cron|Interval|Timeout|Schedule|Job)$/.test(dec.name)) {
          fn.role = 'job';
          const job = this.graph.node('job', fn.name, dec.at, { module: fn.module });
          this.graph.edge(job, fn, 'enters', 'direct', dec.at);
        } else if (
          /^(EventPattern|MessagePattern|OnEvent|SubscribeMessage|KafkaSubscribe|Subscribe|Consumer|Process)$/.test(
            dec.name,
          )
        ) {
          this.consumer(
            fn,
            dec.name === 'Process' && processor ? processor : dec,
            dec.name === 'OnEvent',
          );
        }
      }
    }
  }

  dispatch(from: ImpactNode, call: ts.CallExpression, frames: Frames): boolean {
    const expr = unwrap(call.expression);
    if (!ts.isPropertyAccessExpression(expr) || expr.name.text !== 'execute') return false;
    const receiver = identifier(expr.expression) ?? '';
    // A use case can itself expose execute(command). Its concrete method
    // wins over a CQRS name match, otherwise a handler could dispatch to itself.
    if (this.graph.lookup(expr)) return false;
    const arg = call.arguments[0];
    const request = arg && messageType(this.graph.checker, arg);
    const known = request && this.requests.get(request.identity);
    const bus = this.graph.checker.getTypeAtLocation(expr.expression).getSymbol()?.name ?? receiver;
    const kind = /commandBus$/i.test(bus)
      ? 'command'
      : /queryBus$/i.test(bus)
        ? 'query'
        : undefined;
    if (known && (!kind || kind === known.kind)) {
      this.graph.edge(from, known, 'dispatches', 'matched', call, frames);
      return true;
    }
    if (!kind) return false;
    if (!request || !arg || !ts.isNewExpression(valueOf(this.graph.checker, arg))) {
      this.graph.unknown(from, call, 'Dynamic CQRS request');
      return true;
    }
    const existing = this.unhandled.get(request.identity);
    const target =
      existing?.kind === kind
        ? existing
        : this.graph.node(
            kind,
            request.name,
            call,
            {},
            this.graph.distinct(kind, request.name, call),
          );
    this.unhandled.set(request.identity, target);
    this.graph.edge(from, target, 'dispatches', 'inferred', call, frames);
    this.graph.unknown(target, call, 'No matching CQRS handler');
    return true;
  }
}
