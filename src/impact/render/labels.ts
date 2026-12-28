import type { Location } from '../model';
import type { Frame, Link, Vertex, View } from './view';

export function clean(text: string): string {
  // Keep each label on one line, including on terminals that interpret ANSI escapes.
  return text.replace(/[\p{Cc}\p{Cs}\u2028-\u202e\u2066-\u2069\ufffe\uffff]/gu, ' ');
}

export function where(location?: Location) {
  return location ? clean(`${location.file}:${location.line}`) : '';
}

export function caption(link: Link) {
  return [
    link.kind,
    link.async && 'async',
    '·',
    link.evidence,
    link.count > 1 && '×' + link.count,
    link.detail,
  ]
    .filter(Boolean)
    .join(' ');
}

export function label(node: Vertex) {
  return [node.scope, node.name].filter(Boolean).join(' / ');
}

export function frameName(frame: Frame) {
  const name = clean(frame.label);
  return name.toLowerCase().startsWith(frame.kind.toLowerCase() + ' ')
    ? name
    : frame.kind + ' ' + name;
}

export function heading(view: View) {
  const title = view.steps ? 'Sequence' : 'Impact';
  const count = (size: number, noun: string) => size + ' ' + noun + (size === 1 ? '' : 's');
  return [
    title + ' by ' + view.level,
    count(view.nodes.length, 'node'),
    count(view.edges.length, 'link'),
  ].join(' · ');
}
