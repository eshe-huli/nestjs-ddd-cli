import ts from 'typescript';
import type { Graph } from './graph';
import { identifier, symbolAt, unwrap } from './source';

/** Packages whose calls leave the process for another system. `.dddrc.json` adds more under
 * impact.network. Members in CONFIGURES prepare a client and send nothing. */
const NETWORK =
  /^(?:axios|@nestjs\/axios|got|ky|node-fetch|undici|superagent|(?:node:)?https?|@grpc\/grpc-js|@aws-sdk\/client-.*|@google-cloud\/.*|@azure\/.*|stripe|twilio|nodemailer|graphql-request|openai|@anthropic-ai\/sdk)$/;
const CONFIGURES =
  /^(?:create|extend|defaults|interceptors|use|on|once|setGlobalDispatcher|Agent|isAxiosError|toString|then|catch|finally|pipe|subscribe|getUri|createTransport|destroy|close|toPromise)$/;
const BROKERS =
  /^(?:kafkajs|@confluentinc\/kafka-javascript.*|amqplib.*|amqp-connection-manager|@golevelup\/nestjs-rabbitmq|nats|bullmq?|@nestjs\/(?:bullmq?|microservices))$/;
const SENDS = /^(?:send|sendBatch|emit|publish|sendToQueue|request|add|addBulk|produce)$/;
const VERBS = /^(?:get|head|options|post|put|patch|delete)$/i;

/** Methods of JavaScript's own values. Without a type, `x.map()` can only be one of these. Names
 * that a client or a repository could just as well have are left out. */
const LANGUAGE = new Set(
  [String, Array, Map, Set, Number, Date, RegExp, Uint8Array]
    .flatMap((type) => Object.getOwnPropertyNames(type.prototype))
    .filter(
      (n) => !/^(?:constructor|delete|get|set|add|clear|exec|find|push|search|link)$/.test(n),
    ),
);

const DEEP = 400;
type Inline = ts.ArrowFunction | ts.FunctionExpression;
const isInline = (node: ts.Node | undefined): node is Inline =>
  node !== undefined && (ts.isArrowFunction(node) || ts.isFunctionExpression(node));

/** Tells the project's own values from those of packages and of the language. The packages are
 * never loaded: an import's name and the types written in the project are enough. */
export class Library {
  constructor(private readonly graph: Graph) {}
  private get checker() {
    return this.graph.checker;
  }
  private own(node: ts.Node | undefined): boolean {
    return node !== undefined && !node.getSourceFile().isDeclarationFile;
  }
  private declaration(node: ts.Node | undefined): ts.Declaration | undefined {
    const symbol = node && symbolAt(this.checker, node);
    return symbol?.valueDeclaration ?? symbol?.declarations?.[0];
  }

  /** The package an import brings a name in from. */
  private imported(node: ts.Node | undefined): string | undefined {
    let up: ts.Node | undefined = node && this.checker.getSymbolAtLocation(node)?.declarations?.[0];
    if (!up || !(ts.isImportSpecifier(up) || ts.isImportClause(up) || ts.isNamespaceImport(up)))
      return;
    while (up && !ts.isImportDeclaration(up)) up = up.parent;
    const specifier = up && ts.isImportDeclaration(up) ? up.moduleSpecifier : undefined;
    if (!specifier || !ts.isStringLiteral(specifier)) return;
    if (symbolAt(this.checker, specifier)?.declarations?.some((d) => this.own(d))) return;
    return /^(?:\.|@modules\/|@shared\/|@platform\/|@connectors\/)/.test(specifier.text)
      ? undefined
      : specifier.text;
  }

  private packageOfType(type: ts.TypeNode | undefined, depth = 0): string | undefined {
    let found: string | undefined;
    const visit = (node: ts.Node): void => {
      if (found) return;
      if (ts.isTypeReferenceNode(node)) {
        const left = ts.isIdentifier(node.typeName) ? node.typeName : node.typeName.left;
        found = this.imported(ts.isIdentifier(left) ? left : undefined);
        const alias = found ? undefined : this.declaration(node.typeName);
        if (alias && depth < 5 && ts.isTypeAliasDeclaration(alias))
          found = this.packageOfType(alias.type, depth + 1);
      }
      ts.forEachChild(node, visit);
    };
    if (type) visit(type);
    return found;
  }

  /** A written type that no code of the project can stand behind: `Response`, `NodeJS.Timeout`. */
  private foreign(type: ts.TypeNode): boolean {
    if (ts.isUnionTypeNode(type)) {
      const parts = type.types.filter((part) => !ts.isLiteralTypeNode(part));
      return parts.length > 0 && parts.every((part) => this.foreign(part));
    }
    // A value of an unknown type gets its methods from a check on a library's class.
    if (type.kind === ts.SyntaxKind.UnknownKeyword) return true;
    if (!ts.isTypeReferenceNode(type)) return false;
    return !this.own(this.declaration(type.typeName)) && !type.typeArguments?.length;
  }

  /** The package behind a value; undefined when it is the project's own or unknown. */
  packageOf(source: ts.Expression, depth = 0): string | undefined {
    const expr = unwrap(source);
    if (depth > DEEP) return;
    if (ts.isPropertyAccessExpression(expr)) {
      if (expr.expression.kind !== ts.SyntaxKind.ThisKeyword)
        return this.packageOf(expr.expression, depth + 1);
      const field = this.declaration(expr.name);
      if (!field || !(ts.isParameter(field) || ts.isPropertyDeclaration(field))) return;
      return (
        this.packageOfType(field.type) ??
        (field.initializer && this.packageOf(field.initializer, depth + 1))
      );
    }
    if (ts.isCallExpression(expr)) {
      const target = this.checker.getResolvedSignature(expr)?.declaration;
      if (target && this.own(target))
        return target.type && ts.isTypeNode(target.type)
          ? this.packageOfType(target.type)
          : undefined;
      return this.packageOf(expr.expression, depth + 1);
    }
    if (
      ts.isNewExpression(expr) ||
      ts.isAwaitExpression(expr) ||
      ts.isElementAccessExpression(expr)
    )
      return this.packageOf(expr.expression, depth + 1);
    if (!ts.isIdentifier(expr)) return;
    const imported = this.imported(expr);
    if (imported) return imported;
    const found = this.declaration(expr);
    const whole = found && ts.isBindingElement(found) ? found.parent.parent : found;
    if (!whole) return;
    if (ts.isParameter(whole)) {
      if (whole.type) return this.packageOfType(whole.type);
      const call = isInline(whole.parent) ? this.callAround(whole.parent) : undefined;
      return call && this.packageOf(call.expression, depth + 1);
    }
    if (ts.isVariableDeclaration(whole))
      return whole.type
        ? this.packageOfType(whole.type)
        : whole.initializer && this.packageOf(whole.initializer, depth + 1);
    return;
  }

  /** The call a function written in place is handed to, through lists, objects and conditions. */
  private callAround(node: ts.Node): ts.CallExpression | undefined {
    let up: ts.Node | undefined = node.parent;
    while (up && !ts.isCallExpression(up)) {
      if (
        !ts.isParenthesizedExpression(up) &&
        !ts.isArrayLiteralExpression(up) &&
        !ts.isConditionalExpression(up) &&
        !ts.isObjectLiteralExpression(up) &&
        !ts.isPropertyAssignment(up)
      )
        return;
      up = up.parent;
    }
    return up && ts.isCallExpression(up) ? up : undefined;
  }

  /** What a project function without a written return type hands back. */
  private returned(call: ts.CallExpression): ts.Expression | undefined {
    const target = this.checker.getResolvedSignature(call)?.declaration;
    if (!target || !this.own(target) || !('body' in target) || target.type) return;
    const body = target.body as ts.ConciseBody | undefined;
    if (!body) return;
    if (!ts.isBlock(body)) return body;
    return body.statements.filter(ts.isReturnStatement).pop()?.expression;
  }

  /** A project class that inherits from a class of a package. */
  private inherits(node: ts.Node | undefined): boolean {
    let at = node && ts.isClassLike(node) ? node : undefined;
    for (let hops = 0; at && hops < 10; hops++) {
      const up = at.heritageClauses?.find((h) => h.token === ts.SyntaxKind.ExtendsKeyword);
      const type = up?.types[0];
      if (!type) return false;
      const base = this.declaration(type.expression);
      if (!base || !this.own(base) || !ts.isClassLike(base)) return true;
      at = base;
    }
    return false;
  }

  /** A value that isn't the project's own: from a package, a global, or made by the language. */
  isLibrary(source: ts.Expression, depth = 0): boolean {
    const expr = unwrap(source);
    if (depth > DEEP) return false;
    if (this.packageOf(expr)) return true;
    if (ts.isCallExpression(expr)) {
      const back = this.returned(expr);
      if (back) return this.isLibrary(back, depth + 1);
      const target = this.checker.getResolvedSignature(expr)?.declaration;
      return !(target && this.own(target)) && this.isLibrary(expr.expression, depth + 1);
    }
    if (ts.isPropertyAccessExpression(expr)) {
      const owner = this.declaration(expr.expression);
      if (owner && this.own(owner) && !this.declaration(expr.name) && this.inherits(owner))
        return true;
      if (expr.expression.kind === ts.SyntaxKind.ThisKeyword) {
        const field = this.declaration(expr.name);
        if (!field) return this.inherits(ts.findAncestor(expr, ts.isClassLike));
        if (!this.own(field)) return true;
        if ((ts.isPropertyDeclaration(field) || ts.isParameter(field)) && field.type)
          return this.foreign(field.type);
        const initial =
          (ts.isPropertyDeclaration(field) || ts.isParameter(field)) &&
          !field.type &&
          field.initializer;
        return Boolean(initial && this.isLibrary(initial, depth + 1));
      }
      return this.isLibrary(expr.expression, depth + 1);
    }
    if (
      ts.isAwaitExpression(expr) ||
      ts.isElementAccessExpression(expr) ||
      ts.isNewExpression(expr)
    )
      return this.isLibrary(expr.expression, depth + 1);
    if (ts.isTaggedTemplateExpression(expr)) return this.isLibrary(expr.tag, depth + 1);
    if (expr.kind === ts.SyntaxKind.SuperKeyword) return true;
    if (ts.isIdentifier(expr)) {
      const found = this.declaration(expr);
      if (!found || !this.own(found)) return true;
      const whole = ts.isBindingElement(found) ? found.parent.parent : found;
      if ((ts.isVariableDeclaration(whole) || ts.isParameter(whole)) && whole.type)
        return this.foreign(whole.type);
      if (ts.isVariableDeclaration(whole) && whole.initializer)
        return this.isLibrary(whole.initializer, depth + 1);
      if (ts.isParameter(whole) && isInline(whole.parent)) {
        const call = this.callAround(whole.parent);
        return call !== undefined && this.isLibrary(call.expression, depth + 1);
      }
      return false;
    }
    return (
      ts.isStringLiteralLike(expr) ||
      ts.isRegularExpressionLiteral(expr) ||
      ts.isArrayLiteralExpression(expr) ||
      ts.isTemplateExpression(expr)
    );
  }

  /** A call that runs no code of the project, except the functions it is handed. */
  runsNothingOfOurs(call: ts.CallExpression | ts.NewExpression): boolean {
    const expr = unwrap(call.expression);
    if (expr.kind === ts.SyntaxKind.SuperKeyword)
      return this.inherits(ts.findAncestor(call, ts.isClassLike));
    const target = this.checker.getResolvedSignature(call)?.declaration;
    if (target && !this.own(target)) return true;
    if (this.isLibrary(expr)) return true;
    if (!ts.isPropertyAccessExpression(expr)) return false;
    const { expression: receiver, name } = expr;
    const type = this.checker.getTypeAtLocation(receiver);
    if (LANGUAGE.has(name.text) && type.flags & ts.TypeFlags.Any) return true;
    return this.inherits(type.getSymbol()?.declarations?.find(ts.isClassLike));
  }

  /** A call on a client the effect readers don't know, by the package or the named type it comes
   * from. It leaves the service, though where to can't be read. */
  leaves(
    call: ts.CallExpression,
    network: ReadonlySet<string>,
  ): { touch: 'requests' | 'publishes'; name: string; method?: string } | undefined {
    const expr = unwrap(call.expression);
    const member = identifier(expr) ?? '';
    const receiver = ts.isPropertyAccessExpression(expr) ? expr.expression : undefined;
    const from = this.packageOf(expr);
    if (from && BROKERS.test(from))
      return receiver && SENDS.test(member) ? { touch: 'publishes', name: from } : undefined;
    const typed = receiver && this.typeName(receiver);
    const named = [typed, from].find((name) => name !== undefined && network.has(name));
    if (!named && !(from && NETWORK.test(from))) return;
    if (CONFIGURES.test(member) || (!receiver && !named && !from)) return;
    return {
      touch: 'requests',
      name: named ?? from ?? 'network',
      ...(VERBS.test(member) && { method: member.toUpperCase() }),
    };
  }

  private typeName(expr: ts.Expression): string | undefined {
    const value = unwrap(expr);
    const at = this.declaration(ts.isPropertyAccessExpression(value) ? value.name : value);
    const type = at && 'type' in at ? (at as { type?: ts.TypeNode }).type : undefined;
    if (type && ts.isTypeReferenceNode(type)) return identifier(type.typeName);
    return this.checker.getTypeAtLocation(value).getSymbol()?.name;
  }

  /** The project classes that implement an interface or extend an abstract class. */
  private readonly answers = new Map<ts.Node, ts.ClassLikeDeclaration[]>();
  register(cls: ts.ClassLikeDeclaration): void {
    for (const type of (cls.heritageClauses ?? []).flatMap((clause) => [...clause.types])) {
      const base = this.declaration(type.expression);
      if (base) this.answers.set(base, [...(this.answers.get(base) ?? []), cls]);
    }
  }
  /** Classes behind a call on an interface or an abstract method, when nothing binds it. */
  implementations(call: ts.CallExpression | ts.NewExpression): ts.ClassLikeDeclaration[] {
    const target = this.checker.getResolvedSignature(call)?.declaration;
    if (!target || !this.own(target)) return [];
    const open = ts.isMethodSignature(target) || (ts.isMethodDeclaration(target) && !target.body);
    if (!open) return [];
    const found = new Set<ts.ClassLikeDeclaration>();
    const visit = (at: ts.Node): void => {
      for (const cls of this.answers.get(at) ?? []) {
        if (found.has(cls)) continue;
        found.add(cls);
        visit(cls);
      }
    };
    visit(target.parent);
    return [...found];
  }

  /**
   * Every function a constant may hold: `const makeId = bun ? () => a() : () => b()`, or a table
   * of functions such as `const HANDLERS = { a: () => ..., b: () => ... }` read as `HANDLERS[key]`.
   */
  candidates(source: ts.Expression): Inline[] | undefined {
    const callee = unwrap(source);
    const table =
      ts.isElementAccessExpression(callee) ||
      (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression));
    const held = this.declaration(table ? callee.expression : callee);
    if (!held || !ts.isVariableDeclaration(held) || !held.initializer || !this.own(held)) return;
    const start = unwrap(held.initializer);
    const found: Inline[] = [];
    if (table) {
      if (!ts.isObjectLiteralExpression(start)) return;
      for (const entry of start.properties) {
        const value = ts.isPropertyAssignment(entry) ? unwrap(entry.initializer) : undefined;
        if (!isInline(value)) return;
        found.push(value);
      }
      return found.length ? found : undefined;
    }
    let known = true;
    const visit = (node: ts.Expression): void => {
      const expr = unwrap(node);
      if (ts.isConditionalExpression(expr)) {
        visit(expr.whenTrue);
        visit(expr.whenFalse);
      } else if (
        ts.isBinaryExpression(expr) &&
        (expr.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
          expr.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken)
      ) {
        visit(expr.left);
        visit(expr.right);
      } else if (isInline(expr)) found.push(expr);
      else if (!this.packageOf(expr)) known = false;
    };
    if (isInline(start)) return;
    visit(start);
    return known && found.length ? found : undefined;
  }
}
