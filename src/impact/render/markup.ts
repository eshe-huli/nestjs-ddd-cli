import type { ImpactGraph } from '../model';
import { caption, clean, frameName, heading, label, where } from './labels';
import type { Link, View } from './view';

export function textReport(graph: ImpactGraph, view: View, full?: boolean) {
  const { nodes, edges, steps } = view;
  const names = new Map(nodes.map((node) => [node.key, label(node)]));
  const lines = [heading(view), ...view.notes];
  const describe = (link: Link) =>
    [names.get(link.from), '→', names.get(link.to), '·', caption(link), where(link.location)]
      .filter(Boolean)
      .join(' ');
  if (steps) {
    let depth = 0;
    for (const step of steps) {
      if (step.type === 'message')
        lines.push('  '.repeat(Math.min(depth, 40)) + describe(step.link));
      else {
        if (step.type !== 'begin') depth--;
        const marker = step.type === 'next' ? (step.frame.kind === 'par' ? 'and ' : 'else ') : '';
        lines.push(
          '  '.repeat(Math.min(depth, 40)) +
            (step.type === 'end'
              ? 'end'
              : marker
                ? marker + clean(step.frame.label)
                : frameName(step.frame)),
        );
        if (step.type !== 'end') depth++;
      }
    }
    if (!edges.length) lines.push(`No calls found${nodes[0] ? ' from ' + label(nodes[0]) : ''}.`);
  } else {
    for (const node of nodes) {
      lines.push(
        [
          node.key === view.root ? '*' : '',
          node.kind,
          node.id ?? label(node),
          node.members > 1 && `(${node.members} members)`,
          where(node.location),
        ]
          .filter(Boolean)
          .join(' '),
      );
    }
    if (edges.length) lines.push('');
    for (const edge of edges) lines.push(describe(edge));
  }
  const unresolved = full ? graph.unresolved : graph.unresolved.slice(0, 30);
  for (const item of unresolved)
    lines.push(`? ${clean(item.from)} · ${clean(item.reason)} ${where(item)}`);
  if (unresolved.length < graph.unresolved.length)
    lines.push('Use --full for all unresolved references.');
  return lines.join('\n');
}

// Mermaid's entity syntax keeps punctuation in a label out of its grammar.
// PlantUML Unicode escapes also prevent directives, links and Creole markup.
function quoted(value: string, plant: boolean) {
  return clean(value).replace(/[^\p{L}\p{N} ._-]/gu, (character) => {
    const code = character.codePointAt(0)!;
    return plant ? `<U+${code.toString(16).padStart(4, '0')}>` : `#${code};`;
  });
}

function sequence(view: View, plant: boolean): string[] {
  const rows = view.nodes.map((node) => {
    const name = quoted(label(node), plant);
    return plant ? `participant "${name}" as ${node.key}` : `participant ${node.key} as ${name}`;
  });
  for (const step of view.steps ?? []) {
    if (step.type === 'message') {
      const edge = step.link;
      const arrow = plant ? (edge.async ? '->>' : '->') : edge.async ? '-)' : '->>';
      rows.push(`${edge.from}${arrow}${edge.to}: ${quoted(caption(edge), plant)}`);
    } else if (step.type === 'end') rows.push('end');
    else {
      const { kind, label } = step.frame;
      if (step.type === 'next') {
        rows.push((kind === 'par' && !plant ? 'and ' : 'else ') + quoted(label, plant));
      } else if (kind === 'afterCommit' || kind === 'transaction' || kind === 'trace') {
        const caption = quoted(frameName(step.frame), plant);
        if (plant) rows.push('group ' + caption);
        else
          rows.push('rect rgb(235, 242, 255)', 'Note over ' + view.nodes[0]!.key + ': ' + caption);
      } else rows.push(kind + ' ' + quoted(label, plant));
    }
  }
  if (rows.length === 0) rows.push('participant Empty');
  return rows;
}

function graph(view: View, plant: boolean): string[] {
  const rows = view.nodes.map((node) => {
    const name = quoted(label(node), plant);
    return plant ? `rectangle "${name}" as ${node.key}` : `${node.key}["${name}"]`;
  });
  for (const edge of view.edges) {
    const text = quoted(caption(edge), plant);
    const dashed = edge.async || edge.evidence === 'inferred' || edge.evidence === 'possible';
    rows.push(
      plant
        ? `${edge.from} ${dashed ? '..>' : '-->'} ${edge.to} : ${text}`
        : `${edge.from} ${dashed ? '-.->' : '-->'}|"${text}"| ${edge.to}`,
    );
  }
  if (!rows.length) rows.push(plant ? 'rectangle "No nodes" as Empty' : 'Empty["No nodes"]');
  return rows;
}

export function markup(view: View, plant: boolean) {
  const lines = [plant ? '@startuml' : view.steps ? 'sequenceDiagram' : 'flowchart LR'];
  if (plant && !view.steps) lines.push('left to right direction');
  const rows = view.steps ? sequence(view, plant) : graph(view, plant);
  for (const row of rows) lines.push('  ' + row);
  if (view.notes.length) {
    const text = quoted(view.notes.join(' '), plant);
    if (plant) lines.push('footer ' + text);
    else if (view.steps) lines.push(`  Note over ${view.nodes[0]?.key ?? 'Empty'}: ${text}`);
    else lines.push(`  Info["${text}"]`);
  }
  if (plant) lines.push('@enduml');
  return lines.join('\n');
}

export function dot(view: View) {
  const rows = ['digraph impact {', '  rankdir=LR;', '  node [shape=box];'];
  if (view.notes.length) rows.push(`  label=${JSON.stringify(view.notes.join(' '))};`);
  for (const node of view.nodes) {
    rows.push(`  ${node.key} [label=${JSON.stringify(label(node))}];`);
  }
  function relation(edge: Link, title: string) {
    const style = edge.async ? ', style=dashed' : '';
    rows.push(`  ${edge.from} -> ${edge.to} [label=${JSON.stringify(title)}${style}];`);
  }
  if (view.steps) {
    // Preserve every frame in the stream without copying the entire ancestry
    // into each label. A deeply nested sequence must stay linear in size.
    const frames: string[] = [];
    let index = 0;
    for (const step of view.steps) {
      if (step.type === 'message') {
        const context =
          frames.length > 3 ? [frames.length + ' frames', ...frames.slice(-2)] : frames;
        relation(step.link, [++index, ...context, caption(step.link)].join(' · '));
      } else {
        const frame = frameName(step.frame);
        rows.push('  // ' + step.type + ' ' + JSON.stringify(frame));
        if (step.type !== 'begin') frames.pop();
        if (step.type !== 'end') frames.push(frame);
      }
    }
  } else for (const edge of view.edges) relation(edge, caption(edge));
  rows.push('}');
  return rows.join('\n');
}
