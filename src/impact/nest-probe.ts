/**
 * Run by `ddd impact nest` as its own process, in the service's folder and with the service's
 * own NestJS. It asks NestJS which class receives which, in preview mode: NestJS works out the whole
 * graph and creates nothing, so no provider's constructor runs and no connection is opened.
 *
 *   node nest-probe.js <built module file> <file to write>
 */
import * as fs from 'fs';
import { createRequire } from 'module';
import * as path from 'path';

/** One constructor argument as NestJS resolves it. */
export interface NestInjection {
  class: string;
  index: number;
  token: string;
  /** The class that answers; null for a factory or a plain value. */
  to: string | null;
}

interface Wrapper {
  id: string;
  metatype: unknown;
  isAlias?: boolean;
  inject?: unknown[] | null;
  host?: { providers: Map<unknown, Wrapper> };
}
interface NestModule {
  providers: Map<unknown, Wrapper>;
  controllers: Map<unknown, Wrapper>;
  injectables: Map<unknown, Wrapper>;
}
interface GraphEdge {
  source: string;
  target: string;
  metadata: { type: string; injectionType?: string; keyOrIndex?: unknown };
}

const nameOf = (value: unknown): string => {
  if (typeof value === 'function') return value.name;
  if (typeof value === 'symbol') return value.description ?? '';
  return String(value);
};
const isClass = (value: unknown): value is { name: string } =>
  typeof value === 'function' && /^class\b/.test(Function.prototype.toString.call(value));

async function probe(file: string): Promise<NestInjection[]> {
  const load = createRequire(path.join(process.cwd(), 'package.json'));
  load('reflect-metadata');
  const core = load('@nestjs/core') as {
    NestFactory: {
      createApplicationContext(
        module: unknown,
        options: object,
      ): Promise<{ get(t: unknown): unknown }>;
    };
    SerializedGraph: unknown;
    ModulesContainer: unknown;
  };
  const made = load(path.resolve(file)) as Record<string, unknown>;
  const classes = Object.values(made).filter(isClass);
  const root = classes.find((c) => c.name === 'AppModule') ?? classes[0];
  if (!root) throw new Error(`${file} exports no module class`);

  const app = await core.NestFactory.createApplicationContext(root, {
    preview: true,
    snapshot: true,
    abortOnError: false,
    logger: ['error'],
  });
  const wrappers = new Map<string, Wrapper>();
  const tokens = new Map<string, string>();
  const modules = app.get(core.ModulesContainer) as Map<string, NestModule>;
  for (const module of modules.values()) {
    for (const items of [module.providers, module.controllers, module.injectables]) {
      for (const [token, wrapper] of items) {
        wrappers.set(wrapper.id, wrapper);
        tokens.set(wrapper.id, nameOf(token));
      }
    }
  }
  /** `useExisting` names another token: follow it to the class. */
  const classBehind = (wrapper: Wrapper | undefined, hops = 0): string | null => {
    if (!wrapper || hops > 10) return null;
    if (wrapper.isAlias) {
      const next = wrapper.inject?.[0];
      const there = wrapper.host?.providers.get(next);
      return there ? classBehind(there, hops + 1) : isClass(next) ? next.name : null;
    }
    return isClass(wrapper.metatype) ? wrapper.metatype.name : null;
  };

  const graph = JSON.parse(String(app.get(core.SerializedGraph))) as {
    edges: Record<string, GraphEdge>;
  };
  const found: NestInjection[] = [];
  for (const { source, target, metadata } of Object.values(graph.edges)) {
    if (metadata.type !== 'class-to-class' || metadata.injectionType !== 'constructor') continue;
    const from = classBehind(wrappers.get(source));
    if (!from || wrappers.get(source)?.isAlias) continue;
    found.push({
      class: from,
      index: Number(metadata.keyOrIndex),
      token: tokens.get(target) ?? '',
      to: classBehind(wrappers.get(target)),
    });
  }
  return found;
}

/* istanbul ignore next: runs as its own process */
if (require.main === module) {
  probe(process.argv[2] ?? '')
    .then((found) => {
      fs.writeFileSync(process.argv[3] ?? '', JSON.stringify(found));
      process.exit(0);
    })
    .catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exit(1);
    });
}
