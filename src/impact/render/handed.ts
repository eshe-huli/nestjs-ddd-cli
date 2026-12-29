import { everyStep } from '../order';
import type { FlowStep, Handed, ImpactEdge, ImpactGraph } from '../model';

/** A function parameter that runs at one point of its owner. */
export type Run = Extract<FlowStep, { kind: 'given' }>;
/** Code that one function writes and another one runs. */
export interface Work {
  owner: string;
  edges: ImpactEdge[];
  runs: Run[];
  /** Frames around the call that hands it on, which don't surround it where it runs. */
  outer: number;
  drawn?: true;
}
const slot = (of: string, index: number) => of + '#' + index;

/**
 * `repository.saveOnce(input, () => client.ask())` writes `client.ask()` in one function and runs it
 * in another, maybe inside a transaction. This finds such code, so a diagram can show it where it
 * runs. Without an order of steps in the graph there is none, and every call stays where it is written.
 */
export class HandedOn {
  private readonly runs = new Map<string, Run[]>();
  private readonly args = new Map<string, Map<number, Handed[]>>();
  private readonly works = new Map<string, Work>();
  readonly moved = new Set<ImpactEdge>();

  constructor(
    graph: ImpactGraph,
    private readonly outgoing: Map<string, ImpactEdge[]>,
  ) {
    for (const [id, steps] of Object.entries(graph.flows ?? {}))
      for (const step of everyStep(steps)) {
        if (step.kind === 'given') this.runs.set(id, [...(this.runs.get(id) ?? []), step]);
        if (step.kind !== 'use' || !step.args) continue;
        const own = this.args.get(id) ?? new Map<number, Handed[]>();
        for (const order of step.links) own.set(order, step.args);
        this.args.set(id, own);
      }
  }

  /** The parameters a function runs itself; those of a function written inside it go with that one. */
  of(id: string): Run[] {
    const inside = new Set(
      [...this.works.values()].filter((work) => work.owner === id).flatMap((work) => work.runs),
    );
    return (this.runs.get(id) ?? []).filter((run) => !inside.has(run));
  }

  work(run: Run): Work | undefined {
    return this.works.get(slot(run.of, run.index));
  }

  /** Code that was handed to a function whose drawing never ran it goes back to its owner. */
  leave(id: string): void {
    for (const [key, work] of this.works)
      if (key.startsWith(id + '#') && !work.drawn)
        work.edges.forEach((edge) => this.moved.delete(edge));
  }

  private target(edge: ImpactEdge): string | undefined {
    if (edge.kind === 'calls') return edge.to;
    const binds = (this.outgoing.get(edge.to) ?? []).filter((link) => link.kind === 'binds');
    return edge.kind === 'needs' && binds.length === 1 ? binds[0]?.to : undefined;
  }

  private isRun(of: string, index: number, seen = new Set<string>()): boolean {
    const key = slot(of, index);
    if (seen.has(key)) return false;
    seen.add(key);
    if (this.runs.get(of)?.some((run) => run.of === of && run.index === index)) return true;
    for (const [order, args] of this.args.get(of) ?? []) {
      const at = args.findIndex(
        (item) => item !== null && 'of' in item && item.of === of && item.index === index,
      );
      const edge = at < 0 ? undefined : this.outgoing.get(of)?.find((link) => link.order === order);
      const target = edge && this.target(edge);
      if (target && this.isRun(target, at, seen)) return true;
    }
    return false;
  }

  /** Called when the callee is about to be drawn: moves the code it is handed into it. */
  pass(edge: ImpactEdge, drawn: Set<string>): void {
    const args = edge.order === undefined ? undefined : this.args.get(edge.from)?.get(edge.order);
    const target = args && this.target(edge);
    if (!target || drawn.has(target)) return;
    args.forEach((item, index) => {
      if (!item) return;
      if ('of' in item) {
        const work = this.works.get(slot(item.of, item.index));
        if (work) this.works.set(slot(target, index), work);
        return;
      }
      if (!this.isRun(target, index)) return;
      const orders = new Set<number>();
      const runs: Run[] = [];
      for (const step of everyStep(item.steps)) {
        if (step.kind === 'use')
          for (const order of [...step.links, ...(step.hint ?? [])]) orders.add(order);
        if (step.kind === 'given') runs.push(step);
      }
      const edges = (this.outgoing.get(edge.from) ?? []).filter(
        (link) => link.order !== undefined && orders.has(link.order) && link !== edge,
      );
      if (!edges.length) return;
      edges.forEach((link) => this.moved.add(link));
      this.works.set(slot(target, index), {
        owner: edge.from,
        edges,
        runs,
        outer: edge.frames?.length ?? 0,
      });
    });
  }
}
