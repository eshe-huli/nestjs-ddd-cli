import { readFileSync, statSync } from 'node:fs';
import type { TraceCall } from '../model';

function invalid(): never {
  throw new Error(
    'Expected a JSON array of {from, to, trace?} calls or an OTLP JSON trace export.',
  );
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid();
  return value as Record<string, unknown>;
}

function list(value: unknown): unknown[] {
  if (!Array.isArray(value)) invalid();
  return value;
}

function text(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) invalid();
  return value;
}

function simpleCall(value: unknown): TraceCall {
  const row = record(value);
  const call: TraceCall = { from: text(row['from']), to: text(row['to']) };
  if (row['trace'] !== undefined) call.trace = text(row['trace']);
  const invocation = row['invocation'];
  if (invocation !== undefined) {
    if (typeof invocation !== 'number' || !Number.isSafeInteger(invocation) || invocation < 0)
      invalid();
    call.invocation = invocation;
  }
  return call;
}

interface Span {
  name: string;
  parent?: string;
  start?: bigint;
}

function startTime(value: unknown): bigint | undefined {
  if (value === undefined) return;
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return BigInt(value);
  if (typeof value !== 'string' || !/^\d{1,20}$/.test(value)) invalid();
  return BigInt(value);
}

function otlpTraces(input: unknown) {
  const traces = new Map<string, Map<string, Span>>();
  for (const resource of list(record(input)['resourceSpans'])) {
    for (const scope of list(record(resource)['scopeSpans'])) {
      for (const value of list(record(scope)['spans'])) {
        const row = record(value);
        const traceId = text(row['traceId']);
        const id = text(row['spanId']);
        const parent = row['parentSpanId'];
        const spans = traces.get(traceId) ?? new Map<string, Span>();
        if (spans.has(id) || parent === id) invalid();
        spans.set(id, {
          name: text(row['name']),
          parent: parent === undefined || parent === '' ? undefined : text(parent),
          start: startTime(row['startTimeUnixNano']),
        });
        traces.set(traceId, spans);
      }
    }
  }

  return traces;
}

function otlpCalls(input: unknown): TraceCall[] {
  const calls: TraceCall[] = [];
  let ordinal = 0;
  for (const spans of otlpTraces(input).values()) {
    // Keep nested calls together when rendering. Parentage, not the operation name,
    // distinguishes separate invocations of the same function in one trace.
    const trace = String(++ordinal);
    const parents = new Map<string, number>();
    const children = [...spans.values()].filter((span) => span.parent !== undefined);
    if (children.every((s) => s.start !== undefined)) {
      children.sort((a, b) => Number((a.start ?? 0n) - (b.start ?? 0n)));
    }
    for (const { name, parent } of children) {
      if (!parent) continue;
      const invocation = parents.get(parent) ?? parents.size + 1;
      parents.set(parent, invocation);
      // An absent parent in a partial export remains visible as an unknown caller.
      const from = spans.get(parent)?.name ?? '';
      calls.push({ from, to: name, trace, invocation });
    }
  }
  return calls;
}

/** Extract only call labels and grouping. No attributes, events, payloads or raw JSON errors. */
export function readTrace(file: string): TraceCall[] {
  let input: unknown;
  try {
    if (!statSync(file).isFile()) throw new Error();
    input = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    throw new Error('Unable to read trace. Provide a local file containing valid JSON.');
  }
  return Array.isArray(input) ? input.map(simpleCall) : otlpCalls(input);
}
