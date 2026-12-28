import type { ImpactEdge, ImpactGraph, ImpactNode, Location, NodeKind, Unresolved } from './model';

export interface Finding {
  severity: 'error' | 'warning' | 'unknown';
  message: string;
  node: string;
  location?: Location;
  path?: ImpactEdge[];
}

const effects = new Set<NodeKind>(['table', 'topic', 'http', 'event', 'env', 'clock', 'random']);

function definite(edge: ImpactEdge): boolean {
  return edge.evidence === 'direct' || edge.evidence === 'bound' || edge.evidence === 'observed';
}

function bySource<T extends { from: string }>(items: T[]): Map<string, T[]> {
  const index = new Map<string, T[]>();
  for (const item of items) {
    const list = index.get(item.from);
    if (list) list.push(item);
    else index.set(item.from, [item]);
  }
  return index;
}

/** A missing annotation makes no claim, unlike an explicitly empty annotation. */
export function uncoveredNodes(graph: ImpactGraph): ImpactNode[] {
  return graph.nodes.filter(
    (node) =>
      node.kind === 'function' &&
      node.declared?.needs === undefined &&
      node.declared?.reaches === undefined,
  );
}

interface Step {
  root: ImpactNode;
  node: ImpactNode;
  parent?: Step;
  edge?: ImpactEdge;
}

function pathTo(step: Step): ImpactEdge[] {
  const path: ImpactEdge[] = [];
  for (let cursor: Step | undefined = step; cursor?.edge; cursor = cursor.parent) {
    path.push(cursor.edge);
  }
  return path.reverse();
}

function effectNames(node: ImpactNode): string[] {
  const names = [node.kind + ':' + node.name];
  if (node.kind === 'clock' || node.kind === 'random') names.push(node.kind);
  if (node.kind === 'http' && node.name.includes(' ')) {
    names.push('http:' + node.name.slice(node.name.indexOf(' ') + 1));
  }
  return names;
}

interface Index {
  nodes: Map<string, ImpactNode>;
  edges: Map<string, ImpactEdge[]>;
  unresolved: Map<string, Unresolved[]>;
}

type Contract = '@Needs' | '@Reaches' | `Module ${string} limit`;

type EvidencePath =
  | { step: Step; edge: ImpactEdge; certain: boolean }
  | { step: Step; reason: string; at?: Location };

// Complete certain paths first, so a heuristic shortcut cannot hide a longer,
// fully bound path. A module's functions share one traversal and visited set.
function* evidencePaths(
  index: Index,
  roots: ImpactNode[],
  direct: boolean,
): Generator<EvidencePath> {
  const visited = new Set<string>();
  const proven: Step[] = roots.map((node) => ({ root: node, node }));
  const uncertain: Step[] = [];
  let ambiguous: Step | undefined;
  let uncertainResult = false;
  for (const queue of [proven, uncertain]) {
    const certain = queue === proven;
    for (const step of queue) {
      const { node, root, edge } = step;
      const terminal = direct ? node.kind === 'port' : effects.has(node.kind);
      // A read and a write of the same table need separate witnesses.
      const id = terminal ? edge?.kind + ':' + (direct ? node.name : node.id) : node.id;
      if (visited.has(id)) continue;
      visited.add(id);
      if (!certain) ambiguous ??= step;
      if (edge && terminal) {
        if (!certain) uncertainResult = true;
        yield { step, edge, certain };
        continue;
      }
      const gaps = index.unresolved.get(node.id) ?? [];
      for (const gap of gaps) {
        yield { step, reason: gap.reason, at: { file: gap.file, line: gap.line } };
      }
      const outgoing = index.edges.get(node.id) ?? [];
      if (node.kind === 'port' && !gaps.length && !outgoing.some((link) => link.kind === 'binds')) {
        yield { step, reason: 'No resolved binding for ' + node.name };
      }
      for (const link of outgoing) {
        if (direct && link.kind !== 'needs') continue;
        const next = index.nodes.get(link.to);
        if (!next) {
          yield { step, reason: 'Unresolved ' + link.kind + ' target', at: link.location };
          continue;
        }
        if (next.service !== root.service || next.kind === 'test' || next.kind === 'file') continue;
        const target = certain && definite(link) ? proven : uncertain;
        target.push({ root, node: next, edge: link, parent: step });
      }
    }
  }
  if (ambiguous && !uncertainResult)
    yield { step: ambiguous, reason: 'Uncertain path to ' + ambiguous.node.name };
}

function checkContract(
  index: Index,
  roots: ImpactNode[],
  contract: Contract,
  allowed: Set<string>,
  findings: Finding[],
) {
  const origin = roots[0];
  if (!origin) return;
  const direct = contract === '@Needs';
  const moduleLimit = contract !== '@Reaches' && !direct;
  const partial =
    !moduleLimit && index.unresolved.get(origin.id)?.some((item) => item.reason.includes(contract));
  const used = new Set<string>();
  let incomplete = false;
  function unknown(
    step: Step,
    reason: string,
    location = step.edge?.location ?? step.node.location,
  ) {
    incomplete = true;
    findings.push({
      severity: 'unknown',
      node: step.root.id,
      message: `${contract} could not be checked. ${reason}`,
      location,
      path: pathTo(step),
    });
  }

  for (const result of evidencePaths(index, roots, direct)) {
    const { step } = result;
    const { node, root } = step;
    if ('reason' in result) {
      // Another method's incomplete declaration does not change its implementation.
      const declaration = result.reason.includes('@Needs') || result.reason.includes('@Reaches');
      if (declaration && (node !== root || moduleLimit || !result.reason.includes(contract)))
        continue;
      unknown(step, result.reason, result.at);
      continue;
    }
    const names = direct ? [node.name] : effectNames(node);
    const matches = names.filter((name) => allowed.has(name));
    matches.forEach((name) => used.add(name));
    const description = direct ? 'port ' + node.name : names[0] + ' (' + result.edge.kind + ')';
    if (!result.certain || (partial && !matches.length)) {
      unknown(step, 'Unconfirmed ' + description);
    } else if (!matches.length) {
      findings.push({
        severity: 'error',
        node: root.id,
        location: result.edge.location,
        message: contract + (moduleLimit ? ' does not allow ' : ' does not declare ') + description,
        path: pathTo(step),
      });
    }
  }

  // A module's ceiling can include capabilities that no function currently uses.
  if (moduleLimit || incomplete) return;
  for (const name of allowed) {
    if (!used.has(name))
      findings.push({
        severity: 'warning',
        node: origin.id,
        location: origin.location,
        message: contract + ' declares unused ' + name,
      });
  }
}

/** Strictness controls the caller's exit status, never the certainty of a finding. */
export function checkGraph(graph: ImpactGraph, _options?: { strict?: boolean }): Finding[] {
  const findings: Finding[] = [];
  const index: Index = {
    nodes: new Map(graph.nodes.map((node) => [node.id, node])),
    edges: bySource(
      graph.edges.filter(
        (edge) => edge.kind !== 'imports' && edge.kind !== 'tests' && edge.evidence !== 'declared',
      ),
    ),
    unresolved: bySource(graph.unresolved),
  };
  const groups = new Map<string, { module: string; allowed: Set<string>; roots: ImpactNode[] }>();
  for (const node of graph.nodes) {
    if (node.declared?.needs)
      checkContract(index, [node], '@Needs', new Set(node.declared.needs), findings);
    if (node.declared?.reaches)
      checkContract(index, [node], '@Reaches', new Set(node.declared.reaches), findings);
    // Module-level expressions and field initializers belong to the source file.
    if (node.kind !== 'function' && node.kind !== 'file') continue;
    if (node.role === 'domain' || /(?:^|\/)domain\//.test(node.location?.file ?? '')) {
      for (const edge of index.edges.get(node.id) ?? []) {
        const effect = index.nodes.get(edge.to);
        if (effect?.kind !== 'clock' && effect?.kind !== 'random') continue;
        findings.push({
          severity: definite(edge) ? 'warning' : 'unknown',
          node: node.id,
          message:
            'Domain code uses ambient ' +
            effect.kind +
            ' (' +
            effect.name +
            '). Inject a port instead.',
          location: edge.location,
          path: [edge],
        });
      }
    }

    const limits = node.module && graph.limits?.[node.service]?.[node.module];
    if (!node.module || !Array.isArray(limits)) continue;
    const key = node.service + '\0' + node.module;
    let group = groups.get(key);
    if (!group) {
      group = { module: node.module, allowed: new Set(limits), roots: [] };
      groups.set(key, group);
    }
    group.roots.push(node);
  }
  for (const group of groups.values()) {
    checkContract(index, group.roots, `Module ${group.module} limit`, group.allowed, findings);
  }
  return findings;
}
