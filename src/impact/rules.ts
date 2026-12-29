import type { Accepted, ImpactGraph, ImpactNode, Location, OrderRule } from './model';
import {
  atTheSameTime,
  canBothHappen,
  certainBefore,
  OrderReader,
  type Fact,
  type FactKind,
} from './order';
import { checkRule } from './settings';

/** The rules every service starts with. A rule with the same id in .dddrc.json replaces one. */
export const RULES: readonly OrderRule[] = [
  {
    id: 'no-network-in-transaction',
    says: 'No call to another system while a transaction is open',
    never: ['ask', 'send'],
    inside: 'transaction',
  },
  {
    id: 'claim-before-send',
    says: 'Claim the operation before asking another system to act',
    before: ['send'],
    need: ['write:operation_receipts'],
  },
  {
    id: 'claim-before-write',
    says: 'A message that writes must claim its operation first',
    before: ['write'],
    need: ['write:operation_receipts'],
    except: ['write:operation_receipts'],
    entry: ['consumer'],
  },
  {
    id: 'writes-in-one-transaction',
    says: 'Two or more writes in one request belong in one transaction',
    together: ['write'],
  },
];

type EntryKind = NonNullable<OrderRule['entry']>[number];
interface Entry {
  kind: EntryKind;
  id: string;
  name: string;
}
export type Verdict = 'broken' | "can't confirm";
export interface OrderFinding extends Location {
  rule: string;
  says: string;
  verdict: Verdict;
  service: string;
  /** What happens there. */
  what: string;
  node: string;
  by: string;
  why: string;
  /** The functions that lead there, from the first entry point. */
  through: string[];
  entries: string[];
  accepted?: string;
}
export interface OrderReport {
  entries: number;
  rules: string[];
  findings: OrderFinding[];
  accepted: OrderFinding[];
  /** Accepted findings in the configuration that match nothing any more. */
  stale: (Accepted & { service: string })[];
  notChecked: { rule: string; service: string; why: string }[];
  /** Entry points on whose path at least one call could not be followed. */
  withLostCalls: number;
}

const place = ({ file, line }: Location): string => `${file}:${line}`;

/** Every way in: routes, messages, jobs, domain events, and transactions nothing leads to. */
function entryPoints(reader: OrderReader): Entry[] {
  const found: Entry[] = [];
  const reached = new Set<string>();
  const add = (kind: EntryKind, node: ImpactNode): void => {
    const word = kind === 'route' ? '' : kind + ' ';
    found.push({ kind, id: node.id, name: `${node.service} ${word}${node.name}` });
  };
  const walk = (from: string, seen: Set<string>, up = false): void => {
    const queue = [from];
    for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
      if (seen.has(id)) continue;
      seen.add(id);
      for (const edge of (up ? reader.incoming : reader.outgoing).get(id) ?? [])
        queue.push(up ? edge.from : edge.to);
    }
  };
  for (const node of reader.nodes.values()) {
    if (node.kind === 'route' || node.kind === 'job') add(node.kind, node);
    else if (node.kind === 'consumer') {
      const event = node.id.startsWith(`${node.service}:consumer:event:`);
      add(event ? 'event' : 'consumer', node);
    } else if (node.kind === 'event') {
      const handled = reader.outgoing.get(node.id)?.some((edge) => edge.kind === 'handles');
      if (!handled) continue;
      add('event', node);
    } else continue;
    walk(node.id, reached);
  }
  const alone = new Set<string>();
  for (const node of reader.nodes.values())
    if (node.kind === 'function' && !reached.has(node.id) && reader.opensTransaction(node.id))
      walk(node.id, alone, true);
  for (const id of alone) {
    const node = reader.nodes.get(id);
    if (node?.kind !== 'function' || reached.has(id)) continue;
    const called = reader.incoming.get(id)?.some(({ from }) => {
      const caller = reader.nodes.get(from);
      return from !== id && alone.has(from) && caller?.kind === 'function' && !reached.has(from);
    });
    if (!called) add('function', node);
  }
  return found;
}

type Match = 'yes' | 'maybe' | 'no';

/** `ledger.example/entries` for `POST ledger.example/entries`, and the host on its own. */
function names(fact: Fact): string[] {
  const address = /^[A-Z]+ (\S+)$/.exec(fact.what)?.[1];
  return address ? [fact.what, address, address.split('/')[0] ?? ''] : [fact.what];
}

/** Whether a fact is one of these; "maybe" when its table or method is unknown. */
function matches(fact: Fact, patterns: readonly string[] = []): Match {
  // A request whose method is unknown may only ask, or may make the other side act.
  if (fact.kind === 'send' && fact.unsure) {
    const either = (['ask', 'send'] satisfies FactKind[]).map((kind) =>
      matches({ ...fact, kind, unsure: undefined }, patterns),
    );
    return either.every((match) => match === 'yes')
      ? 'yes'
      : either.includes('yes')
        ? 'maybe'
        : 'no';
  }
  if (fact.sends) {
    const { sends: _sends, ...message } = fact;
    if (matches({ ...message, kind: 'send', unsure: undefined }, patterns) === 'yes') return 'yes';
    return matches(message, patterns);
  }
  let best: Match = 'no';
  for (const pattern of patterns) {
    const [kind, ...rest] = pattern.split(':');
    const name = rest.join(':');
    if (kind !== fact.kind) continue;
    if (!name || names(fact).includes(name) || fact.what.endsWith('.' + name)) return 'yes';
    if (fact.what === '?') best = 'maybe';
  }
  return best;
}

const guessed = (fact: Fact): boolean => fact.frames.some((frame) => frame.guess);

interface Problem {
  fact: Fact;
  verdict: Verdict;
  why: string;
}

function neverInTransaction(rule: OrderRule, facts: Fact[]): Problem[] {
  return facts.flatMap((fact): Problem[] => {
    if (!fact.transaction || matches(fact, rule.except) === 'yes') return [];
    const open = `the transaction opened at ${place(fact.transaction)} is still open`;
    const unsure = (why: string): Problem[] => [
      { fact, verdict: "can't confirm", why: `${why}, and ${open}` },
    ];
    if (fact.kind === 'lost') return unsure("the reader can't tell what this call does");
    const hit = matches(fact, rule.never);
    if (hit === 'no') return [];
    if (hit === 'maybe') return unsure('it may be one of these');
    return guessed(fact)
      ? unsure('several places could answer and nothing says which')
      : [{ fact, verdict: 'broken', why: open }];
  });
}

function needsBefore(rule: OrderRule, facts: Fact[]): Problem[] {
  return facts.flatMap((fact): Problem[] => {
    const hit = matches(fact, rule.before);
    if (fact.ahead || hit === 'no' || matches(fact, rule.except) === 'yes') return [];
    const earlier = facts.filter((other) => other.at < fact.at);
    const claims = earlier.filter((other) => matches(other, rule.need) === 'yes');
    if (claims.some((claim) => certainBefore(claim, fact) && !guessed(claim))) return [];
    const need = (rule.need ?? []).join(' or ').replace(/:/g, ' ');
    const skipped = claims.find((claim) => claim.skippedAt)?.skippedAt;
    const why = skipped
      ? `"${need}" is skipped by the shortcut at ${place(skipped)}`
      : claims.some((claim) => atTheSameTime(claim, fact))
        ? `"${need}" runs at the same time, so nothing says it is done first`
        : claims.length
          ? `"${need}" happens only on some paths before it`
          : `nothing does "${need}" before it`;
    const hidden = earlier.find(
      (other) =>
        !other.ahead &&
        (other.kind === 'lost' || matches(other, rule.need) === 'maybe') &&
        certainBefore(other, fact),
    );
    if (hidden && !skipped)
      return [
        {
          fact,
          verdict: "can't confirm",
          why: `${why} that the reader can see: it could not follow ${place(hidden)}`,
        },
      ];
    const sure = hit === 'yes' && !guessed(fact);
    return [{ fact, verdict: sure ? 'broken' : "can't confirm", why }];
  });
}

/** Two tables of one SQL statement: the database already does both or neither. */
const sameStatement = (a: Fact, b: Fact): boolean =>
  a.statement !== undefined &&
  a.statement === b.statement &&
  a.file === b.file &&
  a.runs.join() === b.runs.join();

/**
 * Two transactions with a request to another system between them can't be one: that request must
 * not run inside a transaction. This is how work is claimed first and booked after the answer.
 */
const keptApart = (a: Fact, b: Fact, all: Fact[]): boolean =>
  all.some(
    (fact) =>
      (fact.kind === 'ask' || fact.kind === 'send') &&
      fact.at > Math.min(a.at, b.at) &&
      fact.at < Math.max(a.at, b.at),
  );

function belongTogether(rule: OrderRule, facts: Fact[], all: Fact[]): Problem[] {
  const hits = facts.filter(
    (fact) =>
      !fact.ahead && matches(fact, rule.together) !== 'no' && matches(fact, rule.except) !== 'yes',
  );
  return hits.flatMap((fact): Problem[] => {
    const { transaction } = fact;
    const others = hits.filter(
      (other) =>
        other !== fact &&
        !sameStatement(fact, other) &&
        canBothHappen(fact, other) &&
        // A write outside any transaction is the one to report, not its partner inside one.
        (!transaction ||
          (other.transaction !== undefined &&
            other.transaction.id !== transaction.id &&
            !keptApart(fact, other, all))),
    );
    const [other] = others;
    if (!other) return [];
    const sure = matches(fact, rule.together) === 'yes' && !guessed(fact) && !guessed(other);
    const why =
      (transaction
        ? `in a transaction of its own, opened at ${place(transaction)}`
        : 'outside any transaction') +
      `, while the same request also does "${other.text}" at ${place(other)}` +
      (others.length > 1 ? ` and ${others.length - 1} more` : '');
    return [{ fact, verdict: sure ? 'broken' : "can't confirm", why }];
  });
}

/** Rules for one service: the built-in ones, changed or joined by its own. */
export function rulesFor(own: readonly unknown[] = []): OrderRule[] {
  const rules = new Map(RULES.map((rule) => [rule.id, rule]));
  const builtIn = new Set(rules.keys());
  for (const written of own) {
    const rule = checkRule(written, builtIn);
    if (rule.off) rules.delete(rule.id);
    else rules.set(rule.id, rule);
  }
  return [...rules.values()];
}

/** A rule about a table the service doesn't have can't be broken or kept: say so instead. */
function missingTable(tables: string[], rule: OrderRule): string | undefined {
  const needed = (rule.need ?? [])
    .filter((pattern) => /^(?:read|write):/.test(pattern))
    .map((pattern) => pattern.slice(pattern.indexOf(':') + 1));
  if (!needed.length || needed.length !== rule.need?.length) return;
  const has = (name: string) =>
    tables.some((table) => table === name || table.endsWith('.' + name));
  return needed.some(has) ? undefined : `the service never touches ${needed.join(' or ')}`;
}

/** Checks the order rules from every entry point, or from the ones that lead to `within`. */
export function checkOrder(graph: ImpactGraph, within?: Set<string>): OrderReport {
  const reader = new OrderReader(graph);
  const notChecked: OrderReport['notChecked'] = [];
  const active = new Map<string, OrderRule[]>();
  const used = new Set<Accepted>();
  const rules = new Set<string>();
  for (const service of graph.services) {
    const tables = graph.nodes
      .filter((node) => node.kind === 'table' && node.service === service)
      .map((node) => node.name);
    active.set(
      service,
      rulesFor(graph.order?.[service]?.rules).filter((rule) => {
        rules.add(rule.id);
        const why = missingTable(tables, rule);
        if (why) notChecked.push({ rule: rule.id, service, why });
        return !why;
      }),
    );
  }

  const found = new Map<string, OrderFinding>();
  let entries = 0;
  let withLostCalls = 0;
  for (const entry of entryPoints(reader)) {
    const { facts, complete } = reader.from(entry.id);
    // A question about one part of the code still reads it from the entry points that run it.
    if (within && !within.has(entry.id) && !facts.some((fact) => touches(fact, within))) continue;
    entries++;
    if (facts.some((fact) => fact.kind === 'lost')) withLostCalls++;
    if (!complete)
      notChecked.push({
        rule: 'all',
        service: reader.nodes.get(entry.id)?.service ?? '',
        why: `too much code runs from ${entry.name} to follow it to the end`,
      });
    for (const service of new Set(facts.map((fact) => fact.service))) {
      const own = facts.filter((fact) => fact.service === service);
      for (const rule of active.get(service) ?? []) {
        if (rule.entry && !rule.entry.includes(entry.kind)) continue;
        const problems = rule.never
          ? neverInTransaction(rule, own)
          : rule.before
            ? needsBefore(rule, own)
            : belongTogether(rule, own, facts);
        for (const { fact, verdict, why } of problems) {
          if (within && !within.has(entry.id) && !touches(fact, within)) continue;
          // A chain the reader lost is one gap, however many calls it has.
          const what = fact.kind === 'lost' ? 'lost' : fact.text;
          const key = [rule.id, service, place(fact), what, verdict].join('|');
          const known = found.get(key);
          if (known) {
            if (!known.entries.includes(entry.name)) known.entries.push(entry.name);
            continue;
          }
          found.set(key, {
            rule: rule.id,
            says: rule.says ?? rule.id,
            verdict,
            service,
            what: fact.text,
            node: fact.node,
            by: reader.nodes.get(fact.node)?.name ?? fact.node,
            why,
            through: fact.path.map((id) => reader.nodes.get(id)?.name ?? id),
            entries: [entry.name],
            file: fact.file,
            line: fact.line,
          });
        }
      }
    }
  }

  const findings: OrderFinding[] = [];
  const accepted: OrderFinding[] = [];
  for (const [key, finding] of found) {
    // The same step may be broken on one path and unclear on another: broken says it all.
    if (finding.verdict !== 'broken' && found.has(key.replace(/\|[^|]*$/, '|broken'))) continue;
    const by = graph.order?.[finding.service]?.accept?.find(
      (item) =>
        item.rule === finding.rule &&
        ([finding.node, finding.by, finding.file, place(finding)].includes(item.in) ||
          finding.entries.every(
            (name) => name === item.in || name === `${finding.service} ${item.in}`,
          )),
    );
    if (by) {
      used.add(by);
      accepted.push({ ...finding, accepted: by.because });
    } else findings.push(finding);
  }
  const stale = within
    ? []
    : Object.entries(graph.order ?? {}).flatMap(([service, { accept = [] }]) =>
        accept.filter((item) => !used.has(item)).map((item) => ({ ...item, service })),
      );
  findings.sort((a, b) => Number(b.verdict === 'broken') - Number(a.verdict === 'broken'));
  return { entries, rules: [...rules], findings, accepted, stale, notChecked, withLostCalls };
}

const touches = (fact: Fact, ids: Set<string>): boolean => fact.path.some((id) => ids.has(id));
