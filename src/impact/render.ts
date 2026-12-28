import type { ImpactGraph } from './model';
import { html } from './render/html';
import { dot, markup, textReport } from './render/markup';
import { svg } from './render/svg';
import { view, type RenderOptions } from './render/view';

/** Render a selected impact graph without loading the application or remote resources. */
export function renderGraph(graph: ImpactGraph, options: RenderOptions): string {
  // Export the exact graph contract regardless of display level or diagram limits.
  if (options.format === 'json' && !options.sequence && !options.observed) {
    return JSON.stringify(graph, null, 2);
  }
  const drawing = view(graph, options.format === 'json' ? { ...options, full: true } : options);
  switch (options.format) {
    case 'text':
      return textReport(graph, drawing, options.full);
    case 'mermaid':
      return markup(drawing, false);
    case 'plantuml':
      return markup(drawing, true);
    case 'dot':
      return dot(drawing);
    case 'svg':
      return svg(drawing);
    case 'html':
      return html(drawing);
    case 'json':
      return JSON.stringify(drawing, null, 2);
  }
}
