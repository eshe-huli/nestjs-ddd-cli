import type { MigrationOptions } from '../migrate/plan';
import { migrationPlan } from '../migrate/plan';

interface Options extends MigrationOptions {
  apply?: boolean;
  dryRun?: boolean;
  expect?: string;
  json?: boolean;
  format?: 'json' | 'text';
  full?: boolean;
}

/** Preview is the default. This command never opens a database or runs the subject project. */
export function migrate(options: Options): void {
  const json = options.json || options.format === 'json';
  try {
    if (options.apply && options.dryRun) throw new Error('Choose either --apply or --dry-run.');
    if (options.expect && !options.apply) throw new Error('Use --expect with --apply.');
    const { report, apply } = migrationPlan(options);
    let applied = false;
    if (options.apply && !report.errors) {
      apply(options.expect);
      applied = true;
    }
    if (report.errors) process.exitCode = 1;
    if (json) {
      console.log(JSON.stringify({ ...report, applied }, null, 2));
      return;
    }
    const status = report.errors ? 'Blocked' : applied ? 'Applied' : 'Preview';
    console.log(
      `${status}  Layout ${report.layout.from} → ${report.layout.to}  (${report.foundation} foundation)`,
    );
    console.log(
      `${report.moves.length} moves, ${report.imports.rewritten} of ${report.imports.resolved} resolved references rewritten, ${report.registries.length} module and registry edits.`,
    );
    if (report.imports.rebased)
      console.log(
        `${report.imports.rebased} relative paths rebased outside the project. Check them in the workspace.`,
      );
    if (!report.changes.length && !report.errors) console.log('Already up to date.');
    const listed = new Set(report.moves.flatMap((m) => [m.from, m.to]));
    const lines = [
      ...report.moves.map((m) => `  ${m.from} → ${m.to}  (${m.role})`),
      ...report.changes.filter((c) => !listed.has(c.file)).map((c) => `  ${c.action}  ${c.file}`),
    ];
    for (const line of options.full ? lines : lines.slice(0, 12)) console.log(line);
    if (!options.full && lines.length > 12)
      console.log(`  ... ${lines.length - 12} more. Use --full or --json to review every path.`);
    const warnings = report.issues.filter((i) => i.severity === 'warning');
    const errors = report.issues.filter((i) => i.severity === 'error');
    const groups = new Map<string, { first: (typeof warnings)[number]; count: number }>();
    for (const item of warnings) {
      const group = groups.get(item.reason);
      if (group) group.count++;
      else groups.set(item.reason, { first: item, count: 1 });
    }
    const grouped = !options.full && warnings.length > 8;
    const examples = grouped ? Array.from(groups.values(), (group) => group.first) : warnings;
    for (const item of [...errors, ...examples]) {
      const count = grouped && item.severity === 'warning' ? groups.get(item.reason)?.count : 1;
      const suffix = count && count > 1 ? ` (${count} occurrences)` : '';
      console.log(
        `${item.severity}  ${item.file}${item.line ? ':' + item.line : ''}  ${item.reason}${suffix}`,
      );
    }
    if (grouped && groups.size < warnings.length)
      console.log('Use --full or --json to see every warning location.');
    console.log(
      `${errors.length} errors, ${warnings.length} warnings. ${applied ? 'Check your diff and run the project checks.' : 'No files changed.'}`,
    );
    if (!applied && !errors.length && report.changes.length) {
      console.log(`Apply with the same options plus --apply --expect ${report.planId}`);
    }
  } catch (error) {
    if (!json) throw error;
    console.log(JSON.stringify({ applied: false, error: (error as Error).message }));
    process.exitCode = 1;
  }
}
