import { caption, clean, frameName, heading, label, where } from './labels';
import type { Link, Vertex, View } from './view';

export function escapeXml(text: string): string {
  return clean(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function short(value: string, max: number) {
  const chars = Array.from(value);
  if (chars.length <= max) return escapeXml(value);
  const half = Math.floor(max / 2);
  return escapeXml(chars.slice(0, half).join('') + '…' + chars.slice(-half).join(''));
}

const ink = '#192c38';
const muted = '#516576';
const paper = '#f8fafb';
const stepX = 388;
const box = 218;

function vertex(node: Vertex, x: number, y: number, view: View, interactive: boolean) {
  const title = escapeXml(
    [label(node), node.kind, where(node.location)].filter(Boolean).join(' · '),
  );
  const attributes = interactive ? `role="button" tabindex="0" aria-label="${title}"` : '';
  const root = node.key === view.root;
  const scope =
    node.kind +
    (node.scope ? ' · ' + node.scope : '') +
    (node.members > 1 ? ' ×' + node.members : '');
  return `<g data-node="${node.key}" ${attributes} transform="translate(${x},${y})">
<title>${title}</title>
<rect x="-109" y="-31" width="218" height="62" rx="7" stroke="${root ? '#2550aa' : '#bdcbd4'}" fill="${root ? '#edf3ff' : '#fff'}"/>
<text x="-96" y="-5" font-size="13" font-weight="600">${short(node.name, 26)}</text>
<text x="-96" y="15" fill="${muted}" font-size="12">${short(scope, 29)}</text></g>`;
}

function arrow(link: Link, path: string, title: string) {
  const dotted = link.evidence === 'possible' || link.evidence === 'inferred';
  const dash = link.async ? '7 4' : dotted ? '3 4' : 'none';
  const stroke = link.evidence === 'observed' ? '#08755f' : '#6b8191';
  return `<g data-from="${link.from}" data-to="${link.to}"><title>${escapeXml(title)}</title>
<path d="${path}" fill="none" stroke="${stroke}" stroke-width="1.6" stroke-dasharray="${dash}" marker-end="url(#tip)"/></g>`;
}

interface Point {
  x: number;
  y: number;
}

function columns(view: View) {
  const outgoing = new Map<string, Set<string>>();
  const destinations = new Set<string>();
  for (const link of view.edges) {
    if (!outgoing.has(link.from)) outgoing.set(link.from, new Set());
    outgoing.get(link.from)!.add(link.to);
    if (link.from !== link.to) destinations.add(link.to);
  }
  const ranks = new Map<string, number>();
  const levels: string[][] = [];
  const visit = (start: string) => {
    if (ranks.has(start)) return;
    const queue = new Set([start]);
    ranks.set(start, 0);
    for (const key of queue) {
      const rank = ranks.get(key)!;
      (levels[rank] ??= []).push(key);
      for (const target of outgoing.get(key) ?? []) {
        if (ranks.has(target)) continue;
        ranks.set(target, rank + 1);
        queue.add(target);
      }
    }
  };
  for (const node of view.nodes) if (!destinations.has(node.key)) visit(node.key);
  for (const node of view.nodes) visit(node.key);
  return levels;
}

function network(view: View, interactive: boolean) {
  const levels = columns(view);
  const pairs = new Map<string, Link[]>();
  for (const edge of view.edges) {
    const key = edge.from + '/' + edge.to;
    if (!pairs.has(key)) pairs.set(key, []);
    pairs.get(key)!.push(edge);
  }
  const points = new Map<string, Point>();
  levels.forEach((column, i) => {
    column.forEach((key, j) =>
      points.set(key, { x: 144 + i * stepX, y: (j + 0.5) / column.length }),
    );
  });
  const forward = new Map<number, Link[]>();
  for (const [edge] of pairs.values()) {
    if (!edge) continue;
    const x = points.get(edge.from)!.x;
    if (points.get(edge.to)!.x !== x + stepX) continue;
    if (!forward.has(x)) forward.set(x, []);
    forward.get(x)!.push(edge);
  }
  const gap = 24;
  let height = levels.reduce((max, column) => Math.max(max, column.length * 116), 116);
  for (const links of forward.values()) height = Math.max(height, (links.length + 1) * gap);
  for (const point of points.values()) point.y = Math.round(height * point.y);

  // Crossings often share the same midpoint. Give every caption its own row,
  // keeping it as close to the natural midpoint as the neighbouring rows allow.
  const rows = new Map<Link, number>();
  function middle(edge: Link) {
    return (points.get(edge.from)!.y + points.get(edge.to)!.y) / 2;
  }
  for (const links of forward.values()) {
    links.sort((left, right) => middle(left) - middle(right));
    let next = gap;
    links.forEach((edge, i) => {
      const row = Math.min(Math.max(next, middle(edge)), height - gap * (links.length - i));
      rows.set(edge, row);
      next = row + gap;
    });
  }
  const paths: string[] = [];
  const labels: string[] = [];
  let returns = 0;
  for (const links of pairs.values()) {
    const edge = links[0]!;
    const start = points.get(edge.from)!;
    const end = points.get(edge.to)!;
    const a = start.x + box / 2;
    const b = end.x - box / 2 - 6;
    let path: string;
    let x: number, y: number;
    if (start.x + stepX === end.x) {
      x = (a + b) / 2;
      y = rows.get(edge)!;
      path = `M${a} ${start.y} C${a + 18} ${start.y},${a + 18} ${y},${a + 30} ${y} H${b - 30} C${b - 18} ${y},${b - 18} ${end.y},${b} ${end.y}`;
    } else {
      x = (start.x + end.x) / 2;
      y = height + 12 + returns++ * gap;
      path = `M${a} ${start.y} h20 V${y} H${b - 16} V${end.y} H${b}`;
    }
    const summary = links
      .map((link) => [caption(link), where(link.location)].join(' '))
      .join(' / ');
    paths.push(arrow(edge, path, summary));
    const text =
      links.length > 1
        ? `${links.length} links · ${[...new Set(links.map((link) => link.evidence))].join('/')}`
        : caption(edge);
    labels.push(
      `<text x="${x}" y="${y - 5}" font-size="11" text-anchor="middle" fill="${muted}" stroke="${paper}" stroke-width="4" paint-order="stroke"><title>${escapeXml(summary)}</title>${short(text, 26)}</text>`,
    );
  }
  const nodes = view.nodes.map((node) => {
    const { x, y } = points.get(node.key)!;
    return vertex(node, x, y, view, interactive);
  });
  return {
    width: Math.max(0, levels.length - 1) * stepX + 288,
    height: height + returns * gap,
    content: [...paths, ...labels, ...nodes],
  };
}

function timeline(view: View, interactive: boolean) {
  const columns = new Map<string, number>();
  const content: string[] = [];
  const width = Math.max(1, view.nodes.length) * 260 + 40;
  const height = 116 + (view.steps?.length ?? 0) * 54;
  for (const node of view.nodes) {
    const x = 150 + columns.size * 260;
    columns.set(node.key, x);
    content.push(`<path d="M${x} 76 V${height - 12}" stroke="#a6b9c6" stroke-dasharray="4 4"/>`);
    content.push(vertex(node, x, 44, view, interactive));
  }
  let y = 78;
  let depth = 0;
  for (const step of view.steps ?? []) {
    y += 54;
    if (step.type === 'message') {
      const edge = step.link;
      const from = columns.get(edge.from)!;
      const to = columns.get(edge.to)!;
      const title = caption(edge);
      const path =
        from === to ? `M${from} ${y} h54 v15 h-48` : `M${from} ${y} H${to + (to > from ? -6 : 6)}`;
      content.push(arrow(edge, path, [title, where(edge.location)].join(' ')));
      content.push(
        `<text x="${(from + to) / 2}" y="${y - 8}" text-anchor="middle" stroke="${paper}" stroke-width="4" paint-order="stroke"><title>${escapeXml(title)}</title>${short(title, 34)}</text>`,
      );
    } else {
      if (step.type !== 'begin') depth--;
      const x = 16 + Math.min(depth, 10) * 10;
      const marker =
        step.type === 'begin'
          ? frameName(step.frame)
          : step.type === 'next'
            ? (step.frame.kind === 'par' ? 'and ' : 'else ') + step.frame.label
            : 'end ' + frameName(step.frame);
      content.push(`<rect x="${x}" y="${y - 24}" width="${width - 2 * x}" height="28" fill="#e7edf2" />
<text x="${x + 12}" y="${y - 5}" fill="${muted}" font-weight="600"><title>${escapeXml(marker)}</title>${short(marker, Math.floor((width - 2 * x - 24) / 8))}</text>`);
      if (step.type !== 'end') depth++;
    }
  }
  return { width, height, content };
}

export function svg(view: View, interactive = false) {
  const drawing = view.steps ? timeline(view, interactive) : network(view, interactive);
  const width = Math.max(drawing.width, view.notes.length ? 670 : 340);
  const offset = 54 + view.notes.length * 20;
  const height = drawing.height + offset + 12;
  const title = escapeXml(heading(view));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" font-family="system-ui,sans-serif" font-size="13" fill="${ink}" role="${interactive ? 'group' : 'img'}" aria-label="${title}">
<title>${title}</title>
<defs><marker id="tip" viewBox="0 0 9 10" markerWidth="6" markerHeight="6" refX="4" refY="5" orient="auto"><path d="M0 0 L9 5 L0 10 Z" fill="${muted}"/></marker></defs>
<rect width="100%" height="100%" fill="${paper}"/>
<text x="24" y="32" font-size="16" font-weight="600">${title}</text>
${view.notes.map((note, i) => `<text x="24" y="${54 + i * 20}" fill="${muted}">${escapeXml(note)}</text>`).join('\n')}
<g transform="translate(0,${offset})">${drawing.content.join('\n') || '<text x="24" y="50">No nodes to display.</text>'}</g>
</svg>`;
}
