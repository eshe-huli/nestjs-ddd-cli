import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const [major, manager, mode] = process.argv.slice(2);
assert(['11', '12'].includes(major), 'Pass Nest major 11 or 12');
assert(['npm', 'bun'].includes(manager), 'Pass npm or bun');
assert(mode === undefined || mode === '--compile-only', 'Unknown verification mode');
const compileOnly = mode === '--compile-only';
const databaseUrl = process.env.DDD_COMPAT_DATABASE_URL;
if (!compileOnly) {
  assert(databaseUrl, 'A disposable local PostgreSQL database is required');
  const parsed = new URL(databaseUrl);
  assert.equal(parsed.protocol, 'postgres:');
  assert(['127.0.0.1', 'localhost'].includes(parsed.hostname), 'Only loopback is supported');
  assert.equal(parsed.pathname, '/ddd_compat', 'Use the disposable ddd_compat database');
}
const repository = fileURLToPath(new URL('../..', import.meta.url));
const temporary = await mkdtemp(path.join(os.tmpdir(), 'ddd-consumer-matrix-'));
const environment = { ...process.env, NODE_ENV: 'test', HUSKY: '0' };
let service;

function run(command, args, cwd, env = environment, output = 'inherit') {
  const result = spawnSync(command, args, {
    cwd,
    env,
    stdio: ['ignore', output, 'inherit'],
    encoding: 'utf8',
    timeout: 180_000,
  });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, `${command} ${args[0]} failed`);
  return result.stdout;
}

try {
  // Exercise the shipped files, rather than a source-only import.
  const packaged = JSON.parse(
    run(
      'npm',
      ['pack', '--ignore-scripts', '--json', '--pack-destination', temporary],
      repository,
      environment,
      'pipe',
    ),
  );
  const tooling = path.join(temporary, 'tooling');
  await mkdir(tooling);
  await writeFile(
    path.join(tooling, 'package.json'),
    JSON.stringify({ name: 'consumer-tooling', private: true }),
  );
  run(
    'npm',
    ['install', '--no-audit', '--no-fund', path.join(temporary, packaged[0].filename)],
    tooling,
  );
  const cli = path.join(tooling, 'node_modules/nestjs-ddd-cli/dist/index.js');
  const name = `consumer-${major}-${manager}`;
  const fixture = path.join(temporary, name);
  run(
    process.execPath,
    [
      cli,
      'init',
      name,
      '--path',
      temporary,
      '--nest-major',
      major,
      '--package-manager',
      manager,
      '--skip-install',
    ],
    temporary,
  );
  run(
    process.execPath,
    [
      cli,
      'scaffold',
      'Invoice',
      '-m',
      'billing',
      '--fields',
      'amount:money reference:string:unique',
      '--no-delete',
      '--path',
      fixture,
    ],
    fixture,
  );
  run(manager, ['install'], fixture);
  run(manager, ['run', 'typecheck'], fixture);
  const core = JSON.parse(
    await readFile(path.join(fixture, 'node_modules/@nestjs/core/package.json'), 'utf8'),
  );
  assert.equal(
    core.version.split('.')[0],
    major,
    'The installed Nest major must match the profile',
  );

  if (compileOnly) {
    if (manager === 'npm') run(manager, ['run', 'build'], fixture);
    console.log(
      `Nest ${core.version} / ${manager}: packed generation and compile passed; database boot not run`,
    );
  } else {
    // Reserve an OS-selected port; the isolated CI runner owns this service and database.
    const listener = net.createServer();
    listener.listen(0, '127.0.0.1');
    await once(listener, 'listening');
    const port = listener.address().port;
    listener.close();
    await once(listener, 'close');
    const runtimeEnv = { ...environment, DATABASE_URL: databaseUrl, PORT: String(port) };
    run(manager, ['run', 'migration:run'], fixture, runtimeEnv);
    service = spawn(
      manager === 'npm' ? process.execPath : 'bun',
      [manager === 'npm' ? 'dist/main.js' : 'src/main.ts'],
      { cwd: fixture, env: runtimeEnv, stdio: ['ignore', 'inherit', 'inherit'] },
    );
    const origin = `http://127.0.0.1:${port}`;
    let ready = false;
    for (let attempt = 0; attempt < 60; attempt++) {
      if (service.exitCode !== null)
        throw new Error(`Generated service exited ${service.exitCode}`);
      try {
        const response = await fetch(`${origin}/health/ready`, {
          signal: AbortSignal.timeout(1000),
        });
        ready = response.ok && (await response.json()).status === 'ok';
      } catch {
        /* Boot is still in progress. */
      }
      if (ready) break;
      await delay(500);
    }
    assert(ready, 'Generated service and PostgreSQL did not become ready');
    const live = await fetch(`${origin}/health`);
    assert(live.ok);
    assert.equal((await live.json()).status, 'ok');
    const openapi = await fetch(`${origin}/docs-json`);
    assert(openapi.ok, 'Generated OpenAPI must be available in the test environment');
    const spec = await openapi.json();
    assert(spec.paths['/invoices']?.post, 'Scaffolded invoice creation must appear in OpenAPI');
    for (const route of Object.values(spec.paths))
      assert(!route.delete, 'No DELETE route in the no-delete profile');
    console.log(
      `Nest ${core.version} / ${manager}: packed generation, migration, readiness and OpenAPI passed`,
    );
  }
} finally {
  if (service && service.exitCode === null) {
    const exit = once(service, 'exit');
    service.kill('SIGTERM');
    await Promise.race([exit, delay(5000)]);
    if (service.exitCode === null && service.signalCode === null) {
      service.kill('SIGKILL');
      await exit;
    }
  }
  await rm(temporary, { recursive: true, force: true });
}
