import ts from 'typescript';
import { URL } from 'node:url';
import { identifier } from '../reader/source';
import {
  field,
  receiverName,
  resolve,
  text,
  unknown,
  type Effects,
  type Invocation,
} from './values';

const verbs = new Set([
  'GET',
  'POST',
  'HEAD',
  'DELETE',
  'PATCH',
  'PUT',
  'OPTIONS',
  'TRACE',
  'CONNECT',
]);
const client = /(?:http|axios|fetch|\bgot)\w*\b/i;

// Only expose route-shaped names. Drop all URL credentials, query parameters, fragments,
// opaque ids, and values in common credential-bearing path positions.
function endpoint(raw: string | undefined, base?: string): string | undefined {
  if (!raw || raw.length > 4096) return;
  let path = raw.split(/[?#]/, 1)[0]!;
  if (/^\0\//.test(path)) path = path.slice(1);
  if (!path || path === '\0') return;
  let host = '';
  if (/^(?:https?:)?\/\//i.test(path)) {
    // Do not allow a dynamic authority to run into a static path segment.
    const authority = path.match(/^(?:https?:)?\/\/([^/]*)/i)?.[1];
    if (!authority) return;
    const server = authority.slice(authority.lastIndexOf('@') + 1);
    if (server.includes('\0')) {
      const suffix = path.slice(path.indexOf(authority) + authority.length);
      return suffix.startsWith('/') && !suffix.startsWith('//') ? endpoint(suffix) : undefined;
    }
    try {
      const url = new URL(path.replace(/\0/g, ':param'), 'https://invalid');
      host = url.hostname;
      if (!/^[\w.-]+$/.test(host)) return;
      path = url.pathname;
    } catch {
      return;
    }
  } else {
    if (/^[^/]+:/.test(path)) return;
    if (!path.startsWith('/')) path = '/' + path;
    if (base && /^https?:\/\//i.test(base)) return endpoint(base.replace(/\/$/, '') + path);
  }
  const parts = path.split('/');
  const clean = parts.map((part, i) => {
    if (/^(?:token|secret|key|api[-_]?key|password|credentials?)$/i.test(parts[i - 1] ?? ''))
      return ':param';
    if (!part || (/^[a-z_][\w.-]{0,47}$/i.test(part) && !/[a-z\d]{24,}/i.test(part))) return part;
    return ':param';
  });
  return host + clean.join('/');
}

function route(checker: ts.TypeChecker, node?: ts.Expression, depth = 0): string | undefined {
  if (depth > 12) return;
  const value = resolve(checker, node);
  if (!value) return;
  // Preserve a known base URL, but never fold a variable into a path parameter.
  if (ts.isTemplateExpression(value) && !value.head.text) {
    const base = text(checker, value.templateSpans[0]?.expression);
    if (base && /^https?:\/\//i.test(base)) return base + text(checker, value)!.slice(1);
  }
  if (ts.isBinaryExpression(value) && value.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = route(checker, value.left, depth + 1);
    const right = ts.isStringLiteralLike(value.right) ? value.right.text : '\0';
    return (left ?? '\0') + right;
  }
  return text(checker, value);
}

function urlText(checker: ts.TypeChecker, node?: ts.Expression, base?: string): string | undefined {
  const value = resolve(checker, node);
  if (value && ts.isNewExpression(value) && identifier(value.expression) === 'URL') {
    const [path, origin] = value.arguments ?? [];
    const address = route(checker, path);
    const root = text(checker, origin);
    if (address && root && /^https?:\/\//i.test(root) && !root.includes('\0')) {
      try {
        return endpoint(new URL(address.replace(/\0/g, ':param'), root).href);
      } catch {
        return;
      }
    }
    return endpoint(address);
  }
  return endpoint(route(checker, value), base);
}

export function http(input: Invocation): Effects | undefined {
  const { checker, call, receiver, method } = input;
  const [first, second, third] = call.arguments;
  const fetch = method === 'fetch' || method === 'axios' || method === 'got';
  const verb = method.toUpperCase();
  const request = method === 'request' || method === 'send';
  if (!fetch && !request && !verbs.has(verb)) return;
  const source = resolve(checker, receiver);
  const factory =
    source &&
    ts.isCallExpression(source) &&
    ts.isPropertyAccessExpression(source.expression) &&
    identifier(source.expression.expression) === 'axios' &&
    source.expression.name.text === 'create'
      ? source.arguments[0]
      : undefined;
  const names = receiverName(input);
  const routeLike = /^(?:https?:\/\/|\0?\/)/i.test(route(checker, first) ?? '');
  // A Redis client, for example, also exposes get() and delete().
  const known =
    fetch ||
    !!factory ||
    client.test(names) ||
    (routeLike && (method === 'request' || /client|gateway|connector|transport/i.test(names)));
  if (!known && !request) return;
  let address = first;
  let options = ['POST', 'PUT', 'PATCH'].includes(verb) ? third : second;
  let inferred = !fetch && !factory && !client.test(names);
  const value = resolve(checker, first);
  if (value && ts.isNewExpression(value) && identifier(value.expression) === 'Request') {
    address = value.arguments?.[0];
    options ??= value.arguments?.[1];
  } else if (request && verbs.has(text(checker, first)?.toUpperCase() ?? '')) {
    address = second;
    options = undefined;
  } else if (value && ts.isObjectLiteralExpression(value)) {
    address = field(checker, value, 'url') ?? field(checker, value, 'path');
    if (!address && (method === 'send' || !known)) return;
    if (method === 'send' && !field(checker, value, 'method')) return;
    options = value;
    inferred ||= method === 'send';
  } else if (method === 'send' || (!known && !fetch)) return;
  const property = (name: string) => field(checker, options, name);
  const methodNode = property('method');
  const opts = resolve(checker, options);
  const canDefault =
    !opts ||
    (ts.isObjectLiteralExpression(opts) &&
      !opts.properties.some(
        (p) => ts.isSpreadAssignment(p) || (p.name && ts.isComputedPropertyName(p.name)),
      ));
  let httpMethod: string | undefined;
  if (verbs.has(verb)) httpMethod = verb;
  else if (request && address === second) httpMethod = text(checker, first)?.toUpperCase();
  else if (methodNode) httpMethod = text(checker, methodNode)?.toUpperCase();
  else if (canDefault) httpMethod = 'GET';
  if (!httpMethod || !verbs.has(httpMethod))
    return unknown('HTTP request method is dynamic', 'requests');
  const base = text(
    checker,
    property('baseURL') ??
      property('baseUrl') ??
      property('hostname') ??
      property('host') ??
      field(checker, factory, 'baseURL'),
  );
  const origin = base && /^[\w.-]+(?::\d+)?$/.test(base) ? 'https://' + base : base;
  const path = urlText(checker, address, origin);
  if (!path) return unknown('HTTP request destination is dynamic', 'requests', httpMethod);
  return {
    effects: [
      {
        kind: 'http',
        name: httpMethod + ' ' + path,
        relation: 'requests',
        evidence: inferred ? 'inferred' : 'direct',
      },
    ],
  };
}
