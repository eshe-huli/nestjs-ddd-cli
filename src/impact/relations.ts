import type { ImpactGraph, ImpactNode } from './model';

/** How one module leans on another when the code runs, beyond what it imports. */
export interface ModuleRelation {
  from: string;
  to: string;
  kind: 'calls' | 'uses' | 'tells';
  through: string[];
}

const plumbing = /^(?:shared|platform|connectors|migrations)$/;

/** Calls, ports, commands and events that cross from one module to another. */
export function moduleRelations(graph: ImpactGraph): ModuleRelation[] {
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
  const answers = new Map<string, ImpactNode[]>();
  for (const { from, to, kind } of graph.edges) {
    if (!['binds', 'handles', 'consumes', 'enters'].includes(kind)) continue;
    const target = nodes.get(to);
    if (target) answers.set(from, [...(answers.get(from) ?? []), target]);
  }
  const found = new Map<string, ModuleRelation>();
  const add = (
    source: ImpactNode,
    target: ImpactNode,
    kind: ModuleRelation['kind'],
    through: string,
  ): void => {
    const { module: from } = source;
    const { module: to } = target;
    if (!from || !to || from === to || plumbing.test(from) || plumbing.test(to)) return;
    const key = [from, to, kind].join('\0');
    const relation = found.get(key) ?? { from, to, kind, through: [] };
    if (!relation.through.includes(through)) relation.through.push(through);
    found.set(key, relation);
  };
  for (const edge of graph.edges) {
    const source = nodes.get(edge.from);
    const target = nodes.get(edge.to);
    if (source?.kind !== 'function' || !target) continue;
    if (edge.kind === 'calls') add(source, target, 'calls', target.name);
    const name = target.id.slice(`${target.service}:${target.kind}:`.length);
    const kind = { needs: 'uses', dispatches: 'uses', publishes: 'tells' } as const;
    const relation = kind[edge.kind as keyof typeof kind];
    if (relation)
      for (const answer of answers.get(target.id) ?? []) add(source, answer, relation, name);
  }
  return [...found.values()].sort((a, b) =>
    [a.from, a.to, a.kind].join('\0') < [b.from, b.to, b.kind].join('\0') ? -1 : 1,
  );
}
