import { createHash } from 'node:crypto';
import { svg } from './svg';
import { caption, where } from './labels';
import type { View } from './view';

const style = `
*{box-sizing:border-box}
:root{font:14px/1.5 system-ui,sans-serif;color:#192c38;--muted:#516576;--line:#d4dfe6;--blue:#19439f;--soft:#eef4ff;caret-color:var(--blue);font-variant-numeric:tabular-nums}
body{margin:0;display:grid;grid-template-columns:minmax(0,1fr) 340px;height:100dvh}
::selection{background:#c1d6ff;color:#102d68}
main{display:flex;flex-direction:column;min-height:0;min-width:0}
header,nav{display:flex;align-items:center;gap:6px}
header{padding:12px 20px;border-bottom:1px solid var(--line);justify-content:space-between}
h1,h2,h3,p{margin:0}
h1{font-size:17px}
h2{font-size:18px;line-height:1.3;margin:14px 0 6px}
h3{font-size:14px;padding:22px 0 6px;border-bottom:1px solid var(--line)}
p,small,#zoom{color:var(--muted)}
code{display:block;font:12px/1.5 ui-monospace,monospace;user-select:all}
small{display:block;font-size:12px;margin-top:3px}
#zoom{min-width:54px;text-align:center;padding:6px 2px;border:0}
button,input{background:white;color:inherit;font:inherit;border:1px solid var(--line);border-radius:5px;padding:6px 10px}
button,[data-node]{cursor:pointer}
button:hover{background:var(--soft);color:var(--blue)}
button:active{background:#dde9ff}
button:disabled{background:white;color:#718391;cursor:default}
:focus-visible{outline:2px solid var(--blue);outline-offset:2px}
#canvas{background:#f8fafb;overflow:auto;overflow-anchor:none;flex:1;scrollbar-color:#9dabb6 transparent}
svg{display:block}
[data-node] rect{transition:fill .15s ease-out}
[data-node]:hover rect,[data-node]:focus-visible rect{stroke:var(--blue);fill:var(--soft);stroke-width:2}
[data-node][aria-pressed=true] rect{fill:var(--blue);stroke:var(--blue)}
[data-node][aria-pressed=true] text{fill:white}
[data-from].related path{stroke:var(--blue);stroke-width:2.6}
aside{overflow:auto;border-left:1px solid var(--line);padding:20px;overflow-wrap:anywhere}
aside nav{justify-content:space-between;margin-bottom:12px}
label{font-weight:600}
input{width:100%;padding:9px 12px}
#selection,#results:not(:empty){margin-top:18px}
#selection:focus{outline:none}
aside section button{width:100%;border:none;border-radius:0;border-bottom:1px solid var(--line);text-align:left;padding:10px 4px;font-weight:500;overflow-wrap:anywhere}
aside section p{font-size:13px;padding:6px 0}
@media(max-width:780px){
  body{grid-template-columns:100%;grid-template-rows:52% 48%}
  header{padding:9px 12px;flex-wrap:wrap;gap:5px}
  h1{font-size:15px}
  nav{gap:4px}
  button{padding:6px 9px}
  aside{border:0;border-top:1px solid var(--line);padding:12px 16px}
  input{font-size:16px}
}
@media(prefers-reduced-motion:reduce){*{transition:none!important}}
`;

// Static client code. Only textContent and DOM nodes receive data from the project.
const script = `
'use strict';
const get = id => document.getElementById(id);
const data = JSON.parse(get('graph').textContent);
const map = new Map(data.nodes.map(node => [node.key,node]));
const canvas = get('canvas');
const figure = canvas.querySelector('svg');
const panel = get('selection');
const results = get('results');
const field = get('search');
const trail = [];
let zoom = 1;
let fitting = false;
function centerSelection() {
  const selected = figure.querySelector('[aria-pressed=true]');
  if (!selected) return;
  const node = selected.getBoundingClientRect();
  const area = canvas.getBoundingClientRect();
  canvas.scrollBy(node.left + node.width/2 - area.left - canvas.clientWidth/2,
                  node.top + node.height/2 - area.top - canvas.clientHeight/2);
}
function fit() {
  const {width,height} = figure.viewBox.baseVal;
  return Math.min(1,canvas.clientWidth/width,canvas.clientHeight/height);
}
function scale(next, fitAll = false) {
  fitting = fitAll;
  const min = Math.min(.1,fit());
  zoom = Math.max(min, Math.min(3,next));
  const {width,height} = figure.viewBox.baseVal;
  figure.setAttribute('width',width*zoom);
  figure.setAttribute('height',height*zoom);
  get('zoom').textContent = zoom < .01 ? '<1%' : Math.round(zoom*100)+'%';
  get('less').disabled = zoom <= min;
  get('more').disabled = zoom >= 3;
  centerSelection();
}
get('less').onclick = () => scale(zoom/1.25);
get('more').onclick = () => scale(zoom*1.25);
get('fit').onclick = () => scale(fit(),true);
get('zoom').onclick = () => scale(1);
function row(parent,tag,text) {
  const element = document.createElement(tag);
  element.textContent = text;
  parent.appendChild(element);
  return element;
}
function choice(parent,node,detail) {
  const button = row(parent,'button',node.name);
  row(button,'small',detail);
  button.onclick = () => select(node.key,true);
}
function related(key,direction,title) {
  const edges = data.edges.filter(link => link[direction] === key);
  row(panel,'h3',title+' ('+edges.length+')');
  if (!edges.length) row(panel,'p','No links in this view.');
  for (const link of edges) {
    const node = map.get(direction === 'from' ? link.to : link.from);
    choice(panel,node,[link.caption,node.scope,link.where].filter(Boolean).join(' · '));
  }
}
function select(key,reveal) {
  field.value = '';
  results.replaceChildren();
  panel.hidden = false;
  if (!map.has(key)) { row(panel,'p','No nodes in this view.'); return; }
  const node = map.get(key);
  if (trail[trail.length-1] !== key) trail.push(key);
  get('back').disabled = trail.length < 2;
  for (const element of figure.querySelectorAll('[data-node]')) {
    const selected = element.dataset.node === key;
    element.setAttribute('aria-pressed',String(selected));
  }
  for (const line of figure.querySelectorAll('[data-from]')) {
    line.classList.toggle('related',line.dataset.from === key || line.dataset.to === key);
  }
  panel.replaceChildren();
  const heading = row(panel,'h2','');
  for (const part of node.name.split(/(?<=[a-z0-9])(?=[A-Z])|(?<=[./])/)) {
    if (heading.firstChild) heading.appendChild(document.createElement('wbr'));
    heading.append(part);
  }
  row(panel,'p',[node.kind,node.scope,node.members > 1 && node.members+' members'].filter(Boolean).join(' · '));
  if (node.id) row(panel,'code',node.id);
  if (node.where) row(panel,'small',node.where);
  related(key,'to','Incoming');
  related(key,'from','Outgoing');
  panel.parentElement.scrollTop = 0;
  if (reveal) {
    centerSelection();
    panel.focus({preventScroll:true});
  }
}
for (const item of figure.querySelectorAll('[data-node]')) {
  item.onclick = () => select(item.dataset.node,false);
  item.onkeydown = event => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      select(item.dataset.node,false);
    }
  };
}
get('back').onclick = () => {trail.pop(); select(trail[trail.length-1],true)};
field.oninput = () => {
  const query = field.value.trim().toLowerCase();
  panel.hidden = !!query;
  results.replaceChildren();
  if (!query) return;
  const matches = data.nodes.filter(node => [node.id,node.name,node.scope,node.where,node.kind].join(' ').toLowerCase().includes(query));
  row(results,'p',matches.length > 80 ? 'First 80 of '+matches.length+' matches. Refine the search.' : matches.length+(matches.length===1?' match':' matches'));
  for (const node of matches.slice(0,80)) choice(results,node,[node.kind,node.scope,node.where].filter(Boolean).join(' · '));
};
field.onkeydown = event => {
  if (event.key === 'Escape') {field.value=''; field.oninput();}
  if (event.key === 'Enter') results.querySelector('button')?.click();
};
select(data.root || data.edges[0]?.from || data.nodes[0]?.key,false);
field.disabled = !data.nodes.length;
centerSelection();
if ('ResizeObserver' in window) {
  new ResizeObserver(() => fitting ? scale(fit(),true) : centerSelection()).observe(canvas);
}
`;

function hash(source: string) {
  return "'sha256-" + createHash('sha256').update(source).digest('base64') + "'";
}

export function html(view: View) {
  const data = JSON.stringify({
    root: view.root,
    nodes: view.nodes.map(({ id, name, scope, kind, key, members, location }) => ({
      id,
      name,
      scope,
      kind,
      key,
      members,
      where: where(location),
    })),
    edges: view.edges.map((link) => ({
      from: link.from,
      to: link.to,
      caption: caption(link),
      where: where(link.location),
    })),
  }).replace(/</g, '\\u003c');
  const title = view.steps ? 'Call sequence' : 'Dependency map';
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'; script-src ${hash(script)}; style-src ${hash(style)}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · ddd impact</title><style>${style}</style></head>
<body>
<main>
<header><h1>${title}</h1>
<nav aria-label="Zoom"><button id="less" aria-label="Zoom out">−</button><button id="zoom" title="Reset zoom" aria-label="Reset zoom">100%</button><button id="more" aria-label="Zoom in">+</button><button id="fit">Fit</button></nav></header>
<div id="canvas" tabindex="0" aria-label="Diagram">${svg(view, true)}</div>
</main>
<aside aria-label="Inspect a node">
<nav><label for="search">Find a node</label><button id="back" disabled>Back</button></nav>
<input id="search" type="search" placeholder="Name, module or file" autocomplete="off">
<section id="results" aria-live="polite"></section>
<section id="selection" tabindex="-1" aria-live="polite"></section>
<noscript>The diagram is available above. Enable JavaScript to explore connections.</noscript>
</aside>
<script id="graph" type="application/json">${data}</script>
<script>${script}</script>
</body></html>`;
}
