import type { FlowStep, Handed, ImpactEdge, ImpactGraph, ImpactNode, Location } from './model';

/** A branch, a loop or a caught failure that a fact happens inside. */
interface Frame {
  id: number;
  arm: number;
  /** The function returns or throws at the end of this branch. */
  leaves: boolean;
  /** Every other branch leaves the function, so what follows is sure this one ran. */
  certain: boolean;
  /** The run of a function that the frame belongs to. */
  run: number;
  /** One of several classes that could answer, with nothing in the code to say which. */
  guess?: boolean;
  /** The branches run at the same time, and all of them run. */
  parallel?: true;
}

export type FactKind = 'read' | 'write' | 'ask' | 'send' | 'publish' | 'lost';

/** One thing that happens outside memory, in the order the code runs. */
export interface Fact extends Location {
  kind: FactKind;
  /** The table, topic, event or address. '?' when the reader could not tell. */
  what: string;
  text: string;
  service: string;
  /** The function that does it. */
  node: string;
  at: number;
  transaction: (Location & { id: number }) | undefined;
  frames: Frame[];
  runs: number[];
  /** The functions that led here, from the entry point. */
  path: string[];
  statement?: number;
  /** A message that goes straight to a broker is a call to another system too. */
  sends?: true;
  /** Where a shortcut starts that skips this step. */
  skippedAt?: Location;
  /** What the reader couldn't tell about it. */
  unsure?: string;
  /** Done by a guard or an interceptor, ahead of the entry point's own work. */
  ahead?: true;
}

export interface Order {
  facts: Fact[];
  /** False when the walk was cut off because it grew too large. */
  complete: boolean;
}

type Work = () => void;
interface Env {
  node: string;
  run: number;
  file: string;
  /** Functions handed on, by the function and parameter they arrive at. */
  given: Map<string, Work>;
  /** The request that a call's own arguments describe, sent somewhere inside it. */
  request?: ImpactEdge;
  skippedOutside?: Location;
}

const MOST_FACTS = 5_000;
const MOST_STEPS = 400_000;
const slot = (of: string, index: number): string => of + '#' + index;
const outside = new Set(['table', 'topic', 'http', 'event']);

/** All steps of a function, those of its branches and of the functions it hands on included. */
export function* everyStep(steps: readonly FlowStep[]): Generator<FlowStep> {
  for (const step of steps) {
    yield step;
    if ('steps' in step) yield* everyStep(step.steps);
    if (step.kind === 'choice' || step.kind === 'parallel')
      for (const branch of step.branches) yield* everyStep(branch.steps);
    if (step.kind === 'use')
      for (const item of step.args ?? []) if (item && 'steps' in item) yield* everyStep(item.steps);
  }
}

function group<T>(items: readonly T[], key: (item: T) => string): Map<string, T[]> {
  const index = new Map<string, T[]>();
  for (const item of items) {
    const list = index.get(key(item));
    if (list) list.push(item);
    else index.set(key(item), [item]);
  }
  return index;
}

/** Plays the ordered steps of a graph's functions, following calls, ports, commands and requests. */
export class OrderReader {
  readonly nodes: Map<string, ImpactNode>;
  readonly outgoing: Map<string, ImpactEdge[]>;
  readonly incoming: Map<string, ImpactEdge[]>;
  private readonly links = new Map<string, Map<number, ImpactEdge>>();
  private readonly flows: Record<string, FlowStep[]>;
  private readonly worth: Set<string>;

  constructor(readonly graph: ImpactGraph) {
    if (!graph.flows)
      throw new Error(
        'This graph has no order of steps. Export it again with this version: ddd impact graph --json.',
      );
    this.flows = graph.flows;
    const edges = graph.edges.filter((edge) => edge.kind !== 'imports' && edge.kind !== 'tests');
    this.nodes = new Map(graph.nodes.map((node) => [node.id, node]));
    this.outgoing = group(edges, (edge) => edge.from);
    this.incoming = group(edges, (edge) => edge.to);
    for (const edge of edges) {
      if (edge.order === undefined) continue;
      const own = this.links.get(edge.from) ?? new Map<number, ImpactEdge>();
      own.set(edge.order, edge);
      this.links.set(edge.from, own);
    }
    this.worth = this.worthWalking();
  }

  steps(id: string): readonly FlowStep[] {
    return this.flows[id] ?? [];
  }
  opensTransaction(id: string): boolean {
    for (const step of everyStep(this.steps(id)))
      if (step.kind === 'transaction' || step.kind === 'begin') return true;
    return false;
  }

  /** Functions that reach something outside memory, open a transaction or hold a gap. */
  private worthWalking(): Set<string> {
    const found = new Set<string>();
    const add = (id: string) => found.add(id);
    for (const edge of this.graph.edges)
      if (outside.has(this.nodes.get(edge.to)?.kind ?? '')) add(edge.from);
    for (const id of Object.keys(this.flows)) {
      for (const step of everyStep(this.steps(id)))
        if (step.kind === 'unsure' || step.kind === 'transaction' || step.kind === 'begin') {
          add(id);
          break;
        }
    }
    for (const id of found)
      for (const edge of this.incoming.get(id) ?? []) if (edge.kind !== 'consumes') add(edge.from);
    return found;
  }

  /** What happens from one entry point or function on, in the order the code runs. */
  from(entry: string): Order {
    const facts: Fact[] = [];
    const frames: Frame[] = [];
    const runs: number[] = [];
    const path: string[] = [];
    let stack: string[] = [];
    let transaction: Fact['transaction'];
    let skippedAt: Location | undefined;
    let ahead = false;
    let counter = 0;
    let budget = MOST_STEPS;
    let complete = true;
    const next = (): number => (counter += 1);

    const record = (
      env: Env,
      at: Location,
      fact: Pick<Fact, 'kind' | 'what' | 'text' | 'unsure' | 'statement' | 'sends'>,
    ): void => {
      if (facts.length >= MOST_FACTS) {
        complete = false;
        return;
      }
      facts.push({
        ...fact,
        service: this.nodes.get(env.node)?.service ?? '',
        node: env.node,
        at: facts.length,
        transaction,
        frames: [...frames],
        runs: [...runs],
        path: [...path],
        file: at.file,
        line: at.line,
        ...(skippedAt && { skippedAt }),
        ...(ahead && { ahead }),
      });
    };

    const enter = (id: string, given: [number, Work][], env?: Env): void => {
      if (stack.includes(id) || !this.nodes.has(id)) return;
      const run = next();
      const before = skippedAt;
      const inner = new Map(env?.given);
      for (const [index, work] of given) inner.set(slot(id, index), work);
      runs.push(run);
      path.push(id);
      stack.push(id);
      play(this.steps(id), {
        node: id,
        run,
        file: this.nodes.get(id)?.location?.file ?? '',
        given: inner,
        ...(env?.request && { request: env.request }),
        ...(before && { skippedOutside: before }),
      });
      stack.pop();
      path.pop();
      runs.pop();
      skippedAt = before;
    };

    const play = (steps: readonly FlowStep[], env: Env): void => {
      for (const step of steps) {
        if (--budget < 0) {
          complete = false;
          return;
        }
        playOne(step, env);
      }
    };

    const within = (env: Env, steps: readonly FlowStep[], frame: Partial<Frame>): void => {
      frames.push({ id: next(), arm: 0, leaves: false, certain: false, run: env.run, ...frame });
      play(steps, env);
      frames.pop();
    };

    const playOne = (step: FlowStep, env: Env): void => {
      switch (step.kind) {
        case 'use':
          return use(step, env);
        case 'unsure':
          return unsure(step, env);
        case 'given': {
          const work = env.given.get(slot(step.of, step.index));
          const at = { file: env.file, line: step.line };
          if (!work)
            return record(env, at, {
              kind: 'lost',
              what: '?',
              text: 'a function it is handed',
            });
          const before = skippedAt;
          skippedAt = env.skippedOutside;
          work();
          skippedAt = before;
          return;
        }
        case 'block':
          return play(step.steps, env);
        case 'transaction': {
          if (transaction) return play(step.steps, env);
          transaction = { id: next(), file: env.file, line: step.line };
          play(step.steps, env);
          transaction = undefined;
          return;
        }
        case 'after': {
          const before = transaction;
          transaction = undefined;
          play(step.steps, env);
          transaction = before;
          return;
        }
        case 'begin':
          transaction ??= { id: next(), file: env.file, line: step.line };
          return;
        case 'end':
          transaction = undefined;
          return;
        case 'loop':
          return within(env, step.steps, {});
        case 'choice':
          return choice(step, env);
        case 'parallel': {
          const id = next();
          const before = transaction;
          step.branches.forEach((branch, arm) => {
            transaction = before;
            within(env, branch.steps, { id, arm, certain: step.all === true, parallel: true });
          });
          transaction = before;
          return;
        }
      }
    };

    const choice = (step: Extract<FlowStep, { kind: 'choice' }>, env: Env): void => {
      // `if (x) return work();` ahead of a main path that also runs the work: the main path's own
      // steps are the ones that x skips.
      const [first] = step.branches;
      const only = first?.steps.length === 1 ? first.steps[0] : undefined;
      if (step.branches.length === 1 && first?.leaves && only?.kind === 'given') {
        let times = 0;
        const { of, index } = only;
        const isIt = (item: Handed | FlowStep): boolean =>
          item !== null && 'of' in item && item.of === of && item.index === index;
        for (const other of everyStep(this.steps(env.node))) {
          if (isIt(other)) times++;
          if (other.kind === 'use') times += (other.args ?? []).filter(isIt).length;
        }
        if (times > 1) {
          skippedAt = { file: env.file, line: step.line };
          return;
        }
      }
      const id = next();
      const before = transaction;
      let after = before;
      step.branches.forEach((branch, arm) => {
        transaction = before;
        const leaves = branch.leaves === true;
        const certain =
          step.branches.length > 1 &&
          !/^switch /.test(step.label) &&
          step.branches.every((other) => other === branch || other.leaves === true);
        within(env, branch.steps, { id, arm, leaves, certain });
        if (!leaves && transaction !== before && !(step.caught && arm === 1)) after = transaction;
      });
      transaction = after;
    };

    const requested = (env: Env, edge: ImpactEdge, at: Location): void => {
      const target = this.nodes.get(edge.to);
      if (!target) return;
      const verb = target.name.split(' ')[0] ?? '';
      const kind = /^(?:GET|HEAD|OPTIONS)$/.test(verb) ? 'ask' : 'send';
      record(env, at, { kind, what: target.name, text: 'HTTP ' + target.name });
      const routes = (this.outgoing.get(target.id) ?? []).filter(
        (link) => link.kind === 'requests' && this.nodes.get(link.to)?.kind === 'route',
      );
      // The other service has its own transactions, and its own functions.
      const before = transaction;
      const id = next();
      routes.forEach((route, arm) => {
        const guess = route.evidence === 'possible';
        transaction = undefined;
        frames.push({
          id,
          arm,
          leaves: false,
          certain: false,
          run: env.run,
          ...(guess && { guess }),
        });
        for (const link of this.outgoing.get(route.to) ?? [])
          if (entersCode(link)) enter(link.to, []);
        frames.pop();
      });
      transaction = before;
    };

    const unsure = (step: Extract<FlowStep, { kind: 'unsure' }>, env: Env): void => {
      const at = { file: env.file, line: step.line };
      const by = step.name ? ' through ' + step.name : '';
      switch (step.touch) {
        case 'calls':
          return record(env, at, { kind: 'lost', what: '?', text: 'a call it could not follow' });
        case 'publishes':
          return record(env, at, {
            kind: 'publish',
            what: '?',
            text: 'publish' + (by || ' a message'),
            unsure: 'its topic',
            ...(step.name && { sends: true }),
          });
        case 'reads':
        case 'writes': {
          const kind = step.touch === 'reads' ? 'read' : 'write';
          const what = 'a table chosen at run time';
          return record(env, at, { kind, what: '?', text: kind + ' ' + what, unsure: what });
        }
        case 'requests': {
          if (env.request) return requested(env, env.request, at);
          const known = step.method;
          return record(env, at, {
            kind: known && /^(?:GET|HEAD|OPTIONS)$/.test(known) ? 'ask' : 'send',
            what: step.name ?? '?',
            text: (known ? 'HTTP ' + known : 'network call') + by,
            ...(!known && { unsure: 'its method' }),
          });
        }
      }
    };

    const use = (step: Extract<FlowStep, { kind: 'use' }>, env: Env): void => {
      const own = this.links.get(env.node);
      const edges = step.links.flatMap((order) => own?.get(order) ?? []);
      const hints = (step.hint ?? []).flatMap((order) => own?.get(order) ?? []);
      let request: ImpactEdge | undefined;
      for (const hint of hints)
        if (hint.kind === 'requests') request = hint;
        else effect(hint, step, env);

      const targets: { id: string; guess: boolean }[] = [];
      for (const edge of edges) {
        const kind = this.nodes.get(edge.to)?.kind ?? '';
        if (outside.has(kind)) effect(edge, step, env);
        else if (kind === 'function')
          targets.push({ id: edge.to, guess: edge.evidence === 'possible' });
        else if (step.stop) continue;
        else if (kind === 'port' || kind === 'command' || kind === 'query') {
          const answers = (this.outgoing.get(edge.to) ?? []).filter(
            (link) => link.kind === 'binds' || link.kind === 'handles',
          );
          for (const link of answers) targets.push({ id: link.to, guess: false });
          if (!answers.length) {
            const name = this.nodes.get(edge.to)?.name ?? kind;
            record(env, edge.location, {
              kind: 'lost',
              what: '?',
              text: name + ', which nothing the reader can see answers',
            });
          }
        }
      }
      if (step.stop) return;
      const given = (step.args ?? []).flatMap((item, index): [number, Work][] => {
        const work = closure(item, env);
        return work ? [[index, work]] : [];
      });
      const walked = targets.filter(({ id }) => given.length > 0 || this.worth.has(id));
      const at = edges[0]?.location;
      if (request && at && !walked.some(({ id }) => this.sends(id))) {
        requested(env, request, at);
        request = undefined;
      }
      const sent = request ?? env.request;
      const inner: Env = { ...env, ...(sent && { request: sent }) };
      if (targets.length === 1) {
        if (walked[0]) enter(walked[0].id, given, inner);
        return;
      }
      // The class is chosen at run time: each candidate is a branch of its own.
      const id = next();
      walked.forEach((target, arm) => {
        frames.push({
          id,
          arm,
          leaves: false,
          certain: false,
          run: env.run,
          ...(target.guess && { guess: true }),
        });
        enter(target.id, given, inner);
        frames.pop();
      });
    };

    const closure = (item: Handed, env: Env): Work | undefined => {
      if (!item) return;
      if ('of' in item) return env.given.get(slot(item.of, item.index));
      const held = [...stack];
      return () => {
        const run = next();
        runs.push(run);
        const inside = stack;
        stack = [...held];
        play(item.steps, { ...env, run });
        stack = inside;
        runs.pop();
      };
    };

    const effect = (edge: ImpactEdge, step: Extract<FlowStep, { kind: 'use' }>, env: Env): void => {
      const target = this.nodes.get(edge.to);
      if (!target) return;
      const statement = step.statement === undefined ? {} : { statement: step.statement };
      if (target.kind === 'http') return requested(env, edge, edge.location);
      if (target.kind === 'topic' || target.kind === 'event')
        return record(env, edge.location, {
          kind: 'publish',
          what: target.name,
          text: 'publish ' + target.name,
          ...(step.sends && { sends: true }),
        });
      const kind = edge.kind === 'writes' ? 'write' : 'read';
      record(env, edge.location, {
        kind,
        what: target.name,
        text: kind + ' ' + target.name,
        ...statement,
      });
    };

    const node = this.nodes.get(entry);
    if (node?.kind === 'function') enter(entry, []);
    else {
      const links = (this.outgoing.get(entry) ?? []).filter(
        (link) => link.kind === 'enters' || link.kind === 'handles',
      );
      ahead = true;
      for (const link of links) if (!entersCode(link)) enter(link.to, []);
      ahead = false;
      transaction = undefined;
      for (const link of links) if (entersCode(link)) enter(link.to, []);
    }
    return { facts, complete };
  }

  private readonly sending = new Map<string, boolean>();
  /** Whether a function, or one it calls, sends a request that only its caller can describe. */
  private sends(id: string, seen = new Set<string>()): boolean {
    const known = this.sending.get(id);
    if (known !== undefined) return known;
    if (seen.has(id)) return false;
    seen.add(id);
    let found = false;
    for (const step of everyStep(this.steps(id)))
      if (step.kind === 'unsure' && step.touch === 'requests') found = true;
    if (!found)
      found = (this.outgoing.get(id) ?? []).some(
        (edge) =>
          /^(?:calls|needs|binds)$/.test(edge.kind) &&
          this.worth.has(edge.to) &&
          this.sends(edge.to, seen),
      );
    if (found || seen.size === 1) this.sending.set(id, found);
    return found;
  }
}

/** Guards, pipes and interceptors enter as 'bound'; the handler itself is read from its method. */
const entersCode = (edge: ImpactEdge): boolean =>
  edge.kind === 'handles' || (edge.kind === 'enters' && edge.evidence === 'direct');

/** True when the earlier fact has certainly happened by the time the later one does. */
export function certainBefore(earlier: Fact, later: Fact): boolean {
  if (earlier.at >= later.at) return false;
  const same = (a?: Location, b?: Location) => a?.file === b?.file && a?.line === b?.line;
  if (earlier.skippedAt && !same(earlier.skippedAt, later.skippedAt)) return false;
  return earlier.frames.every((frame) => {
    const other = later.frames.find((item) => item.id === frame.id);
    return other ? other.arm === frame.arm : frame.certain;
  });
}

/** True when nothing makes one of them wait for the other. */
export function atTheSameTime(a: Fact, b: Fact): boolean {
  return a.frames.some(
    (frame) =>
      frame.parallel && b.frames.some((other) => other.id === frame.id && other.arm !== frame.arm),
  );
}

/** True when both can happen in the same request. */
export function canBothHappen(a: Fact, b: Fact): boolean {
  const [first, second] = a.at < b.at ? [a, b] : [b, a];
  return first.frames.every((frame) => {
    const other = second.frames.find((item) => item.id === frame.id);
    if (other) return other.arm === frame.arm || frame.parallel === true;
    return !(frame.leaves && second.runs.includes(frame.run));
  });
}
