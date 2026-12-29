/** A graph of source-level claims. A path describes a possibility, not a recorded execution. */
export const SCHEMA = 'ddd.impact/v1' as const;

export type NodeKind =
  | 'function'
  | 'route'
  | 'consumer'
  | 'job'
  | 'port'
  | 'table'
  | 'topic'
  | 'event'
  | 'http'
  | 'clock'
  | 'random'
  | 'env'
  | 'test'
  | 'file'
  | 'command'
  | 'query';
export type Relation =
  | 'calls'
  | 'needs'
  | 'binds'
  | 'enters'
  | 'dispatches'
  | 'handles'
  | 'consumes'
  | 'reads'
  | 'writes'
  | 'publishes'
  | 'requests'
  | 'imports'
  | 'tests';
export type Evidence =
  | 'direct'
  | 'bound'
  | 'matched'
  | 'inferred'
  | 'possible'
  | 'declared'
  | 'observed';

export interface Location {
  /** Project relative, slash separated. Never store raw arguments, credentials or SQL. */
  file: string;
  line: number;
}
export interface ImpactNode {
  id: string;
  name: string;
  service: string;
  kind: NodeKind;
  module?: string;
  className?: string;
  role?: string;
  location?: Location;
  /** Source-level names of declared direct ports and allowed effects such as table:payments. */
  declared?: { needs?: string[]; reaches?: string[] };
}
export interface ImpactEdge {
  from: string;
  to: string;
  kind: Relation;
  evidence: Evidence;
  location: Location;
  order?: number;
  /** Frames from outermost to innermost. */
  frames?: {
    kind: 'opt' | 'alt' | 'loop' | 'par' | 'transaction' | 'afterCommit' | 'break';
    label: string;
  }[];
  async?: boolean;
}
export interface Unresolved extends Location {
  from: string;
  reason: string;
}
/** A function handed to a call: its own steps, or a parameter of the caller passed on. */
export type Handed = { steps: FlowStep[] } | { of: string; index: number } | null;
/**
 * What a function does, in the order it runs. A step names links of that function by their `order`,
 * so targets, evidence and locations stay in one place. No source text is stored.
 */
export type FlowStep =
  /** One call or effect. Several links mean that one of them happens. */
  | {
      kind: 'use';
      links: number[];
      args?: Handed[];
      /** What the call's own arguments say it does, where the code behind it can't tell. */
      hint?: number[];
      /** The call matters by itself: what is behind it runs elsewhere or later. */
      stop?: true;
      /** The message goes straight to a broker, not to an outbox or a listener in this process. */
      sends?: true;
      /** Links with one number belong to one database statement. */
      statement?: number;
    }
  /** Something the reader could not name. `calls` is a call it could not follow. */
  | {
      kind: 'unsure';
      touch: 'calls' | 'reads' | 'writes' | 'requests' | 'publishes';
      line: number;
      reason: string;
      method?: string;
      name?: string;
    }
  /** Runs the function that arrived as a parameter, after the link with that `order`. */
  | {
      kind: 'given';
      of: string;
      index: number;
      line: number;
      after: number;
      frames?: ImpactEdge['frames'];
    }
  | { kind: 'block' | 'after'; line: number; steps: FlowStep[] }
  | { kind: 'transaction'; line: number; steps: FlowStep[] }
  | { kind: 'begin' | 'end'; line: number }
  /** Started together, as in `Promise.all([a(), b()])`: none of them waits for another. */
  | {
      kind: 'parallel';
      line: number;
      branches: { steps: FlowStep[] }[];
      /** What follows waits until each of them worked. */
      all?: true;
    }
  | { kind: 'loop'; line: number; label: string; steps: FlowStep[] }
  | {
      kind: 'choice';
      line: number;
      label: string;
      branches: { label: string; steps: FlowStep[]; leaves?: true }[];
      /** The second branch runs when the first one fails. */
      caught?: true;
    };

/** `send`, or `write:payments` for one table, topic or address. */
export type StepPattern = string;
/** One rule about the order things happen in. See the README for its three shapes. */
export interface OrderRule {
  id: string;
  says?: string;
  never?: StepPattern[];
  inside?: 'transaction';
  before?: StepPattern[];
  need?: StepPattern[];
  together?: StepPattern[];
  entry?: ('route' | 'consumer' | 'job' | 'event' | 'function')[];
  except?: StepPattern[];
  off?: boolean;
}
/** A finding that was looked at and is fine, with the reason. */
export interface Accepted {
  rule: string;
  in: string;
  because: string;
}
export interface OrderSettings {
  rules?: OrderRule[];
  accept?: Accepted[];
}

export interface ImpactGraph {
  schema: typeof SCHEMA;
  services: string[];
  nodes: ImpactNode[];
  edges: ImpactEdge[];
  unresolved: Unresolved[];
  /** Explicit module limits, keyed by service then module. */
  limits?: Record<string, Record<string, string[]>>;
  /** Ordered steps by function ID. Graphs exported before 4.3 have none. */
  flows?: Record<string, FlowStep[]>;
  /** Each service's own order rules and accepted findings. */
  order?: Record<string, OrderSettings>;
}

export type Level = 'function' | 'class' | 'module' | 'service';
export type RenderFormat = 'text' | 'mermaid' | 'dot' | 'plantuml' | 'svg' | 'html' | 'json';
export interface TraceCall {
  from: string;
  to: string;
  /** Calls with different trace ids are independent. */
  trace?: string;
  /** Per-trace invocation ordinal, without external span ids. */
  invocation?: number;
}
