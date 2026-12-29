import { closeSync, constants, fstatSync, openSync, readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import {
  Evidence,
  FlowStep,
  ImpactEdge,
  ImpactGraph,
  ImpactNode,
  Location,
  NodeKind,
  OrderSettings,
  Relation,
  SCHEMA,
  Unresolved,
} from './model';
import { isOrderSettings } from './settings';

const kinds = new Set<NodeKind>([
  'function',
  'route',
  'consumer',
  'job',
  'port',
  'table',
  'topic',
  'event',
  'http',
  'clock',
  'random',
  'env',
  'test',
  'file',
  'command',
  'query',
]);
const relations = new Set<Relation>([
  'calls',
  'needs',
  'binds',
  'enters',
  'dispatches',
  'handles',
  'consumes',
  'reads',
  'writes',
  'publishes',
  'requests',
  'imports',
  'tests',
]);
const evidence = new Set<Evidence>([
  'direct',
  'bound',
  'matched',
  'inferred',
  'possible',
  'declared',
  'observed',
]);
const frames = new Set<NonNullable<ImpactEdge['frames']>[number]['kind']>([
  'opt',
  'alt',
  'loop',
  'par',
  'transaction',
  'afterCommit',
  'break',
]);

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function fields(value: unknown, names: string[]): boolean {
  return record(value) && Object.keys(value).every((key) => names.includes(key));
}

function text(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim() && !/[\u0000-\u001f\u007f]/.test(value);
}

function strings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(text);
}

function relative(file: string): boolean {
  return (
    text(file) &&
    !/^[a-z][\w+.-]*:/i.test(file) &&
    !file.includes('\\') &&
    file.split('/').every((part) => part && part !== '.' && part !== '..')
  );
}

function position(value: Location) {
  return relative(value.file) && Number.isSafeInteger(value.line) && value.line > 0;
}

function location(value: Location) {
  return fields(value, ['file', 'line']) && position(value);
}

function validNode(node: ImpactNode, services: Set<string>) {
  if (
    !fields(node, [
      'id',
      'name',
      'service',
      'kind',
      'module',
      'className',
      'role',
      'location',
      'declared',
    ]) ||
    !services.has(node.service) ||
    !kinds.has(node.kind) ||
    !text(node.id) ||
    !text(node.name)
  )
    return false;
  const prefix = node.service + ':' + node.kind + ':';
  return (
    node.id.startsWith(prefix) &&
    node.id.length > prefix.length &&
    ((node.kind !== 'file' && node.kind !== 'test') || relative(node.name)) &&
    [node.className, node.module, node.role].every((value) => value === undefined || text(value)) &&
    (node.location === undefined || location(node.location)) &&
    (node.declared === undefined ||
      (fields(node.declared, ['needs', 'reaches']) && Object.values(node.declared).every(strings)))
  );
}

function validEdge(edge: ImpactEdge, ids: Set<string>) {
  return (
    fields(edge, ['from', 'to', 'kind', 'evidence', 'location', 'order', 'frames', 'async']) &&
    ids.has(edge.from) &&
    ids.has(edge.to) &&
    relations.has(edge.kind) &&
    evidence.has(edge.evidence) &&
    location(edge.location) &&
    (edge.order === undefined || (Number.isSafeInteger(edge.order) && edge.order >= 0)) &&
    (edge.async === undefined || typeof edge.async === 'boolean') &&
    (edge.frames === undefined || (Array.isArray(edge.frames) && edge.frames.every(validFrame)))
  );
}

function validFrame(frame: NonNullable<ImpactEdge['frames']>[number]) {
  return fields(frame, ['kind', 'label']) && frames.has(frame.kind) && text(frame.label);
}

const whole = (value: unknown): boolean => Number.isSafeInteger(value) && (value as number) >= 0;
const touches = ['calls', 'reads', 'writes', 'requests', 'publishes'];
const optional = (value: unknown, check: (value: unknown) => boolean) =>
  value === undefined || check(value);
const only = (value: unknown) => value === undefined || value === true;

/** Steps may only name links that their own function has. */
function validSteps(steps: unknown, own: Set<number>, ids: Set<string>, depth = 0): boolean {
  const links = (value: unknown) =>
    Array.isArray(value) && value.every((order) => own.has(order as number));
  const parameter = (item: Record<string, unknown>) =>
    typeof item['of'] === 'string' && ids.has(item['of']) && whole(item['index']);
  const handed = (item: unknown) =>
    item === null ||
    (record(item) &&
      ('steps' in item
        ? fields(item, ['steps']) && validSteps(item['steps'], own, ids, depth + 1)
        : fields(item, ['of', 'index']) && parameter(item)));
  const nested = (value: unknown) => validSteps(value, own, ids, depth + 1);
  return (
    depth < 200 &&
    Array.isArray(steps) &&
    steps.every((step: unknown) => {
      if (!record(step)) return false;
      if (step['kind'] === 'use')
        return (
          fields(step, ['kind', 'links', 'args', 'hint', 'stop', 'sends', 'statement']) &&
          links(step['links']) &&
          optional(step['hint'], links) &&
          only(step['stop']) &&
          only(step['sends']) &&
          optional(step['statement'], whole) &&
          optional(step['args'], (args) => Array.isArray(args) && args.every(handed))
        );
      if (!whole(step['line'])) return false;
      switch (step['kind']) {
        case 'unsure':
          return (
            fields(step, ['kind', 'touch', 'line', 'reason', 'method', 'name']) &&
            touches.includes(step['touch'] as string) &&
            text(step['reason']) &&
            optional(step['method'], text) &&
            optional(step['name'], text)
          );
        case 'given':
          return (
            fields(step, ['kind', 'of', 'index', 'line', 'after', 'frames']) &&
            parameter(step) &&
            whole(step['after']) &&
            optional(
              step['frames'],
              (list) => Array.isArray(list) && list.every((frame) => validFrame(frame)),
            )
          );
        case 'begin':
        case 'end':
          return fields(step, ['kind', 'line']);
        case 'block':
        case 'after':
        case 'transaction':
          return fields(step, ['kind', 'line', 'steps']) && nested(step['steps']);
        case 'parallel':
          return (
            fields(step, ['kind', 'line', 'branches', 'all']) &&
            only(step['all']) &&
            Array.isArray(step['branches']) &&
            step['branches'].every(
              (branch: unknown) =>
                record(branch) && fields(branch, ['steps']) && nested(branch['steps']),
            )
          );
        case 'loop':
          return (
            fields(step, ['kind', 'line', 'label', 'steps']) &&
            text(step['label']) &&
            nested(step['steps'])
          );
        case 'choice':
          return (
            fields(step, ['kind', 'line', 'label', 'branches', 'caught']) &&
            text(step['label']) &&
            only(step['caught']) &&
            Array.isArray(step['branches']) &&
            step['branches'].every(
              (branch: unknown) =>
                record(branch) &&
                fields(branch, ['label', 'steps', 'leaves']) &&
                text(branch['label']) &&
                only(branch['leaves']) &&
                nested(branch['steps']),
            )
          );
        default:
          return false;
      }
    })
  );
}

function validFlows(graph: ImpactGraph, ids: Set<string>): boolean {
  if (!record(graph.flows)) return false;
  const own = new Map<string, Set<number>>();
  for (const { from, order } of graph.edges) {
    if (order === undefined) continue;
    const orders = own.get(from) ?? new Set<number>();
    orders.add(order);
    own.set(from, orders);
  }
  return Object.entries(graph.flows).every(
    ([id, steps]) => ids.has(id) && validSteps(steps, own.get(id) ?? new Set(), ids),
  );
}

function validate(input: unknown): asserts input is ImpactGraph {
  const graph = input as ImpactGraph;
  if (
    !fields(graph, [
      'schema',
      'services',
      'nodes',
      'edges',
      'unresolved',
      'limits',
      'flows',
      'order',
    ]) ||
    graph.schema !== SCHEMA ||
    !strings(graph.services)
  ) {
    throw new Error('Expected a ' + SCHEMA + ' graph with a list of services.');
  }
  const services = new Set(graph.services);
  if (!Array.isArray(graph.nodes) || !graph.nodes.every((node) => validNode(node, services))) {
    throw new Error(
      'Invalid impact node. Check service, qualified ID and project-relative location.',
    );
  }
  const ids = new Set(graph.nodes.map((node) => node.id));
  if (!Array.isArray(graph.edges) || !graph.edges.every((edge) => validEdge(edge, ids))) {
    throw new Error('Invalid impact edge. Check endpoints, relation, evidence and location.');
  }
  if (
    !Array.isArray(graph.unresolved) ||
    !graph.unresolved.every(
      (item) =>
        fields(item, ['from', 'reason', 'file', 'line']) &&
        ids.has(item.from) &&
        text(item.reason) &&
        position(item),
    )
  ) {
    throw new Error('Invalid unresolved reference in impact graph.');
  }
  if (
    graph.limits !== undefined &&
    (!record(graph.limits) ||
      !Object.entries(graph.limits).every(
        ([service, modules]) =>
          services.has(service) &&
          record(modules) &&
          Object.entries(modules).every(([name, limits]) => text(name) && strings(limits)),
      ))
  ) {
    throw new Error('Invalid service or module limits in impact graph.');
  }
  if (graph.flows !== undefined && !validFlows(graph, ids))
    throw new Error('Invalid order of steps in impact graph.');
  if (
    graph.order !== undefined &&
    (!record(graph.order) ||
      !Object.entries(graph.order).every(
        ([service, settings]) => services.has(service) && isOrderSettings(settings),
      ))
  )
    throw new Error('Invalid order rules in impact graph.');
}

/** Read only the supplied JSON file. No project code or graph references are resolved. */
export function readGraph(file: string): ImpactGraph {
  let content: string;
  try {
    const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      if (!fstatSync(fd).isFile()) throw new Error();
      content = readFileSync(fd, 'utf8');
    } finally {
      closeSync(fd);
    }
  } catch {
    throw new Error('Cannot read impact graph. Supply a readable regular file.');
  }
  let graph: unknown;
  try {
    graph = JSON.parse(content);
  } catch {
    throw new Error('Invalid JSON in impact graph.');
  }
  validate(graph);
  return snapshot(combine([graph]));
}

function ordered<T>(entries: Map<string, T>): T[] {
  return [...entries.keys()].sort().map((key) => entries.get(key)!);
}

function claim({ from, to, kind, evidence, async }: ImpactEdge) {
  return [from, to, kind, evidence, !!async];
}

function dependency(edge: ImpactEdge): string {
  const frames = edge.frames?.map((frame) => [frame.kind, frame.label.replace(/ @\d+(?=:|$)/, '')]);
  return JSON.stringify([...claim(edge), frames ?? []]);
}

function occurrence(edge: ImpactEdge): string {
  const frames = edge.frames?.map((frame) => [frame.kind, frame.label]);
  return JSON.stringify([
    ...claim(edge),
    frames ?? [],
    edge.location.file,
    edge.location.line,
    edge.order,
  ]);
}

// In-memory scans can have undefined optional fields omitted by a JSON round trip.
function defined(node: ImpactNode) {
  return Object.fromEntries(Object.entries(node).filter(([, value]) => value !== undefined));
}

function combine(graphs: ImpactGraph[]) {
  const services = new Set<string>();
  const nodes = new Map<string, ImpactNode>();
  const edges = new Map<string, ImpactEdge>();
  const unresolved = new Map<string, Unresolved>();
  const limits = new Map<string, Record<string, string[]>>();
  const flows = new Map<string, FlowStep[]>();
  const order = new Map<string, OrderSettings>();
  // One graph without an order of steps would read as a service that does nothing.
  const complete = graphs.every((graph) => graph.flows !== undefined);
  for (const graph of graphs) {
    if (complete)
      for (const [id, steps] of Object.entries(graph.flows ?? {})) {
        if (flows.has(id) && !isDeepStrictEqual(flows.get(id), steps))
          throw new Error('Conflicting order of steps for the same function.');
        flows.set(id, steps);
      }
    for (const [service, settings] of Object.entries(graph.order ?? {})) {
      if (order.has(service) && !isDeepStrictEqual(order.get(service), settings))
        throw new Error('Conflicting order rules for the same service.');
      order.set(service, settings);
    }
    for (const service of graph.services) services.add(service);
    for (const node of graph.nodes) {
      const existing = nodes.get(node.id);
      if (existing && !isDeepStrictEqual(defined(existing), defined(node))) {
        throw new Error(
          'Conflicting impact node definitions. Use distinct service names for separate projects.',
        );
      }
      nodes.set(node.id, node);
    }
    for (const edge of graph.edges) edges.set(occurrence(edge), edge);
    for (const item of graph.unresolved) {
      unresolved.set(JSON.stringify([item.from, item.file, item.line, item.reason]), item);
    }
    for (const [service, modules] of Object.entries(graph.limits ?? {})) {
      if (limits.has(service) && !isDeepStrictEqual(limits.get(service), modules)) {
        throw new Error('Conflicting module limits for the same service.');
      }
      limits.set(service, modules);
    }
  }
  return { services, nodes, edges, unresolved, limits, flows, order, complete };
}

const byName = ([a]: [string, unknown], [b]: [string, unknown]) => (a < b ? -1 : 1);

function snapshot(index: ReturnType<typeof combine>): ImpactGraph {
  const { services, nodes, edges, unresolved, limits, flows, order, complete } = index;
  // Stabilize ties first, then keep each caller's original evaluation order.
  const calls = ordered(edges).sort((a, b) =>
    a.from < b.from ? -1 : a.from > b.from ? 1 : (a.order ?? 0) - (b.order ?? 0),
  );
  return {
    schema: SCHEMA,
    services: [...services].sort(),
    nodes: ordered(nodes),
    edges: calls,
    unresolved: ordered(unresolved),
    ...(limits.size && {
      limits: Object.fromEntries(
        [...limits.keys()].sort().map((service) => [service, limits.get(service)!]),
      ),
    }),
    ...(complete && { flows: Object.fromEntries([...flows].sort(byName)) }),
    ...(order.size && { order: Object.fromEntries([...order].sort(byName)) }),
  };
}

type Endpoint = { node: ImpactNode; host: string; parts: string[]; key: string };

function endpoint(node: ImpactNode): Endpoint | undefined {
  const match = /^([A-Z]+) ([a-zA-Z0-9._-]*)(\/[^?#\s]*)$/.exec(node.name);
  if (!match) return;
  const parts = match[3]!.replace(/\/$/, '').split('/').slice(1);
  const host = match[2]!.toLowerCase();
  return { node, host, parts, key: match[1] + ':' + parts.length + ':' };
}

function matches(request: Endpoint, route: Endpoint): boolean {
  return route.parts.every((segment, index) => {
    const part = request.parts[index]!;
    return (
      segment === part || (!!part && !!segment && (segment.startsWith(':') || part.startsWith(':')))
    );
  });
}

function append<T>(index: Map<string, T[]>, key: string, item: T) {
  const list = index.get(key) ?? [];
  list.push(item);
  index.set(key, list);
}

/** Only join explicit transport boundaries. Names of functions, tables and local events are service-local. */
export function mergeGraphs(graphs: ImpactGraph[]): ImpactGraph {
  const result = combine(graphs);
  const { nodes, edges } = result;
  const requests: Endpoint[] = [];
  const routes = new Map<string, Endpoint[]>();
  for (const node of nodes.values()) {
    if (node.kind !== 'http' && node.kind !== 'route') continue;
    const target = endpoint(node);
    if (!target) continue;
    if (node.kind === 'http') requests.push(target);
    else if (!target.host) {
      append(routes, target.key, target);
      append(routes, target.key + node.service.toLowerCase(), target);
    }
  }

  const published = new Map<string, ImpactNode>();
  const origins = new Map<string, Location>();
  const consumers = new Map<string, ImpactNode[]>();
  for (const [key, edge] of edges) {
    const from = nodes.get(edge.from)!;
    const to = nodes.get(edge.to)!;
    // Rebuild inferred links when another service makes a previously unique match ambiguous.
    if (
      from.service !== to.service &&
      (edge.evidence === 'matched' || edge.evidence === 'possible') &&
      ((from.kind === 'http' && to.kind === 'route' && edge.kind === 'requests') ||
        (from.kind === 'topic' && edge.kind === 'consumes'))
    ) {
      edges.delete(key);
      continue;
    }
    if (from.service !== to.service) continue;
    if ((edge.kind === 'publishes' || edge.kind === 'requests') && !to.location) {
      const prev = origins.get(to.id);
      if (
        !prev ||
        edge.location.file < prev.file ||
        (edge.location.file === prev.file && edge.location.line < prev.line)
      ) {
        origins.set(to.id, edge.location);
      }
    }
    if (edge.kind === 'publishes' && to.kind === 'topic') published.set(to.id, to);
    if (edge.kind === 'consumes') {
      if (from.kind === 'topic') append(consumers, from.name, to);
      if (to.kind === 'topic') append(consumers, to.name, from);
    }
  }
  function link(
    from: ImpactNode,
    targets: ImpactNode[],
    kind: 'requests' | 'consumes',
    uncertain = false,
  ) {
    const unique = new Map(targets.map((node) => [node.id, node]));
    for (const to of unique.values()) {
      if (from.service === to.service) continue;
      const at = from.location ?? origins.get(from.id) ?? to.location;
      if (!at) continue;
      const edge: ImpactEdge = {
        from: from.id,
        to: to.id,
        kind,
        location: at,
        evidence: uncertain || unique.size > 1 ? 'possible' : 'matched',
        ...(kind === 'consumes' && { async: true }),
      };
      edges.set(occurrence(edge), edge);
    }
  }
  for (const request of requests) {
    const targets = [
      ...(routes.get(request.key + request.host) ?? []),
      ...(routes.get('ALL:' + request.parts.length + ':' + request.host) ?? []),
    ].filter((route) => matches(request, route));
    const dynamic = targets.some((route) =>
      route.parts.some(
        (part, index) => !part.startsWith(':') && request.parts[index]!.startsWith(':'),
      ),
    );
    link(
      request.node,
      targets.map((route) => route.node),
      'requests',
      !request.host || dynamic,
    );
  }
  const senders = new Map<string, ImpactNode[]>();
  for (const topic of published.values()) append(senders, topic.name, topic);
  for (const [name, topics] of senders) {
    for (const topic of topics)
      link(topic, consumers.get(name) ?? [], 'consumes', topics.length > 1);
  }
  return snapshot(result);
}

function difference<T>(left: Map<string, T>, right: Map<string, T>) {
  return [...left.keys()]
    .filter((key) => !right.has(key))
    .sort()
    .map((key) => left.get(key)!);
}

/** Compare dependency claims. Moving a call to a different line does not change its dependency. */
export function diffGraphs(before: ImpactGraph, after: ImpactGraph) {
  const oldEdges = new Map(before.edges.map((edge) => [dependency(edge), edge]));
  const newEdges = new Map(after.edges.map((edge) => [dependency(edge), edge]));
  const oldNodes = new Map(before.nodes.map((node) => [node.id, node]));
  const newNodes = new Map(after.nodes.map((node) => [node.id, node]));
  return {
    added: difference(newEdges, oldEdges),
    removed: difference(oldEdges, newEdges),
    addedNodes: difference(newNodes, oldNodes),
    removedNodes: difference(oldNodes, newNodes),
  };
}
