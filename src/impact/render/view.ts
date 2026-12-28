import { clean } from './labels';
import type {
  ImpactEdge,
  ImpactGraph,
  ImpactNode,
  Level,
  Location,
  RenderFormat,
  TraceCall,
} from '../model';
import { resolver } from '../trace';
import { calls } from './sequence';

export interface RenderOptions {
  format: RenderFormat;
  level: Level;
  root?: string;
  sequence?: boolean;
  full?: boolean;
  observed?: TraceCall[];
}

export interface Vertex {
  key: string;
  id?: string;
  name: string;
  kind: string;
  scope: string;
  location?: Location;
  members: number;
}

export type Link = Pick<ImpactEdge, 'kind' | 'evidence' | 'async'> & {
  from: string;
  to: string;
  location?: Location;
  count: number;
  detail?: string;
};

export type Frame = NonNullable<ImpactEdge['frames']>[number] | { kind: 'trace'; label: string };
export type Step =
  | { type: 'message'; link: Link }
  | { type: 'begin' | 'next' | 'end'; frame: Frame };

export interface View {
  level: Level;
  nodes: Vertex[];
  edges: Link[];
  root?: string;
  steps?: Step[];
  notes: string[];
}

function identity(node: ImpactNode, level: Level) {
  const { id, name, kind, className, module, service, location } = node;
  if (level === 'service') return { id: service, name: service, kind: 'service', scope: '' };
  if (
    level === 'module' &&
    (module || ['file', 'test', 'function', 'port', 'route', 'consumer', 'job'].includes(kind))
  ) {
    return {
      id: JSON.stringify([service, module]),
      name: module ?? '(root)',
      kind: 'module',
      scope: service,
    };
  }
  const scope = [service, module].filter(Boolean).join(' / ');
  if (level === 'class' && className && kind === 'function') {
    return {
      id: JSON.stringify([service, module, location?.file, className]),
      name: className,
      kind: 'class',
      scope,
    };
  }
  return { id, name, kind, scope };
}

// All diagram identifiers are synthetic. Source names only ever appear as escaped labels.
function project(graph: ImpactGraph, options: RenderOptions) {
  const vertices = new Map<string, Vertex>();
  const byId = new Map<string, Vertex>();
  const names = new Map<string, string>();
  function add(node: ImpactNode) {
    const group = identity(node, options.level);
    let vertex = vertices.get(group.id);
    if (!vertex) {
      vertex = {
        key: 'n' + vertices.size,
        id: group.id === node.id ? clean(node.id) : undefined,
        name: clean(group.name),
        scope: clean(group.scope),
        kind: group.kind,
        location: node.location,
        members: 0,
      };
      vertices.set(group.id, vertex);
    }
    vertex.members++;
    byId.set(node.id, vertex);
    names.set(node.id, clean(node.name));
    return vertex;
  }
  for (const node of graph.nodes) add(node);
  function vertex(id: string) {
    const node = byId.get(id);
    if (!node) throw new Error('An impact reference was not found in the selected graph.');
    return node;
  }
  const link = (edge: Omit<ImpactEdge, 'location'> & { location?: Location }): Link => {
    const from = vertex(edge.from);
    const to = vertex(edge.to);
    return {
      from: from.key,
      to: to.key,
      kind: edge.kind,
      evidence: edge.evidence,
      async: edge.async,
      location: edge.location,
      count: 1,
      detail: options.sequence && names.get(edge.to) !== to.name ? names.get(edge.to) : undefined,
    };
  };
  return { vertex, link, nodes: () => [...vertices.values()] };
}

function network(graph: ImpactGraph, model: ReturnType<typeof project>, options: RenderOptions) {
  const edges: Link[] = [];
  const groups = new Map<string, Link>();
  function include(link: Link) {
    if (options.level === 'function') {
      edges.push(link);
      return;
    }
    const key = [link.from, link.to, link.kind, link.evidence, !!link.async].join('/');
    const previous = groups.get(key);
    if (previous) previous.count++;
    else {
      groups.set(key, link);
      edges.push(link);
    }
  }
  for (const edge of graph.edges) include(model.link(edge));
  for (const { from, to } of options.observed ?? [])
    include(model.link({ from, to, kind: 'calls', evidence: 'observed' }));
  return edges;
}

// Expand both ways around the selected node before filling spare room with other components.
function bounded(nodes: Vertex[], edges: Link[], root?: string) {
  const adjacency = new Map<string, Link[]>();
  for (const edge of edges) {
    for (const key of [edge.from, edge.to]) {
      if (!adjacency.has(key)) adjacency.set(key, []);
      adjacency.get(key)!.push(edge);
    }
  }
  const chosen = new Set<string>();
  const shown = new Set<Link>();
  function visit(start: string) {
    const queue = new Set([start]);
    for (const key of queue) {
      if (chosen.size >= 80 || shown.size >= 160) break;
      chosen.add(key);
      for (const edge of adjacency.get(key) ?? []) {
        if (shown.size >= 160) break;
        const other = edge.from === key ? edge.to : edge.from;
        if (!chosen.has(other)) {
          if (chosen.size >= 80) continue;
          chosen.add(other);
          queue.add(other);
        }
        shown.add(edge);
      }
    }
  }
  if (root) visit(root);
  // Prefer connected components to isolated declarations when the view is capped.
  for (const key of adjacency.keys()) {
    if (chosen.size >= 80 || shown.size >= 160) break;
    if (!chosen.has(key)) visit(key);
  }
  for (const node of nodes) {
    if (chosen.size >= 80 || shown.size >= 160) break;
    if (!chosen.has(node.key)) visit(node.key);
  }
  return { nodes: nodes.filter((node) => chosen.has(node.key)), edges: [...shown] };
}

export function view(graph: ImpactGraph, options: RenderOptions): View {
  const notes: string[] = [];
  if (options.observed) {
    const resolve = resolver(graph.nodes);
    const observed = options.observed.flatMap((call) => {
      const from = resolve(call.from);
      const to = resolve(call.to);
      return from && to ? [{ from, to, trace: call.trace, invocation: call.invocation }] : [];
    });
    const unmatched = options.observed.length - observed.length;
    if (unmatched)
      notes.push(
        `${unmatched} observed call${unmatched === 1 ? '' : 's'} omitted because endpoints were unknown or ambiguous.`,
      );
    options = { ...options, observed };
  }
  const model = project(graph, options);
  const root = options.root ? model.vertex(options.root).key : undefined;
  const level = options.level;
  if (graph.unresolved.length)
    notes.push(
      `${graph.unresolved.length} unresolved reference${graph.unresolved.length === 1 ? '' : 's'}. See text or JSON for locations.`,
    );
  if (options.sequence) {
    const { steps, truncated, excluded } = calls(graph, options, model.link);
    const edges = steps.flatMap((step) => (step.type === 'message' ? [step.link] : []));
    const keys = new Set(edges.flatMap((edge) => [edge.from, edge.to]));
    if (root) keys.add(root);
    const nodes = model.nodes().filter((node) => keys.has(node.key));
    const order = new Map([...keys].map((key, i) => [key, i]));
    nodes.sort((a, b) => order.get(a.key)! - order.get(b.key)!);
    if (truncated) notes.push(`Showing first ${edges.length} calls. Use --full for all calls.`);
    if (excluded)
      notes.push(
        `${excluded} import or test edge${excluded === 1 ? '' : 's'} excluded from the call sequence.`,
      );
    notes.push(
      options.observed
        ? 'Observed calls in trace order.'
        : 'Possible paths in source order. Each body expands once.',
    );
    return { level, nodes, edges, steps, root, notes };
  }
  const edges = network(graph, model, options);
  const nodes = model.nodes();
  if (!options.full && (nodes.length > 80 || edges.length > 160)) {
    const subset = bounded(nodes, edges, root);
    notes.push(
      `Showing ${subset.nodes.length}/${nodes.length} nodes and ${subset.edges.length}/${edges.length} links. Use --full for all.`,
    );
    return { ...subset, root, level, notes };
  }
  return { level, nodes, edges, root, notes };
}
