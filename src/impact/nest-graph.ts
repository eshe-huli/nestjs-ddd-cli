import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { Location } from './model';
import type { NestInjection } from './nest-probe';
import { decorators, identifier } from './reader/source';
import { indexProject } from './scan';

interface Disagreement {
  class: string;
  argument: string;
  /** The class each side says answers; null when that side names none. */
  source: string | null;
  nest: string | null;
  location: Location;
}
export interface NestComparison {
  service: string;
  /** Constructor arguments both sides know. */
  compared: number;
  agree: number;
  /** Values and factories: NestJS can't name the class behind them either. */
  unnamed: number;
  disagree: Disagreement[];
  /** Classes of the service NestJS never creates: declared, but in no module. */
  notInNest: string[];
}

/** Asks the service's own NestJS for its graph. The only part of impact that loads the service: it
 * runs the built module file in a process of its own, which creates no provider and opens nothing. */
export function askNest(root: string, file: string): NestInjection[] {
  const module = path.resolve(root, file);
  if (!fs.existsSync(module))
    throw new Error(`${file} does not exist. Build the service first, or name its module file.`);
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ddd-nest-'));
  const answer = path.join(folder, 'graph.json');
  try {
    const run = spawnSync(
      process.execPath,
      [path.join(__dirname, 'nest-probe.js'), module, answer],
      { cwd: root, encoding: 'utf8', timeout: 120_000 },
    );
    if (run.status !== 0) {
      const said = (run.stderr || run.error?.message || '').replace(/\u001b\[[0-9;]*m/g, '');
      const lines = said
        .split('\n')
        .map((line) => line.replace(/^\[Nest\].*?\bERROR\b\s*(\[\w+\]\s*)?/, ''))
        .filter((line) => line.trim() && !/^\s+at /.test(line));
      throw new Error(`NestJS could not work out its graph.\n${lines.slice(0, 6).join('\n')}`);
    }
    return JSON.parse(fs.readFileSync(answer, 'utf8')) as NestInjection[];
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
}

/** Compares each constructor argument read from the source with what NestJS hands in. */
export function compareWithNest(
  root: string,
  nest: NestInjection[],
  options: { service?: string } = {},
): NestComparison {
  const { project, graph, providers, classes } = indexProject(root, options);
  const result: NestComparison = {
    service: project.service,
    compared: 0,
    agree: 0,
    unnamed: 0,
    disagree: [],
    notInNest: [],
  };
  const known = new Map<string, Map<number, NestInjection>>();
  for (const injection of nest) {
    const mine = known.get(injection.class) ?? new Map<number, NestInjection>();
    known.set(injection.class, mine.set(injection.index, injection));
  }
  for (const cls of classes) {
    const name = cls.name?.text;
    const injected = name && decorators(cls, graph.checker).length ? providers.injected(cls) : [];
    if (!name || !injected.length) continue;
    const mine = known.get(name);
    if (!mine) {
      // NestJS makes middleware when a module configures it, not from a list of providers.
      const middleware = cls.heritageClauses?.some((clause) =>
        clause.types.some((type) => identifier(type.expression) === 'NestMiddleware'),
      );
      if (!middleware) result.notInNest.push(name);
      continue;
    }
    injected.forEach((argument, index) => {
      const real = mine.get(index);
      if (!real) return;
      if (real.to === null && !argument.classes.length) {
        result.unnamed++;
        return;
      }
      result.compared++;
      // A class of a package has a name in NestJS and only a type name in the source.
      const answers =
        argument.classes.length || argument.bound ? argument.classes : [argument.name];
      if (real.to !== null && answers.includes(real.to)) result.agree++;
      else
        result.disagree.push({
          class: name,
          argument: argument.name,
          source: answers.join(' or ') || null,
          nest: real.to,
          location: argument.location,
        });
    });
  }
  return result;
}
