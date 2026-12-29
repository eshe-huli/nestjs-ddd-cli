import ts from 'typescript';
import { identifier, symbolAt } from '../reader/source';
import {
  field,
  receiverName,
  resolve,
  text,
  unknown,
  type Effect,
  type Effects,
  type Invocation,
} from './values';

const sends = new Set([
  'publish',
  'publishAll',
  'emit',
  'emitAsync',
  'send',
  'sendBatch',
  'sendToQueue',
  'enqueue',
  'enqueueHandoff',
  'append',
  'record',
  'raise',
  'apply',
  'produce',
  'dispatch',
]);
const receives = new Set(['subscribe', 'subscribeToResponseOf', 'consume']);
const topicName = /^(?:(?:non-)?persistent:\/\/)?[a-zA-Z0-9_][\w./-]{0,199}$/;

function eventName(checker: ts.TypeChecker, node: ts.Expression): string | undefined {
  const value = resolve(checker, node);
  if (!value) return;
  if (ts.isNewExpression(value)) {
    return (
      symbolAt(checker, value.expression)?.declarations?.find(ts.isClassLike)?.name?.text ??
      identifier(value.expression)
    );
  }
  for (const key of ['type', 'eventType', 'eventName', 'name']) {
    const name = text(checker, field(checker, value, key));
    if (name) return name;
  }
  const literal = text(checker, value);
  if (literal !== undefined) return literal;
  const cls = checker.getTypeAtLocation(value).getSymbol()?.declarations?.find(ts.isClassLike);
  return cls?.name?.text.endsWith('Event') ? cls.name.text : undefined;
}

export function messages(input: Invocation): Effects | undefined {
  const { checker, call, method, receiver } = input;
  if (!receiver) return;
  const consuming = receives.has(method);
  if (!consuming && !sends.has(method)) return;
  const names = receiverName(input);
  const outbox = /outbox/i.test(names);
  const transport =
    /kafka|pulsar|broker|producer|queue|rabbit|channel|clientProxy|messagePublisher/i.test(names);
  const eventBus = /event|bus|emitter|publisher|pubsub/i.test(names);
  const first = call.arguments[0];
  const explicit = field(checker, first, 'topic') ?? field(checker, first, 'topics');
  const producer = resolve(checker, receiver);
  const producerCall =
    producer &&
    ts.isCallExpression(producer) &&
    identifier(producer.expression) === 'createProducer';
  const configured = producerCall ? field(checker, producer.arguments[0], 'topic') : undefined;
  const recording = method === 'record' || method === 'raise' || method === 'apply';
  if (
    recording &&
    (!first || !ts.isNewExpression(first) || !identifier(first.expression)?.endsWith('Event'))
  )
    return;
  if (consuming && !explicit && !transport && !(first && text(checker, first))) return;
  if (['enqueue', 'enqueueHandoff', 'append'].includes(method) && !outbox && !transport) return;
  if (method === 'dispatch' && !eventBus) return;
  if (
    method === 'send' &&
    !explicit &&
    !producerCall &&
    !transport &&
    !outbox &&
    !eventBus &&
    !(/client/i.test(names) && call.arguments.length > 1)
  )
    return;

  const topic =
    !!explicit ||
    !!producerCall ||
    transport ||
    consuming ||
    method === 'sendToQueue' ||
    method === 'sendBatch' ||
    method === 'produce' ||
    (/client/i.test(names) && !eventBus);
  const channelKey = method === 'publish' && /channel/i.test(names) ? call.arguments[1] : undefined;
  const batch = method === 'sendBatch' ? field(checker, first, 'topicMessages') : undefined;
  const expression = explicit ?? configured ?? batch ?? channelKey ?? first;
  const value = resolve(checker, expression);
  if (!value)
    return unknown(topic ? 'Messaging topic is dynamic' : 'Event type is dynamic', 'publishes');
  const items = ts.isArrayLiteralExpression(value) ? value.elements : [value];
  const effects: Effect[] = [];
  let incomplete = false;
  for (const item of items) {
    const name = topic
      ? text(checker, batch ? field(checker, item, 'topic') : item)
      : eventName(checker, item);
    if (
      !name ||
      (!topic && name.includes('://')) ||
      !(topic ? topicName : /^[\w][\w.:/-]{0,179}$/).test(name)
    ) {
      incomplete = true;
      continue;
    }
    effects.push({
      kind: topic ? 'topic' : 'event',
      name,
      relation: consuming ? 'consumes' : 'publishes',
      evidence: recording || outbox ? 'inferred' : 'direct',
      ...(topic || outbox || method === 'emitAsync' ? { async: true } : {}),
    });
  }
  return incomplete
    ? {
        effects,
        unresolved: topic ? 'Messaging topic is dynamic' : 'Event type is dynamic',
        touch: 'publishes',
      }
    : { effects };
}
