import * as fs from 'node:fs';
import * as path from 'node:path';
import { checkGraph, uncoveredNodes } from '../impact/check';
import { diffGraphs, mergeGraphs, readGraph } from '../impact/exchange';
import { changedFiles, scanRevision } from '../impact/git';
import type { ImpactEdge, ImpactGraph, ImpactNode, Level, RenderFormat } from '../impact/model';
import { affectedTests, deadCode, findPath, selectNodes, sliceGraph } from '../impact/query';
import { renderGraph } from '../impact/render';
import { describeImpact } from '../impact/summary';
import { clean } from '../impact/render/labels';
import { scanProject } from '../impact/scan';
import { compareTrace, readTrace, resolver } from '../impact/trace';

interface Options {
  path: string;
  service?: string;
  input?: string;
  format?: RenderFormat;
  json?: boolean;
  output?: string;
  level?: Level;
  depth?: string;
  full?: boolean;
  strict?: boolean;
  observed?: string;
  since?: string;
  before?: string;
}

const verbs = [
  'graph',
  'needs',
  'used-by',
  'path',
  'check',
  'sequence',
  'unused',
  'tests',
  'trace',
  'diff',
  'merge',
  'open',
  'init',
  'find',
];
const aliases = new Map([
  ['uses', 'needs'],
  ['callers', 'used-by'],
  ['why', 'path'],
  ['seq', 'sequence'],
  ['dead', 'unused'],
  ['recheck', 'trace'],
]);
const kinds = new Map<string, RenderFormat>([
  ['.json', 'json'],
  ['.svg', 'svg'],
  ['.html', 'html'],
  ['.dot', 'dot'],
  ['.puml', 'plantuml'],
  ['.mmd', 'mermaid'],
]);

function output(content: string, target?: string): void {
  const text = content.endsWith('\n') ? content : content + '\n';
  if (!target || target === '-') {
    process.stdout.write(text);
    return;
  }
  // Never replace another project file or follow an existing link.
  fs.writeFileSync(target, text, { flag: 'wx', mode: 0o600 });
  console.error('Wrote ' + target);
}

function select(graph: ImpactGraph, subject?: string): string[] {
  if (!subject)
    throw new Error(
      'Give a function, route, port, table, module or node ID. Try ddd impact find <name>.',
    );
  const nodes = selectNodes(graph, subject);
  if (!nodes.length)
    throw new Error('No matching node. Try ddd impact find <name> or a full node ID.');
  return nodes.map((n) => n.id);
}

function describe(node: ImpactNode): string {
  return node.id + (node.location ? `  ${node.location.file}:${node.location.line}` : '');
}

function describeLink(edge: ImpactEdge): string {
  return `${edge.from} → ${edge.to}  ${edge.kind} (${edge.evidence})  ${edge.location.file}:${edge.location.line}`;
}

function subset(graph: ImpactGraph, ids: Set<string>, edges: ImpactEdge[]): ImpactGraph {
  return {
    ...graph,
    nodes: graph.nodes.filter((n) => ids.has(n.id)),
    edges,
    unresolved: graph.unresolved.filter((u) => ids.has(u.from)),
  };
}

function init(options: Options): void {
  const file = path.join(__dirname, '..', 'templates', 'impact', 'contracts.ts.hbs');
  output(
    fs.readFileSync(file, 'utf8'),
    options.output ?? path.join(options.path, 'impact.contracts.ts'),
  );
}

export function impact(input: string[], options: Options): void {
  const words = [...input];
  const leading = words[0] ?? 'graph';
  const action = aliases.get(leading) ?? leading;
  const command = verbs.includes(action) ? action : 'graph';
  if (verbs.includes(action)) words.shift();

  const format = options.json
    ? 'json'
    : (options.format ??
      kinds.get(path.extname(options.output ?? '')) ??
      (command === 'open'
        ? 'html'
        : command === 'merge'
          ? 'json'
          : command === 'sequence'
            ? 'mermaid'
            : 'text'));
  if (options.json && options.format && options.format !== 'json')
    throw new Error('Choose --json or one --format.');
  if (options.strict && !['check', 'trace'].includes(command))
    throw new Error('Use --strict with check or trace.');
  if (options.since && !['tests', 'diff'].includes(command))
    throw new Error('Use --since with diff or tests.');
  if (options.before && command !== 'diff') throw new Error('Use --before with diff.');
  if (options.input && (options.service || command === 'merge' || options.since))
    throw new Error('Use an input graph on its own, or scan the source directly.');
  if (options.observed && !['trace', 'sequence'].includes(command))
    throw new Error('Use --observed with sequence or trace.');
  if (options.depth && !['graph', 'needs', 'used-by', 'sequence', 'open'].includes(command))
    throw new Error('Use --depth with a graph query.');
  const count =
    command === 'path'
      ? 2
      : ['merge', 'tests'].includes(command)
        ? Infinity
        : command === 'init'
          ? 0
          : 1;
  if (words.length > count)
    throw new Error(
      `Unexpected arguments. Use ddd impact --help. Quote a route containing spaces.`,
    );
  if (command === 'init') return init(options);
  const depth = options.depth == null ? undefined : Number(options.depth);
  if (depth !== undefined && (!Number.isSafeInteger(depth) || depth < 0 || !options.depth?.trim()))
    throw new Error('Depth must be a non-negative integer.');
  const report = (data: unknown, lines: string[]) => {
    if (format !== 'text' && format !== 'json')
      throw new Error('This report supports text and JSON.');
    const max = options.full ? lines.length : 60;
    const text = lines.slice(0, max);
    if (lines.length > max) text.push(`... ${lines.length - max} more. Use --full or --json.`);
    output(
      format === 'json' ? JSON.stringify(data, null, 2) : text.map(clean).join('\n'),
      options.output,
    );
  };
  const root = path.resolve(options.path);
  if (command === 'merge' && words.length < 2)
    throw new Error('Pass two or more JSON graphs exported with ddd impact --json.');
  const graph =
    command === 'merge'
      ? mergeGraphs(words.map(readGraph))
      : options.input
        ? readGraph(options.input)
        : scanProject(root, { service: options.service });
  const subject = command === 'merge' ? undefined : words[0];
  let view = graph;
  let focus: string | undefined;
  let observed: ReturnType<typeof readTrace> | undefined;
  switch (command) {
    case 'find': {
      const query = subject?.trim().toLowerCase() ?? '';
      const nodes = graph.nodes.filter(
        (n) => n.name.toLowerCase().includes(query) || n.id.toLowerCase().includes(query),
      );
      return report({ nodes }, [`${nodes.length} matching nodes`, ...nodes.map(describe)]);
    }
    case 'check': {
      const selected = subject ? sliceGraph(graph, select(graph, subject), 'down') : graph;
      const findings = checkGraph(selected, { strict: options.strict });
      const uncovered = uncoveredNodes(selected).length;
      const errors = findings.filter((f) => f.severity === 'error').length;
      if (errors && options.strict) process.exitCode = 1;
      return report({ errors, uncovered, findings }, [
        `${errors} contract errors, ${uncovered} functions without declarations. Unknown dependencies are reported separately.`,
        ...findings.flatMap((f) => [
          `${f.severity}  ${f.node}  ${f.message}${f.location ? '  ' + f.location.file + ':' + f.location.line : ''}`,
          ...(f.path ?? []).map((edge) => '  ' + describeLink(edge)),
        ]),
      ]);
    }
    case 'trace': {
      const file = options.observed ?? subject;
      if (!file || (options.observed && subject))
        throw new Error('Use ddd impact trace calls.json or --observed calls.json.');
      const result = compareTrace(graph, readTrace(file));
      if (options.strict && (result.unexpected.length || result.outOfOrder.length))
        process.exitCode = 1;
      return report(result, [
        `${result.matched}/${result.total} observed calls matched. ${result.unexpected.length} unexpected, ${result.outOfOrder.length} out of order, ${result.unknown.length} unknown.`,
        ...(['unexpected', 'outOfOrder', 'unknown'] as const).flatMap((k) =>
          result[k].map((c) => `${k}  ${c.from} → ${c.to}`),
        ),
      ]);
    }
    case 'unused': {
      const included = subject ? new Set(select(graph, subject)) : undefined;
      const candidates = deadCode(graph).filter((n) => !included || included.has(n.id));
      return report({ candidates, unresolved: graph.unresolved.length }, [
        `${candidates.length} candidates with no known caller. Review dynamic entry points before removing code.`,
        ...candidates.map(describe),
      ]);
    }
    case 'tests': {
      const files = options.since
        ? changedFiles(root, options.since)
        : words.map((file) =>
            path.relative(root, path.resolve(root, file)).split(path.sep).join('/'),
          );
      if (options.since && words.length) throw new Error('Supply files or --since, not both.');
      if (!options.since && !files.length)
        throw new Error('Give changed files or --since <git-ref>.');
      const tests = affectedTests(graph, files);
      return report({ files, tests, advisory: true }, [
        `${tests.length} candidate tests for ${files.length} changed files. Keep the required suite.`,
        ...tests.map(describe),
      ]);
    }
    case 'diff': {
      if ([options.since, options.before, subject].filter(Boolean).length !== 1)
        throw new Error('Use diff --since <git-ref> or diff --before <previous.json>.');
      const before = options.since
        ? scanRevision(root, options.since, graph.services[0]!)
        : readGraph((options.before ?? subject)!);
      const delta = diffGraphs(before, graph);
      return report(delta, [
        `Dependencies +${delta.added.length} −${delta.removed.length}, nodes +${delta.addedNodes.length} −${delta.removedNodes.length}.`,
        ...delta.added.map((e) => '+ ' + describeLink(e)),
        ...delta.removed.map((e) => '- ' + describeLink(e)),
        ...delta.addedNodes.map((n) => '+ ' + describe(n)),
        ...delta.removedNodes.map((n) => '- ' + describe(n)),
      ]);
    }
    case 'path': {
      const start = select(graph, subject);
      const target = select(graph, words[1]);
      const edges = findPath(graph, start, target);
      if (!edges) throw new Error('No known path. Unresolved calls can hide a connection.');
      focus = edges[0]?.from ?? start.find((id) => target.includes(id));
      view = subset(graph, new Set([focus!, ...edges.map((e) => e.to)]), edges);
      break;
    }
    case 'merge':
      break;
    default: {
      if (command === 'sequence' && options.observed) {
        const resolve = resolver(graph.nodes);
        observed = readTrace(options.observed).map((call) => ({
          ...call,
          from: resolve(call.from) ?? '',
          to: resolve(call.to) ?? '',
        }));
      }
      if (
        !subject &&
        (['needs', 'used-by'].includes(command) || (command === 'sequence' && !observed))
      )
        select(graph);
      if (subject) {
        const ids = select(graph, subject);
        if (command === 'sequence' && ids.length !== 1)
          throw new Error('Select one entry point for a sequence.');
        if (ids.length === 1) focus = ids[0];
        const direction =
          command === 'used-by'
            ? 'up'
            : command === 'needs' || command === 'sequence'
              ? 'down'
              : 'both';
        if (
          command !== 'sequence' &&
          format === 'text' &&
          !options.level &&
          !options.full &&
          leading !== 'graph'
        ) {
          return output(describeImpact(graph, ids, direction, depth), options.output);
        }
        view = sliceGraph(graph, ids, direction, depth);
      } else if (depth !== undefined) throw new Error('Supply a starting node to use --depth.');
    }
  }
  const level =
    options.level ?? (!subject && format === 'text' && command === 'graph' ? 'module' : 'function');
  const rendered = renderGraph(view, {
    format,
    level,
    root: focus,
    sequence: command === 'sequence',
    full: options.full,
    observed,
  });
  output(rendered, options.output ?? (command === 'open' ? 'ddd-impact.html' : undefined));
}
