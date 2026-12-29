import type { ImpactEdge, ImpactGraph, TraceCall } from '../model';
import { clean } from './labels';
import { HandedOn, type Run } from './handed';
import type { Frame, Link, RenderOptions, Step } from './view';

type Connect = (edge: Omit<ImpactEdge, 'location'> & Pick<Link, 'location'>) => Link;
type Boundary = Exclude<Step, { type: 'message' }>;
type Task =
  | Boundary
  | { type: 'call'; edge: ImpactEdge }
  | { type: 'run'; run: Run }
  | { type: 'return'; id: string };

function body(
  id: string,
  edges: ImpactEdge[],
  names: Map<string, string>,
  runs: Run[] = [],
): Task[] {
  const tasks: Task[] = [];
  let previous: Frame[] = [];
  let provider = 0;
  const providers = edges.filter((edge) => edge.kind === 'binds').length;
  // A handed function runs between two calls of the function that receives it.
  const waiting = [...runs].sort((a, b) => a.after - b.after);
  const items: (ImpactEdge | Run)[] = [];
  for (const edge of edges) {
    while (waiting[0] && edge.order !== undefined && waiting[0].after < edge.order)
      items.push(waiting.shift()!);
    items.push(edge);
  }
  for (const item of [...items, ...waiting]) {
    const edge = 'to' in item ? item : undefined;
    const frames = (item.frames ?? []).map((frame) => ({ ...frame, label: clean(frame.label) }));
    if (edge?.kind === 'binds' && providers > 1) {
      frames.push({
        kind: 'alt',
        label: 'Provider: ' + ++provider + ' ' + clean(names.get(edge.to) ?? edge.to),
      });
    }
    // A branch remains open during the expansion of its callee. Close only the
    // frames that changed when execution returns to this caller.
    let common = 0;
    while (common < previous.length && common < frames.length) {
      const a = previous[common]!;
      const b = frames[common]!;
      if (a.kind !== b.kind || a.label !== b.label || b.kind === 'par') break;
      common++;
    }
    const frame = frames[common];
    const prior = previous[common];
    const split =
      frame &&
      prior?.kind === frame.kind &&
      ((frame.kind === 'alt' && prior.label.split(':', 1)[0] === frame.label.split(':', 1)[0]) ||
        (frame.kind === 'par' && prior.label === frame.label));
    const keep = split ? common + 1 : common;
    for (let i = previous.length - 1; i >= keep; i--)
      tasks.push({ type: 'end', frame: previous[i]! });
    if (split) tasks.push({ type: 'next', frame });
    for (const start of frames.slice(keep)) tasks.push({ type: 'begin', frame: start });
    tasks.push('to' in item ? { type: 'call', edge: item } : { type: 'run', run: item });
    previous = frames;
  }
  for (const frame of previous.reverse()) tasks.push({ type: 'end', frame });
  tasks.push({ type: 'return', id });
  return tasks.reverse();
}

function recordings(rows: TraceCall[], connect: Connect, limit: number) {
  const traces = new Map<string | undefined, TraceCall[]>();
  for (const row of rows) {
    if (!traces.has(row.trace)) traces.set(row.trace, []);
    traces.get(row.trace)!.push(row);
  }
  const steps: Step[] = [];
  let count = 0;
  let index = 0;
  for (const trace of traces.values()) {
    if (count >= limit) break;
    const frame: Frame = { kind: 'trace', label: String(++index) };
    if (traces.size > 1) steps.push({ type: 'begin', frame });
    for (const { from, to, invocation } of trace) {
      if (count >= limit) break;
      const link = connect({ from, to, kind: 'calls', evidence: 'observed' });
      if (invocation !== undefined && Number.isSafeInteger(invocation)) {
        link.detail = [link.detail, 'invocation ' + invocation].filter(Boolean).join(' · ');
      }
      steps.push({ type: 'message', link });
      count++;
    }
    if (traces.size > 1) steps.push({ type: 'end', frame });
  }
  return { steps, truncated: count < rows.length, excluded: 0 };
}

/** Ordered DFS over original function IDs. Coarser diagram levels collapse
 * participants only, so calls within a class or service still have their order. */
export function calls(graph: ImpactGraph, options: RenderOptions, connect: Connect) {
  const limit = options.full ? Infinity : 120;
  if (options.observed) return recordings(options.observed, connect, limit);
  const outgoing = new Map<string, ImpactEdge[]>();
  const targets = new Set<string>();
  let excluded = 0;
  for (const edge of graph.edges) {
    if (edge.kind === 'imports' || edge.kind === 'tests') {
      excluded++;
      continue;
    }
    if (!outgoing.has(edge.from)) outgoing.set(edge.from, []);
    outgoing.get(edge.from)!.push(edge);
    targets.add(edge.to);
  }
  for (const edges of outgoing.values()) edges.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const names = new Map(graph.nodes.map((node) => [node.id, node.name]));
  const roots = options.root
    ? [options.root]
    : [...outgoing.keys()].sort((a, b) => Number(targets.has(a)) - Number(targets.has(b)));
  const steps: Step[] = [];
  const handed = new HandedOn(graph, outgoing);
  const active = new Set<string>();
  const expanded = new Set<string>();
  const open: Frame[] = [];
  let count = 0;
  function visit(id: string) {
    expanded.add(id);
    active.add(id);
    const edges = outgoing.get(id) ?? [];
    const shown = edges.length > limit ? edges.slice(0, limit + 1) : edges;
    return body(id, shown, names, handed.of(id));
  }
  for (const root of roots) {
    if (expanded.has(root)) continue;
    const stack = visit(root);
    while (stack.length) {
      const task = stack.pop()!;
      if (task.type === 'return') {
        active.delete(task.id);
        handed.leave(task.id);
      } else if (task.type === 'run') {
        const work = handed.work(task.run);
        if (!work) continue;
        work.drawn = true;
        // Only the frames written inside the handed function go with it.
        const edges = work.edges.map((edge) => ({
          ...edge,
          frames: edge.frames?.slice(work.outer),
        }));
        const runs = work.runs.map((run) => ({ ...run, frames: run.frames?.slice(work.outer) }));
        for (const child of body('', edges, names, runs)) stack.push(child);
      } else if (task.type === 'call') {
        if (handed.moved.has(task.edge)) continue;
        if (count >= limit) {
          for (const frame of open.reverse()) steps.push({ type: 'end', frame });
          return { steps: tidy(steps, handed), truncated: true, excluded };
        }
        handed.pass(task.edge, expanded);
        const link = connect(task.edge);
        const target = task.edge.to;
        if (expanded.has(target)) {
          const note = active.has(target) ? 'cycle stopped' : 'already expanded';
          link.detail = [link.detail, note].filter(Boolean).join(' · ');
        } else if (outgoing.has(target)) {
          for (const child of visit(target)) stack.push(child);
        }
        steps.push({ type: 'message', link });
        count++;
      } else {
        // Avoid opening an empty branch past the display limit.
        if (count >= limit && task.type !== 'end') continue;
        if (task.type === 'begin') open.push(task.frame);
        if (task.type === 'end') open.pop();
        steps.push(task);
      }
    }
  }
  return { steps: tidy(steps, handed), truncated: false, excluded };
}

/** Moving a handed function out of its owner can leave the box around it empty. */
function tidy(steps: Step[], handed: HandedOn): Step[] {
  if (!handed.moved.size) return steps;
  const kept: Step[] = [];
  for (const step of steps) {
    if (step.type === 'end' && kept[kept.length - 1]?.type === 'begin') kept.pop();
    else kept.push(step);
  }
  return kept;
}
