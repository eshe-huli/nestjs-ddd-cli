import { spawn } from 'child_process';
import * as fs from 'fs';
import * as https from 'https';
import * as os from 'os';
import * as path from 'path';
import chalk from 'chalk';
import { isNewerVersion } from './dependency.utils';

const PACKAGE_NAME = 'nestjs-ddd-cli';
const DAY = 24 * 60 * 60 * 1000;

interface UpdateCache {
  checkedAt: number;
  latest: string | null;
}

export function updateCachePath(): string {
  const base = process.env['XDG_CACHE_HOME'] || path.join(os.homedir(), '.cache');
  return path.join(base, PACKAGE_NAME, 'update-check.json');
}

/** The latest published version, read from the npm registry without spawning npm. */
export function fetchLatestVersion(timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const request = https.get(
      `https://registry.npmjs.org/${PACKAGE_NAME}/latest`,
      { headers: { accept: 'application/json' }, timeout: timeoutMs },
      (response) => {
        if (response.statusCode !== 200) {
          response.resume();
          reject(new Error(`The npm registry answered ${response.statusCode}`));
          return;
        }
        let body = '';
        response.setEncoding('utf-8');
        response.on('data', (chunk: string) => (body += chunk));
        response.on('end', () => {
          try {
            const version: unknown = JSON.parse(body).version;
            if (typeof version !== 'string') throw new Error('The registry answer has no version');
            resolve(version);
          } catch (error) {
            reject(error as Error);
          }
        });
      },
    );
    request.on('timeout', () =>
      request.destroy(new Error('The npm registry did not answer in time')),
    );
    request.on('error', reject);
  });
}

function readCache(file: string): UpdateCache | null {
  try {
    const cache = JSON.parse(fs.readFileSync(file, 'utf-8')) as Partial<UpdateCache>;
    return typeof cache.checkedAt === 'number'
      ? {
          checkedAt: cache.checkedAt,
          latest: typeof cache.latest === 'string' ? cache.latest : null,
        }
      : null;
  } catch {
    return null;
  }
}

export function writeUpdateCache(file: string, cache: UpdateCache): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(cache));
}

/**
 * Tells the user about a newer release found by an earlier check, and
 * refreshes that check in a detached process at most once a day. It never
 * delays, fails or clutters a command: nothing runs in CI, when
 * NO_UPDATE_NOTIFIER is set, or when stderr is not a terminal.
 */
export function notifyOfUpdate(currentVersion: string): void {
  if (process.env['CI'] || process.env['NO_UPDATE_NOTIFIER'] || !process.stderr.isTTY) {
    return;
  }
  const file = updateCachePath();
  const cache = readCache(file);
  if (cache?.latest && isNewerVersion(cache.latest, currentVersion)) {
    process.stderr.write(
      chalk.yellow(
        `nestjs-ddd-cli ${cache.latest} is available (you have ${currentVersion}). Run: ddd update\n`,
      ),
    );
  }
  if (cache !== null && Date.now() - cache.checkedAt < DAY) {
    return;
  }
  try {
    // Claim today's check first, so parallel commands start one refresh.
    writeUpdateCache(file, { checkedAt: Date.now(), latest: cache?.latest ?? null });
    spawn(process.execPath, [path.join(__dirname, 'update-check-worker.js'), file], {
      detached: true,
      stdio: 'ignore',
    }).unref();
  } catch {
    // A read-only home or a missing worker: skip the check.
  }
}
