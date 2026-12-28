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
    for (const item of [...errors, ...(options.full ? warnings : warnings.slice(0, 8))]) {
      console.log(
        `${item.severity}  ${item.file}${item.line ? ':' + item.line : ''}  ${item.reason}`,
      );
    }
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
