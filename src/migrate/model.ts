/** Paths in migration plans are relative to the selected project, using forward slashes. */
export interface MigrationIssue {
  severity: 'error' | 'warning';
  file: string;
  line?: number;
  reason: string;
}

export interface ModuleMove {
  from: string;
  to: string;
  role: string;
}

export interface LayoutPlan {
  moves: ModuleMove[];
  issues: MigrationIssue[];
}

export interface RewriteResult {
  /** Only changed text, keyed by file path BEFORE the moves. */
  updates: Map<string, string>;
  issues: MigrationIssue[];
  resolved: number;
  rewritten: number;
  /** Workspace paths rebased lexically, never read or counted as resolved. */
  rebased: number;
}
