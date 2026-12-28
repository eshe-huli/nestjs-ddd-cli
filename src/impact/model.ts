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
export interface ImpactGraph {
  schema: typeof SCHEMA;
  services: string[];
  nodes: ImpactNode[];
  edges: ImpactEdge[];
  unresolved: Unresolved[];
  /** Explicit module limits, keyed by service then module. */
  limits?: Record<string, Record<string, string[]>>;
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
