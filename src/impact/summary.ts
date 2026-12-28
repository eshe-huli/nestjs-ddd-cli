import type { ImpactGraph, ImpactNode, ImpactEdge } from './model';
import { clean, where } from './render/labels';
import { sliceGraph } from './query';

/** A maintainer asking about a symbol needs entry points and side effects before a call dump. */
export function describeImpact(
  graph: ImpactGraph,
  ids: string[],
  direction: 'up' | 'down' | 'both',
  depth?: number,
): string {
  const roots = new Set(ids);
  const index = new Map(graph.nodes.map((n) => [n.id, n]));
  const name = (id: string) => {
    const n = index.get(id);
    return n && graph.services.length === 1 ? n.name : id;
  };
  const lines = [
    ids.length === 1
      ? `${name(ids[0]!)}  ${where(index.get(ids[0]!)?.location)}`
      : `${ids.length} selected symbols`,
    'Static reachability. A path can be conditional or have several bindings.',
  ];
  const problems = new Set<string>();
  const add = (heading: string, items: string[]) => {
    const unique = [...new Set(items)];
    lines.push('', `${heading} (${unique.length})`, ...unique.slice(0, 6).map((s) => '  ' + s));
    if (unique.length > 6) lines.push(`  +${unique.length - 6} more. Use --full for the graph.`);
  };
  const show = (edge: ImpactEdge, id: string) =>
    `${edge.kind} ${name(id)}  [${edge.evidence}]  ${where(edge.location)}`;
  const traverse = (side: 'up' | 'down') => {
    const slice = sliceGraph(graph, ids, side, depth);
    const parents = side === 'up';
    for (const u of slice.unresolved) problems.add(`${u.reason}  ${where(u)}`);
    const adjacent = slice.edges.filter(
      (e) => roots.has(parents ? e.to : e.from) && !roots.has(parents ? e.from : e.to),
    );
    add(
      parents ? 'Direct callers' : 'Direct dependencies',
      adjacent.map((e) => show(e, parents ? e.from : e.to)),
    );
    const signal = (node: ImpactNode) =>
      !roots.has(node.id) &&
      (parents
        ? ['route', 'consumer', 'job', 'test'].includes(node.kind)
        : ['table', 'topic', 'http', 'event', 'clock', 'random', 'env'].includes(node.kind));
    const signals = new Set(slice.nodes.filter(signal).map((n) => n.id));
    add(
      parents ? 'Entry points' : 'Reachable effects',
      slice.edges
        .filter((e) => signals.has(parents ? e.from : e.to))
        .map((e) => show(e, parents ? e.from : e.to)),
    );
  };
  if (direction !== 'down') traverse('up');
  if (direction !== 'up') traverse('down');
  if (problems.size) add('Unresolved references', [...problems]);
  return lines.map(clean).join('\n');
}
