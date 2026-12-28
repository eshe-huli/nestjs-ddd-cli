import type { ImpactEdge, ImpactGraph, ImpactNode, TraceCall } from './model';

export { readTrace } from './trace/read';

interface TraceComparison {
  matched: number;
  total: number;
  unexpected: TraceCall[];
  outOfOrder: TraceCall[];
  unknown: TraceCall[];
}

/** Match exact graph IDs first. A label must identify one node across all services. */
export function resolver(nodes: ImpactNode[]): (label: string) => string | undefined {
  const ids = new Set(nodes.map((node) => node.id));
  const labels = new Map<string, string | undefined>();
  for (const node of nodes) {
    labels.set(node.name, labels.has(node.name) ? undefined : node.id);
  }
  return (label: string) => (ids.has(label) ? label : labels.get(label));
}

// A call can advance the caller and the arm it belongs to independently.
// Parallel siblings and successive loop iterations share one outer position.
type Position = [scope: string, order: number];
type Site = Position[];

function positions(edge: ImpactEdge, starts: Map<string, number>): Site {
  const frames = edge.frames ?? [];
  // Parallel calls share a position between the surrounding serial calls.
  if (edge.order === undefined || (edge.async && !frames.some((f) => f.kind === 'par'))) return [];
  // Deferred callbacks have their own sequence. Ordinary statements following an
  // awaited transaction still belong to their enclosing caller's sequence.
  const callback = frames.findIndex(
    (f) => f.kind === 'afterCommit' && f.label.startsWith('onCommit @'),
  );
  const site: Site = [];
  let scope = frames[callback]?.label ?? '';
  for (const { kind, label } of frames.slice(callback + 1)) {
    if (kind !== 'par' && kind !== 'loop' && kind !== 'alt') continue;
    // The reader names sibling arms "if @line: then" and "if @line: else".
    const group = kind === 'alt' ? label.split(':', 1)[0] : label;
    const key = JSON.stringify([edge.from, scope, kind, group]);
    const start = starts.get(key) ?? edge.order;
    starts.set(key, start);
    site.push([scope, start]);
    if (kind !== 'alt') return site;
    scope += '/' + label;
  }
  site.push([scope, edge.order]);
  return site;
}

function indexSites(edges: ImpactEdge[], callers: Set<string>) {
  const index = new Map<string, Site[]>();
  const starts = new Map<string, number>();
  const sorted = edges
    .filter((edge) => callers.has(edge.from))
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  for (const edge of sorted) {
    const key = JSON.stringify([edge.from, edge.to]);
    const sites = index.get(key) ?? [];
    const site = positions(edge, starts);
    // An asynchronous or unordered site makes a strict ordering claim unsafe.
    if (sites[0]?.length === 0) continue;
    if (!site.length) sites.length = 0;
    sites.push(site);
    index.set(key, sites);
  }
  return index;
}

/** Check observed direct calls only. Skipped branches and incomplete traces are valid. */
export function compareTrace(graph: ImpactGraph, trace: TraceCall[]): TraceComparison {
  const resolve = resolver(graph.nodes);
  const callers = new Set<string>();
  for (const call of trace) {
    const from = resolve(call.from);
    if (from) callers.add(from);
  }
  const sites = indexSites(graph.edges, callers);
  const cursors = new Map<string, Map<string, number>>();
  const result: TraceComparison = {
    matched: 0,
    total: trace.length,
    unexpected: [],
    outOfOrder: [],
    unknown: [],
  };
  for (const call of trace) {
    const from = resolve(call.from);
    const to = resolve(call.to);
    // Diagnostics contain graph references only, never untrusted span names or trace IDs.
    const reference = { from: from ?? '<unknown>', to: to ?? '<unknown>' };
    if (!from || !to) {
      result.unknown.push(reference);
      continue;
    }
    const candidates = sites.get(JSON.stringify([from, to]));
    if (!candidates) {
      result.unexpected.push(reference);
      continue;
    }
    const caller = JSON.stringify([call.trace, call.invocation, from]);
    const cursor = cursors.get(caller) ?? new Map<string, number>();
    const next = candidates.find((site) =>
      site.every(([scope, order]) => order >= (cursor.get(scope) ?? -Infinity)),
    );
    if (!next) {
      result.outOfOrder.push(reference);
      continue;
    }
    for (const [scope, order] of next) cursor.set(scope, order);
    cursors.set(caller, cursor);
    result.matched++;
  }
  return result;
}
