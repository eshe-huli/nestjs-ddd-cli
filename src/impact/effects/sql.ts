import type { Effect, Effects } from './values';
import { unknown } from './values';

export const tableName = /^[a-zA-Z_][\w$]*(?:\.[a-zA-Z_][\w$]*){0,2}$/;

// Keep identifiers and punctuation. Literal values and comments cannot introduce a table.
function tokens(sql: string): string[] {
  const result: string[] = [];
  const token =
    /\s+|--[^\n]*|\/\*[\s\S]*?\*\/|'(?:''|\\[\s\S]|[^'\\])*'|"(?:[^"]|"")*"|\$(\w*)\$[\s\S]*?\$\1\$|[\w$\0]+|./gy;
  for (const match of sql.matchAll(token)) {
    const value = match[0];
    if (/^\s|^--|^\/\*/.test(value)) continue;
    // Don't scan the remainder of an unterminated string or comment as SQL.
    if (value === "'" || value === '"' || (value === '/' && sql[match.index! + 1] === '*')) break;
    result.push(value.startsWith("'") || value.startsWith('$') ? '?' : value);
  }
  return result;
}

export function readSql(sql: string | undefined): Effects {
  if (!sql || sql.length > 131072)
    return unknown('SQL statement is not statically known', 'writes');
  const parts = tokens(sql);
  const word = (at: number) => parts[at]?.toUpperCase();
  const id = (at: number) => {
    const part = parts[at];
    return part?.startsWith('"') ? part.slice(1, -1) : part?.toLowerCase();
  };
  const aliases = new Set<string>();
  const tables = new Map<string, Effect>();
  // Track nested SELECT lists separately. FROM in EXTRACT, SUBSTRING, etc. is
  // a function argument separator. A comma in a FROM list starts a new table.
  const scopes: { list: boolean; functionArgs: boolean }[] = [{ list: false, functionArgs: false }];
  let incomplete = false;
  let touch: 'reads' | 'writes' | undefined;
  for (let i = 0; i < parts.length; i++) {
    const op = word(i);
    const next = word(i + 1);
    const previous = word(i - 1);
    const scope = scopes[scopes.length - 1]!;
    if (op === '(') {
      scopes.push({
        list: false,
        functionArgs: /^(EXTRACT|SUBSTRING|OVERLAY|TRIM)$/.test(previous ?? ''),
      });
      continue;
    }
    if (op === ')') {
      if (scopes.length > 1) scopes.pop();
      continue;
    }
    if (scope.functionArgs) continue;
    if (/^(WHERE|GROUP|HAVING|ORDER|LIMIT|OFFSET|RETURNING|UNION|SET|;)$/.test(op ?? ''))
      scope.list = false;
    if (op === ';') aliases.clear();
    if (op === 'AS' && next === '(' && /^(WITH|RECURSIVE|,)$/.test(word(i - 2) ?? '')) {
      aliases.add(id(i - 1) ?? '');
    }
    let at = i + 1;
    let write = true;
    if (op === 'FROM' || op === 'JOIN' || (op === ',' && scope.list)) {
      if (previous === 'DISTINCT' || previous === 'IS') continue;
      write = previous === 'DELETE';
      scope.list = !write;
    } else if (op === 'UPDATE') {
      if (next === 'SET' || previous === 'FOR' || previous === 'KEY' || previous === 'ON') continue;
    } else if ((op === 'INSERT' || op === 'MERGE' || op === 'REPLACE') && next === 'INTO') {
      at++;
    } else if (op === 'TRUNCATE' || (next === 'TABLE' && /^(CREATE|ALTER|DROP)$/.test(op ?? ''))) {
      if (next === 'TABLE') at++;
      if (word(at) === 'IF') at += word(at + 1) === 'NOT' ? 3 : 2;
    } else continue;
    if (word(at) === 'ONLY' || word(at) === 'LATERAL') at++;
    if (word(at) === '(') continue;
    let name = id(at) ?? '';
    while (word(at + 1) === '.') {
      at += 2;
      name += '.' + (id(at) ?? '');
    }
    if (!write && (aliases.has(name) || word(at + 1) === '(')) continue;
    if (!tableName.test(name) || name.length > 180) {
      incomplete = true;
      // A write that can't be named matters more than a read, and a change of structure is neither.
      if (!/^(?:CREATE|ALTER|DROP)$/.test(op ?? '')) touch = write ? 'writes' : (touch ?? 'reads');
      continue;
    }
    const relation = write ? 'writes' : 'reads';
    const key = relation + ':' + name;
    const structure = /^(?:CREATE|ALTER|DROP)$/.test(op ?? '');
    if (structure && tables.has(key)) continue;
    tables.set(key, {
      kind: 'table',
      name,
      relation,
      evidence: 'direct',
      ...(structure && { structure }),
    });
  }
  const effects = [...tables.values()];
  if (incomplete || !effects.length || sql.includes('\0')) {
    return {
      effects,
      unresolved: 'SQL includes a dynamic or unrecognized target',
      ...(touch && { touch }),
    };
  }
  return { effects };
}
