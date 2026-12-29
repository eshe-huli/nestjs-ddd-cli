import type { Accepted, OrderRule, OrderSettings } from './model';

const KINDS = ['read', 'write', 'ask', 'send', 'publish'];
const ENTRIES = ['route', 'consumer', 'job', 'event', 'function'];
const LISTS = ['never', 'before', 'need', 'together', 'except'];
const KEYS = ['id', 'says', 'inside', 'entry', 'off', ...LISTS];

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isTexts = (value: unknown): value is string[] =>
  Array.isArray(value) &&
  value.length > 0 &&
  value.every((item) => typeof item === 'string' && item.trim());

/** Refuses a rule it can't apply: a rule that silently checks nothing reads as a pass. */
export function checkRule(value: unknown, builtIn: ReadonlySet<string>): OrderRule {
  if (!isObject(value) || typeof value['id'] !== 'string' || !value['id'].trim())
    throw new Error('Every rule under impact.rules in .dddrc.json needs an "id".');
  const id = value['id'];
  const wrong = (why: string) => new Error(`Rule "${id}" under impact.rules: ${why}.`);
  const unknown = Object.keys(value).filter((key) => !KEYS.includes(key));
  if (unknown.length) throw wrong(`"${unknown.join('", "')}" is not something a rule can have`);
  if (value['says'] !== undefined && typeof value['says'] !== 'string')
    throw wrong('"says" must be text');
  if (value['off'] === true) {
    if (!builtIn.has(id)) throw wrong('there is no rule with that id to turn off');
    return { id, off: true };
  }
  for (const key of LISTS) {
    const list = value[key];
    if (list === undefined) continue;
    if (!isTexts(list)) throw wrong(`"${key}" must be a list of steps`);
    for (const pattern of list)
      if (!KINDS.includes(pattern.split(':')[0] ?? ''))
        throw wrong(`"${pattern}" must start with one of ${KINDS.join(', ')}`);
  }
  const entry = value['entry'];
  if (entry !== undefined && !(isTexts(entry) && entry.every((item) => ENTRIES.includes(item))))
    throw wrong(`"entry" must be a list of ${ENTRIES.join(', ')}`);
  if (['never', 'before', 'together'].filter((key) => value[key] !== undefined).length !== 1)
    throw wrong('it needs exactly one of "never", "before" or "together"');
  if (value['never'] && value['inside'] !== 'transaction')
    throw wrong('"never" needs "inside": "transaction"');
  if (value['before'] && !value['need']) throw wrong('"before" needs "need"');
  return value as unknown as OrderRule;
}

const isAccepted = (value: unknown): value is Accepted =>
  isObject(value) &&
  Object.keys(value).every((key) => ['rule', 'in', 'because'].includes(key)) &&
  ['rule', 'in', 'because'].every((key) => typeof value[key] === 'string' && value[key] !== '');

export function isOrderSettings(value: unknown): value is OrderSettings {
  return (
    isObject(value) &&
    Object.keys(value).every((key) => ['rules', 'accept'].includes(key)) &&
    (value['rules'] === undefined || Array.isArray(value['rules'])) &&
    (value['accept'] === undefined ||
      (Array.isArray(value['accept']) && value['accept'].every(isAccepted)))
  );
}

/** `rules`, `accept` and `network` under "impact" in .dddrc.json. */
export function readOrder(impact: Json): OrderSettings & { network: string[] } {
  const { rules, accept, network } = impact;
  if (rules !== undefined && !Array.isArray(rules))
    throw new Error('Expected .dddrc.json impact.rules to be a list.');
  if (accept !== undefined && !(Array.isArray(accept) && accept.every(isAccepted)))
    throw new Error('Each entry under impact.accept needs "rule", "in" and "because".');
  if (
    network !== undefined &&
    !(Array.isArray(network) && network.every((item) => typeof item === 'string' && item.trim()))
  )
    throw new Error('Expected .dddrc.json impact.network to be a list of type or package names.');
  return {
    ...(rules !== undefined && { rules: rules as OrderRule[] }),
    ...(accept !== undefined && { accept: accept as Accepted[] }),
    network: (network as string[] | undefined) ?? [],
  };
}
