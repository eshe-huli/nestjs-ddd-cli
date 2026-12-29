import ts from 'typescript';
import {
  ImpactGraph,
  ImpactNode,
  ImpactEdge,
  FlowStep,
  NodeKind,
  Evidence,
  Relation,
  SCHEMA,
} from '../model';
import { Project } from './project';
import { declarations, identifier, symbolAt } from './source';

export type Frames = NonNullable<ImpactEdge['frames']>;
export type Callable = ts.FunctionLikeDeclaration & { body: ts.ConciseBody };
export function isCallable(node: ts.Node): node is Callable {
  return ts.isFunctionLike(node) && 'body' in node && node.body !== undefined;
}
export function isTestFile(file: string) {
  return /(?:^|\/)(?:__tests__|tests?|spec)\/|[.-](?:spec|test)\.[mc]?tsx?$/i.test(file);
}

function enclosingClass(node: ts.Node) {
  return ts.findAncestor(node, ts.isClassLike);
}
function callableName(node: Callable): string | undefined {
  if (ts.isConstructorDeclaration(node)) return 'constructor';
  if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
    const p = node.parent;
    if (ts.isVariableDeclaration(p) || ts.isPropertyDeclaration(p) || ts.isPropertyAssignment(p)) {
      return identifier(p.name);
    }
    if (ts.isExportAssignment(p)) return 'default';
    return;
  }
  return identifier(node.name) ?? (ts.isFunctionDeclaration(node) ? 'default' : undefined);
}

export class Graph {
  readonly checker: ts.TypeChecker;
  readonly nodes = new Map<string, ImpactNode>();
  readonly edges: ImpactEdge[] = [];
  readonly unresolved: ImpactGraph['unresolved'] = [];
  readonly functions = new Map<ts.Node, ImpactNode>();
  readonly getters = new Set<string>();
  private readonly orders = new Map<string, number>();
  private readonly duplicates = new Map<string, number>();
  private readonly seen = new Set<string>();
  private readonly numbers = new Map<string, number>();
  readonly flows = new Map<string, FlowStep[]>();
  private links: { from: string; order: number }[] | undefined;
  private readonly fileNodes = new Map<ts.SourceFile, ImpactNode>();

  constructor(readonly project: Project) {
    this.checker = project.program.getTypeChecker();
  }

  locate(node: ts.Node) {
    const source = node.getSourceFile();
    return {
      file: this.project.relative(source.fileName),
      line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
    };
  }

  /** Keep the qualified name readable; disambiguate like-named declarations
   * by file, without tying graph identity to line or byte offsets. */
  distinct(kind: NodeKind, name: string, at: ts.Node): string {
    const prefix = this.project.service + ':' + kind + ':';
    if (!this.nodes.has(prefix + name)) return name;
    const scoped = name + '@' + this.locate(at).file;
    const count = (this.duplicates.get(prefix + scoped) ?? 0) + 1;
    this.duplicates.set(prefix + scoped, count);
    return count === 1 ? scoped : scoped + '#' + count;
  }

  node(
    kind: NodeKind,
    name: string,
    at: ts.Node,
    extra: Partial<ImpactNode> = {},
    key = name,
  ): ImpactNode {
    const { service } = this.project;
    const id = service + ':' + kind + ':' + key;
    const existing = this.nodes.get(id);
    if (existing) return existing;
    const node = { id, kind, name, service, location: this.locate(at), ...extra };
    this.nodes.set(id, node);
    return node;
  }

  file(source: ts.SourceFile) {
    let found = this.fileNodes.get(source);
    if (!found) {
      const name = this.project.relative(source.fileName);
      found = this.node(isTestFile(name) ? 'test' : 'file', name, source, {
        module: this.project.moduleFor(source.fileName),
      });
      this.fileNodes.set(source, found);
    }
    return found;
  }

  callable(declaration: Callable) {
    const name = callableName(declaration);
    if (!name) return;
    const parent = enclosingClass(declaration);
    const className = parent?.name?.text;
    const qualified = className ? className + '.' + name : name;
    const key = this.distinct('function', qualified, declaration);
    const node = this.node(
      'function',
      qualified,
      declaration,
      {
        className,
        module: this.project.moduleFor(declaration.getSourceFile().fileName),
      },
      key,
    );
    const gap = (at: ts.Node, reason: string) => this.unknown(node, at, reason);
    const decorated = ts.isPropertyDeclaration(declaration.parent)
      ? declaration.parent
      : declaration;
    const declared = {
      ...(parent &&
        !ts.isConstructorDeclaration(declaration) &&
        declarations(this.checker, parent, gap)),
      ...declarations(this.checker, decorated, gap),
    };
    if (Object.keys(declared).length) node.declared = declared;
    this.functions.set(declaration, node);
    if (ts.isGetAccessor(declaration)) this.getters.add(identifier(declaration.name) ?? '');
    if (ts.isArrowFunction(declaration) || ts.isFunctionExpression(declaration)) {
      this.functions.set(declaration.parent, node);
    }
    return node;
  }

  lookup(expr: ts.Node): ImpactNode | undefined {
    const symbol = symbolAt(this.checker, expr);
    for (const declaration of symbol?.declarations ?? []) {
      const target = this.functions.get(declaration);
      if (target) return target;
      if (ts.isClassLike(declaration)) return this.method(declaration, 'constructor');
    }
    return this.functions.get(expr);
  }

  method(declaration: ts.ClassLikeDeclaration, name: string): ImpactNode | undefined {
    for (const member of declaration.members) {
      if (
        (ts.isConstructorDeclaration(member) ? 'constructor' : identifier(member.name)) === name
      ) {
        const found = this.functions.get(member);
        if (found) return found;
      }
    }
    const symbol = declaration.name && symbolAt(this.checker, declaration.name);
    const inherited =
      symbol && this.checker.getDeclaredTypeOfSymbol(symbol).getProperty(name)?.valueDeclaration;
    return inherited && this.functions.get(inherited);
  }

  edge(
    from: ImpactNode,
    to: ImpactNode,
    kind: Relation,
    evidence: Evidence,
    at: ts.Node,
    frames: Frames = [],
    async = false,
  ) {
    const location = this.locate(at);
    const identity = [from.id, to.id, kind, location.file, at.pos, at.end].join('\0');
    const known = this.numbers.get(identity);
    if (known !== undefined) {
      this.links?.push({ from: from.id, order: known });
      return;
    }
    const order = (this.orders.get(from.id) ?? 0) + 1;
    this.numbers.set(identity, order);
    this.links?.push({ from: from.id, order });
    this.orders.set(from.id, order);
    this.edges.push({
      from: from.id,
      to: to.id,
      kind,
      evidence,
      location,
      order,
      ...(frames.length && { frames }),
      ...((async || frames.some((frame) => frame.kind === 'par')) && { async: true }),
    });
  }

  /** The order number of the newest link of a function. */
  last(from: ImpactNode): number {
    return this.orders.get(from.id) ?? 0;
  }

  /** The order numbers of the links that `from` gains, or already had, while `work` runs. */
  linked(from: ImpactNode, work: () => void): number[] {
    const outer = this.links;
    const mine: { from: string; order: number }[] = [];
    this.links = mine;
    try {
      work();
    } finally {
      this.links = outer;
    }
    outer?.push(...mine);
    return [...new Set(mine.filter((link) => link.from === from.id).map((link) => link.order))];
  }

  unknown(from: ImpactNode, at: ts.Node, reason: string) {
    const location = this.locate(at);
    const key = [from.id, location.file, location.line, reason].join('\0');
    if (this.seen.has(key)) return;
    this.seen.add(key);
    this.unresolved.push({ from: from.id, ...location, reason });
  }
  result(): ImpactGraph {
    const { service, limits, order } = this.project;
    return {
      schema: SCHEMA,
      services: [service],
      nodes: [...this.nodes.values()],
      edges: this.edges,
      unresolved: this.unresolved,
      ...(Object.keys(limits).length && { limits: { [service]: limits } }),
      flows: Object.fromEntries([...this.flows].filter(([, steps]) => steps.length)),
      ...(Object.keys(order).length && { order: { [service]: order } }),
    };
  }
}
