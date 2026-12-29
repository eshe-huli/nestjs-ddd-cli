import { posix } from 'node:path';
import type { ImpactEdge, ImpactGraph, ImpactNode } from './model';

type Direction = 'up' | 'down';

function ambiguous(ids: string[]): never {
  const examples = ids.sort().slice(0, 8).join(', ');
  const remaining = ids.length > 8 ? ` and ${ids.length - 8} more` : '';
  throw new Error(
    `Ambiguous impact selector. Use a full ID. Matches include ${examples}${remaining}.`,
  );
}

/** A module is one selector even though it can have many entry points. */
function selectModule(nodes: ImpactNode[], name: string, service?: string): ImpactNode[] {
  const needle = name.trim().toLowerCase();
  if (!needle) return [];
  const candidates = nodes.filter(
    (node) =>
      (service === undefined || node.service === service) &&
      node.module?.toLowerCase().includes(needle) === true,
  );
  const exact = candidates.filter((node) => node.module?.toLowerCase() === needle);
  const matches = exact.length ? exact : candidates;
  const groups = new Set(matches.map((node) => `${node.service}:module:${node.module ?? ''}`));
  if (groups.size > 1) ambiguous([...groups]);
  return matches;
}

/** Prefer full IDs and exact names over fragments. Never silently choose between namesakes. */
export function selectNodes(graph: ImpactGraph, subject: string): ImpactNode[] {
  const query = subject.trim();
  if (!query) return [];
  const byId = graph.nodes.find((node) => node.id === query);
  if (byId !== undefined) return [byId];
  const module = /^(?:([^:]+):)?module:(.*)$/i.exec(query);
  if (module) return selectModule(graph.nodes, module[2] ?? '', module[1]);

  const separator = query.indexOf(':');
  const prefix = query.slice(0, separator).toLowerCase();
  const qualified = separator > 0 && graph.nodes.some((node) => node.kind === prefix);
  const name = qualified ? query.slice(separator + 1).trim() : query;
  if (!name) return [];
  const nodes = qualified ? graph.nodes.filter((node) => node.kind === prefix) : graph.nodes;
  const needle = name.toLowerCase();
  const id = query.toLowerCase();
  let matches = nodes.filter((node) => node.name === name);
  if (!matches.length) matches = nodes.filter((node) => node.name.toLowerCase() === needle);
  if (!matches.length) matches = nodes.filter((node) => node.name.toLowerCase().includes(needle));
  if (!matches.length) matches = nodes.filter((node) => node.id.toLowerCase().includes(id));
  if (matches.length > 1) ambiguous(matches.map((node) => node.id));
  return matches;
}

function indexEdges(edges: ImpactEdge[], direction: Direction): Map<string, ImpactEdge[]> {
  const index = new Map<string, ImpactEdge[]>();
  for (const edge of edges) {
    const key = direction === 'up' ? edge.to : edge.from;
    const neighbors = index.get(key);
    if (neighbors) neighbors.push(edge);
    else index.set(key, [edge]);
  }
  return index;
}

/** Multi-source BFS. Keep the first predecessor for shortest paths and visit each edge once. */
function walk(
  edges: ImpactEdge[],
  roots: string[],
  direction: Direction,
  depth = Infinity,
  traversed?: Set<ImpactEdge>,
): Map<string, ImpactEdge | undefined> {
  const index = indexEdges(edges, direction);
  const previous = new Map<string, ImpactEdge | undefined>();
  for (const id of roots) previous.set(id, undefined);
  let frontier = [...previous.keys()];
  for (let step = 0; frontier.length && step < depth; step++) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const edge of index.get(id) ?? []) {
        traversed?.add(edge);
        const target = direction === 'up' ? edge.from : edge.to;
        if (previous.has(target)) continue;
        previous.set(target, edge);
        next.push(target);
      }
    }
    frontier = next;
  }
  return previous;
}

function dependencies(graph: ImpactGraph): ImpactEdge[] {
  return graph.edges.filter((edge) => edge.kind !== 'imports');
}

export function sliceGraph(
  graph: ImpactGraph,
  roots: string[],
  direction: Direction | 'both',
  depth?: number,
): ImpactGraph {
  if (depth !== undefined && (!Number.isSafeInteger(depth) || depth < 0)) {
    throw new Error('Impact depth must be a non-negative integer.');
  }
  const edges = dependencies(graph);
  const selected = new Set<string>();
  const traversed = new Set<ImpactEdge>();
  // Two independent walks prevent a caller's unrelated dependencies becoming descendants.
  for (const way of ['up', 'down'] as const) {
    if (direction !== 'both' && direction !== way) continue;
    for (const id of walk(edges, roots, way, depth, traversed).keys()) selected.add(id);
  }
  return keepLinks(
    graph,
    selected,
    edges.filter((edge) => traversed.has(edge)),
  );
}

/** Part of a graph. A function keeps its order of steps only with all of its links. */
export function keepLinks(graph: ImpactGraph, ids: Set<string>, edges: ImpactEdge[]): ImpactGraph {
  const { flows, ...rest } = graph;
  const partial = new Set<string>();
  const kept = new Set(edges);
  for (const edge of graph.edges) if (!kept.has(edge)) partial.add(edge.from);
  return {
    ...rest,
    nodes: graph.nodes.filter((node) => ids.has(node.id)),
    edges,
    unresolved: graph.unresolved.filter((item) => ids.has(item.from)),
    ...(flows && {
      flows: Object.fromEntries(
        Object.entries(flows).filter(([id]) => ids.has(id) && !partial.has(id)),
      ),
    }),
  };
}

/** An empty path means the endpoints overlap. No path is distinct from zero hops. */
export function findPath(
  graph: ImpactGraph,
  from: string[],
  to: string[],
): ImpactEdge[] | undefined {
  const endpoints = new Set(graph.nodes.map((node) => node.id));
  const roots = from.filter((id) => endpoints.has(id));
  const targets = new Set(to.filter((id) => endpoints.has(id)));
  if (!roots.length || !targets.size) return undefined;
  const previous = walk(dependencies(graph), roots, 'down');
  for (const id of previous.keys()) {
    if (!targets.has(id)) continue;
    const path: ImpactEdge[] = [];
    for (let edge = previous.get(id); edge !== undefined; edge = previous.get(edge.from)) {
      path.push(edge);
    }
    return path.reverse();
  }
  return undefined;
}

const entryKinds = new Set<ImpactNode['kind']>([
  'route',
  'consumer',
  'job',
  'command',
  'query',
  'event',
  'test',
  'file',
]);
const entryRoles = new Set([
  'handler',
  'controller',
  'guard',
  'pipe',
  'interceptor',
  'job',
  'consumer',
  'lifecycle',
]);

/** Candidates only. Dynamic callers, reflection and external consumers can be invisible to the reader. */
export function deadCode(graph: ImpactGraph): ImpactNode[] {
  const roots = graph.nodes.filter(
    (node) =>
      entryKinds.has(node.kind) ||
      entryRoles.has(node.role ?? '') ||
      (node.kind === 'function' && /^(?:bootstrap|main|(?:.*\.)?constructor)$/.test(node.name)),
  );
  const reachable = walk(
    dependencies(graph),
    roots.map((node) => node.id),
    'down',
  );
  return graph.nodes.filter((node) => node.kind === 'function' && !reachable.has(node.id));
}

function relativeFile(file: string): string {
  return posix.normalize(file.replace(/\\/g, '/'));
}

/** Conservatively include transitive importers here, even if there is no call path. */
export function affectedTests(graph: ImpactGraph, files: string[]): ImpactNode[] {
  const changed = new Set(files.map(relativeFile));
  if (!changed.size) return [];
  const roots = new Set<string>();
  // A shared effect's location can be its first use. Changing that file does not change the effect.
  for (const node of graph.nodes) {
    const isFile = node.kind === 'file' || node.kind === 'test';
    if (!isFile && node.kind !== 'function') continue;
    const file = node.location?.file ?? (isFile ? node.name : undefined);
    if (file !== undefined && changed.has(relativeFile(file))) roots.add(node.id);
  }
  // A provider binding can be declared in a third file outside either endpoint.
  for (const edge of graph.edges) {
    if (changed.has(relativeFile(edge.location.file))) roots.add(edge.from);
  }
  const affected = walk(graph.edges, [...roots], 'up');
  return graph.nodes.filter((node) => node.kind === 'test' && affected.has(node.id));
}
