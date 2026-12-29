import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { scanProject } from './scan';
import type { ImpactGraph } from './model';

const maxBuffer = 256 * 1024 * 1024;

function git(root: string, args: string[], input?: string): Buffer {
  try {
    return execFileSync('git', ['--no-pager', '--no-optional-locks', '-C', root, ...args], {
      input,
      stdio: ['pipe', 'pipe', 'pipe'],
      maxBuffer,
    });
  } catch {
    throw new Error(
      `Could not run git ${args[0]}. Check the project, revision and available history.`,
    );
  }
}

function revision(root: string, ref: string): string {
  const sha = git(root, ['rev-parse', '--verify', '--end-of-options', ref + '^{commit}'])
    .toString()
    .trim();
  if (!/^[a-f0-9]{40,64}$/.test(sha)) throw new Error('Expected a Git commit.');
  return sha;
}

export function changedFiles(root: string, ref: string): string[] {
  const diff = git(root, [
    'diff',
    '--no-ext-diff',
    '--no-textconv',
    '--relative',
    '--no-renames',
    '--name-only',
    '-z',
    revision(root, ref),
    '--',
    '.',
  ]);
  const added = git(root, ['ls-files', '--others', '--exclude-standard', '-z', '--', '.']);
  return [
    ...new Set([diff, added].flatMap((b) => b.toString().split('\0')).filter(Boolean)),
  ].sort();
}

/** Use regular Git blobs only. No checkout, hooks, clean filters, package installation or scripts. */
export function scanRevision(root: string, ref: string, service: string): ImpactGraph {
  const tree = git(root, ['ls-tree', '-r', '-z', revision(root, ref), '--', '.']).toString();
  const files: { file: string; id: string }[] = [];
  for (const row of tree.split('\0')) {
    const entry = /^100(?:644|755) blob ([0-9a-f]+)\t(.+)$/.exec(row);
    if (!entry) continue;
    const file = entry[2]!;
    const segments = file.split('/');
    const name = segments.pop()!;
    if (
      segments.some(
        (s) =>
          s.startsWith('.') ||
          ['dist', 'build', 'out', 'tmp', 'coverage', 'node_modules', 'vendor'].includes(s),
      )
    )
      continue;
    if (
      !/^(?:(?:\.dddrc|package|tsconfig(?:\.[\w-]+)?)\.json|schema\.prisma)$/.test(name) &&
      !/\.[cm]?tsx?$/.test(name)
    )
      continue;
    if (/[\\:\x00-\x1f]/.test(file) || path.isAbsolute(file) || segments.some((s) => !s))
      throw new Error('Unsafe source path in Git revision.');
    files.push({ file, id: entry[1]! });
  }
  if (!files.length) throw new Error('No source files in that revision. Check --path and --since.');
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ddd-impact-'));
  try {
    for (let index = 0; index < files.length; index += 200) {
      const group = files.slice(index, index + 200);
      const data = git(root, ['cat-file', '--batch'], group.map((f) => f.id + '\n').join(''));
      let offset = 0;
      for (const { id, file } of group) {
        const end = data.indexOf(10, offset);
        const [found, type, size] = data.toString('ascii', offset, end).split(' ');
        const length = Number(size);
        if (
          end < offset ||
          found !== id ||
          type !== 'blob' ||
          !Number.isSafeInteger(length) ||
          length < 0 ||
          end + 1 + length >= data.length
        )
          throw new Error('Incomplete source blob in Git revision.');
        const target = path.join(folder, file);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, data.subarray(end + 1, end + 1 + length), {
          flag: 'wx',
          mode: 0o600,
        });
        offset = end + length + 2;
      }
    }
    return scanProject(folder, { service });
  } finally {
    fs.rmSync(folder, { force: true, recursive: true });
  }
}
