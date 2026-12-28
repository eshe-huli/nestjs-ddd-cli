import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { TextDecoder } from 'node:util';
import type { MigrationIssue } from './model';

export interface Snapshot {
  files: Map<string, string>;
  modes: Map<string, number>;
  issues: MigrationIssue[];
}

const excluded = new Set([
  '.git',
  '.svn',
  '.hg',
  '.next',
  '.nuxt',
  '.yarn',
  '.pnpm',
  '.turbo',
  '.cache',
  '.ddd',
  '.idea',
  '.vscode',
  'dist',
  'node_modules',
  'coverage',
  'vendor',
  'build',
  'out',
]);
const source = /\.(?:[cm]?[jt]sx?|sh|bash)$/i;
const config =
  /^(?:\.dddrc\.json|package\.json|(?:ts|js)config(?:\..+)?\.jsonc?|nest-cli\.json|jest[^/]*\.json|.+\.Dockerfile|Dockerfile(?:\..+)?|\.gitlab-ci\.ya?ml)$/i;
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

export function relativePath(value: string): string {
  if (
    !value ||
    path.posix.isAbsolute(value) ||
    /[\\:\x00-\x1f]/.test(value) ||
    value
      .split('/')
      .some(
        (s) => !s || s === '.' || s === '..' || excluded.has(s) || s.startsWith('.ddd-migrate-'),
      )
  ) {
    throw new Error('Expected a normalized project-relative source path.');
  }
  return value;
}

export function readText(file: string): string {
  const entry = fs.lstatSync(file);
  if (!entry.isFile() || entry.size > 32 * 1024 * 1024)
    throw new Error(`Expected a regular source file of 32 MiB or less: ${file}`);
  const bytes = fs.readFileSync(file);
  if (bytes.includes(0)) throw new Error(`Cannot migrate binary source: ${file}`);
  return utf8.decode(bytes);
}

/** No module loading, config evaluation, symlink traversal or shell commands. */
export function snapshot(root: string, modules: string, adopted: string[]): Snapshot {
  const files = new Map<string, string>();
  const modes = new Map<string, number>();
  const issues: MigrationIssue[] = [];
  const roots = [modules, ...adopted];
  function visit(dir: string): void {
    const folder = path.join(root, dir);
    for (const name of fs.readdirSync(folder).sort()) {
      const file = path.posix.join(dir, name);
      const inside = roots.some((base) => file === base || file.startsWith(base + '/'));
      if (name.startsWith('.ddd-migrate-') && !dir) {
        throw new Error(
          `Previous migration workspace found: ${name}. Inspect its backups before retrying.`,
        );
      }
      if (!inside && excluded.has(name)) continue;
      const info = fs.lstatSync(path.join(root, file));
      if (info.isSymbolicLink() || (inside && (name === '.git' || excluded.has(name)))) {
        if (
          inside ||
          roots.some((base) => base.startsWith(file + '/')) ||
          source.test(name) ||
          config.test(name)
        ) {
          issues.push({
            file,
            severity: 'error',
            reason: 'A symbolic link or nested project cannot be safely migrated.',
          });
        }
        continue;
      }
      if (info.isDirectory()) {
        if (inside && fs.existsSync(path.join(root, file, '.git'))) {
          issues.push({
            file,
            severity: 'error',
            reason: 'Specify a single project, excluding nested repositories.',
          });
        } else if (!inside && fs.existsSync(path.join(root, file, '.git'))) {
          continue;
        } else visit(file);
        continue;
      }
      const isText =
        source.test(name) ||
        config.test(name) ||
        (file.startsWith('.gitlab/') && /\.ya?ml$/.test(name));
      if (!isText && !inside) continue;
      if (!info.isFile()) {
        issues.push({ file, severity: 'error', reason: 'Expected a regular source file.' });
        continue;
      }
      // Assets take part in collision detection, never rewrite or decode unrelated binary data.
      if (!isText) {
        files.set(file, '');
        continue;
      }
      try {
        relativePath(file);
        files.set(file, readText(path.join(root, file)));
        modes.set(file, info.mode & 0o777);
      } catch {
        issues.push({
          file,
          severity: 'error',
          reason: 'Unreadable or unsupported UTF-8 source file.',
        });
      }
    }
  }
  visit('');
  return { files, modes, issues };
}

export function fingerprint(before: Snapshot, edits: ReadonlyMap<string, string | null>): string {
  const hash = createHash('sha256');
  hash.update('ddd.migrate/v1\n');
  for (const key of [...before.files.keys()].sort()) {
    hash.update(JSON.stringify([key, before.modes.get(key), before.files.get(key)]) + '\n');
  }
  for (const key of [...edits.keys()].sort())
    hash.update(JSON.stringify([key, edits.get(key)]) + '\n');
  return hash.digest('hex');
}

/** Check every component, including previously nonexistent destination parents. */
function inspect(root: string, file: string, original: Snapshot): void {
  let current = root;
  const parts = relativePath(file).split('/');
  for (const [i, part] of parts.entries()) {
    current = path.join(current, part);
    const info = fs.lstatSync(current, { throwIfNoEntry: false });
    if (!info) {
      if (original.files.has(file)) throw new Error(`Source disappeared: ${file}`);
      return;
    }
    if (i < parts.length - 1) {
      if (!info.isDirectory()) throw new Error(`Unsafe directory for ${file}`);
    } else if (
      !info.isFile() ||
      !original.modes.has(file) ||
      info.nlink !== 1 ||
      original.modes.get(file) !== (info.mode & 0o777) ||
      readText(current) !== original.files.get(file)
    ) {
      throw new Error(`Changed, linked or occupied path: ${file}`);
    }
  }
}

export function preflight(
  root: string,
  original: Snapshot,
  edits: ReadonlyMap<string, string | null>,
): void {
  const planned = new Set<string>();
  for (const file of edits.keys()) {
    const folded = file.normalize('NFC').toLowerCase();
    if (planned.has(folded)) throw new Error(`Case or normalization conflict: ${file}`);
    planned.add(folded);
    inspect(root, file, original);
  }
  for (const name of planned) {
    for (let dir = path.posix.dirname(name); dir !== '.'; dir = path.posix.dirname(dir)) {
      if (planned.has(dir)) throw new Error(`File and directory conflict: ${dir}`);
    }
  }
}

function prune(paths: Set<string>): void {
  for (const dir of [...paths].sort((a, b) => b.length - a.length)) {
    try {
      fs.rmdirSync(dir);
    } catch {
      /* A directory with existing contents always stays. */
    }
  }
}

/** Stage all output on the same filesystem, then install without overwriting any new files.
 * Restore exact original inodes on a failed write. A backup is kept if restoration itself fails. */
export function applyEdits(
  root: string,
  before: Snapshot,
  edits: ReadonlyMap<string, string | null>,
  destinationModes: ReadonlyMap<string, number>,
  modules: string,
): void {
  if (!edits.size) return;
  preflight(root, before, edits);
  const temp = fs.mkdtempSync(path.join(root, '.ddd-migrate-'));
  const saved = new Map<string, string>();
  const staged = new Map<string, string>();
  const created = new Set<string>();
  const empty = new Set<string>();
  const installed: string[] = [];
  let keep = false;
  try {
    for (const [file, text] of edits) {
      if (text === null) continue;
      const stage = path.join(temp, 'new-' + staged.size);
      fs.writeFileSync(stage, text, { flag: 'wx' });
      fs.chmodSync(stage, destinationModes.get(file) ?? before.modes.get(file) ?? 0o644);
      staged.set(file, stage);
    }
    for (const [file, text] of edits) {
      if (!before.files.has(file)) continue;
      inspect(root, file, before);
      const target = path.join(root, file);
      const backup = path.join(temp, 'original', file);
      fs.mkdirSync(path.dirname(backup), { recursive: true });
      fs.renameSync(target, backup);
      saved.set(file, backup);
      if (readText(backup) !== before.files.get(file)) throw new Error(`Concurrent edit: ${file}`);
      if (text === null) {
        let dir = path.posix.dirname(file);
        while (dir !== '.' && dir !== modules) {
          empty.add(path.join(root, dir));
          dir = path.posix.dirname(dir);
        }
      }
    }
    for (const [file, stage] of staged) {
      const target = path.join(root, file);
      let parent = root;
      for (const part of file.split('/').slice(0, -1)) {
        parent = path.join(parent, part);
        const info = fs.lstatSync(parent, { throwIfNoEntry: false });
        if (!info) {
          fs.mkdirSync(parent);
          created.add(parent);
        } else if (!info.isDirectory()) throw new Error(`Unsafe parent of ${file}`);
      }
      fs.linkSync(stage, target);
      installed.push(file);
    }
    for (const file of installed)
      if (readText(path.join(root, file)) !== edits.get(file))
        throw new Error(`Write verification failed for ${file}`);
    prune(empty);
  } catch (error) {
    for (const file of installed.reverse()) {
      try {
        const target = path.join(root, file);
        const stage = staged.get(file);
        if (
          !stage ||
          fs.lstatSync(stage).ino !== fs.lstatSync(target).ino ||
          readText(target) !== edits.get(file)
        ) {
          keep = true;
          continue;
        }
        fs.unlinkSync(target);
      } catch {
        keep = true;
      }
    }
    for (const [file, backup] of saved) {
      try {
        fs.linkSync(backup, path.join(root, file));
      } catch {
        keep = true;
      }
    }
    prune(created);
    if (keep)
      throw new Error(
        `Concurrent edit or restore failure. Original files preserved under ${temp}/original.`,
      );
    throw error;
  } finally {
    if (!keep) fs.rmSync(temp, { recursive: true, force: true });
  }
}
