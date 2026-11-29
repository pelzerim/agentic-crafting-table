import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connectSupervisor } from './client.ts';
import { startSupervisor } from './supervisor.ts';
import type { SessionRecord } from './protocol.ts';

async function until(fn: () => Promise<boolean>) {
  const deadline = Date.now() + 10_000;
  while (!(await fn())) { if (Date.now() > deadline) throw new Error('Timed out'); await new Promise(done => setTimeout(done, 25)); }
}

test('a kept set that no live session claims leaves the file: not launched, unclaimed for too long, or its first start failed', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-supervisor-secrets-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, 'secrets.json');
  let supervisor = await startSupervisor(directory, { keepSecretsInFile: true });
  let client = await connectSupervisor(directory);
  t.after(async () => { client.close(); await supervisor.close(); });
  await client.call('secrets.provide', { sessionId: 'never-launched', environment: { DEPLOY_TOKEN: 'orphan-value' } });
  assert.equal(existsSync(file), true);
  client.close(); await supervisor.close();
  supervisor = await startSupervisor(directory, { keepSecretsInFile: true, unclaimedSecretsMs: 200 });
  client = await connectSupervisor(directory);
  assert.equal(existsSync(file), false, 'a restart drops a set whose session is not starting or running');
  await client.call('secrets.provide', { sessionId: 'unclaimed', environment: { DEPLOY_TOKEN: 'orphan-value' } });
  await until(async () => !existsSync(file));
  await client.call('secrets.provide', { sessionId: 'fails', environment: { DEPLOY_TOKEN: 'orphan-value' } });
  const launched = await client.call<{ session: SessionRecord }>('sessions.launch', { sessionId: 'fails', requestId: 'fails', nodeId: 'n', workspaceId: 'w', executable: join(directory, 'no-such-agent'), args: [], cwd: directory, cols: 80, rows: 24 });
  assert.equal(launched.session.state, 'failed');
  assert.equal(existsSync(file) ? readFileSync(file, 'utf8').includes('orphan-value') : false, false, 'a failed first start forgets its set');
});

test('the secrets file is written through a fresh private file, never through a link left in the folder', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-supervisor-secrets-link-')), outside = join(directory, 'outside.txt');
  t.after(() => rm(directory, { recursive: true, force: true }));
  const { writeFileSync, symlinkSync, statSync } = await import('node:fs');
  writeFileSync(outside, 'untouched');
  const supervisor = await startSupervisor(directory, { keepSecretsInFile: true }), client = await connectSupervisor(directory);
  t.after(async () => { client.close(); await supervisor.close(); });
  symlinkSync(outside, join(directory, 'secrets.json.tmp'));
  await client.call('secrets.provide', { sessionId: 'session', environment: { DEPLOY_TOKEN: 'linked-value' } });
  assert.equal(readFileSync(outside, 'utf8'), 'untouched');
  assert.equal(statSync(join(directory, 'secrets.json')).mode & 0o777, 0o600);
});

test('a provided set waits ten minutes for its launch', async () => {
  const { UNCLAIMED_SECRETS_MS } = await import('./supervisor.ts');
  assert.equal(UNCLAIMED_SECRETS_MS, 10 * 60_000);
});

test('the secrets file lives in a folder only its user can enter', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-supervisor-secrets-folder-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const { chmodSync, statSync } = await import('node:fs');
  chmodSync(directory, 0o755);
  const supervisor = await startSupervisor(directory, { keepSecretsInFile: true }), client = await connectSupervisor(directory);
  t.after(async () => { client.close(); await supervisor.close(); });
  await client.call('secrets.provide', { sessionId: 'session', environment: { DEPLOY_TOKEN: 'folder-value' } });
  assert.equal(statSync(directory).mode & 0o777, 0o700);
});

test('the doctor reads which names a session holds, never a value, and runs a program with that session\'s set only, its output discarded', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-supervisor-secret-run-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const supervisor = await startSupervisor(directory, { keepSecretsInFile: true }), client = await connectSupervisor(directory);
  t.after(async () => { client.close(); await supervisor.close(); });
  await client.call('secrets.provide', { sessionId: 'mine', environment: { DEPLOY_TOKEN: 'mine-value' } });
  await client.call('secrets.provide', { sessionId: 'other', environment: { OTHER_TOKEN: 'other-value' } });
  assert.deepEqual(await client.call('secrets.names', { sessionId: 'mine' }), { names: ['DEPLOY_TOKEN'] });
  assert.deepEqual(await client.call('secrets.names', { sessionId: 'nobody' }), { names: [] });
  const run = (script: string) => client.call<Record<string, unknown>>('secrets.run', { sessionId: 'mine', argv: ['/bin/sh', '-c', script], cwd: directory, timeoutSeconds: 10 });
  assert.deepEqual(await run('test "$DEPLOY_TOKEN" = mine-value && test -z "$OTHER_TOKEN" && echo $DEPLOY_TOKEN'), { exitCode: 0 }, 'only its own set, and only an exit code comes back');
  assert.deepEqual(await run('exit 3'), { exitCode: 3 });
});

test('a box supervisor runs checks and the doctor\'s programs with a fixed environment, never the one it was started with', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-supervisor-fixed-env-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  process.env.CRAFT_FIXED_ENV_PROBE = 'leaked';
  t.after(() => { delete process.env.CRAFT_FIXED_ENV_PROBE; });
  const supervisor = await startSupervisor(directory, { keepSecretsInFile: true, fixedCheckEnvironment: true }), client = await connectSupervisor(directory);
  t.after(async () => { client.close(); await supervisor.close(); });
  await client.call('secrets.provide', { sessionId: 'mine', environment: { DEPLOY_TOKEN: 'mine-value' } });
  const result = await client.call('secrets.run', { sessionId: 'mine', argv: ['/bin/sh', '-c', 'test "$PATH" = /usr/local/bin:/usr/bin:/bin && test -z "$CRAFT_FIXED_ENV_PROBE" && test "$DEPLOY_TOKEN" = mine-value'], cwd: directory, timeoutSeconds: 10 });
  assert.deepEqual(result, { exitCode: 0 });
});

test('BOX-SETUP-AGENT-02: a launch that takes the provider\'s variables from its bindings only gets none of the app\'s, its config files kept', async t => {
  const { SETUP_AGENT_VARIABLES, PROVIDER_FILE_VARIABLES } = await import('../remote-boxes/setup-agent-environment.ts');
  const credential = SETUP_AGENT_VARIABLES[0].replace(/_PROFILE$/, '_SECRET_ACCESS_KEY'), [profile] = SETUP_AGENT_VARIABLES, [configFile] = PROVIDER_FILE_VARIABLES;
  const directory = await mkdtemp(join(tmpdir(), 'craft-supervisor-provider-env-'));
  const before = { credential: process.env[credential], configFile: process.env[configFile] };
  process.env[credential] = 'app-credential-sentinel'; process.env[configFile] = '/fixture/provider-config';
  t.after(async () => {
    for (const [name, value] of [[credential, before.credential], [configFile, before.configFile]] as const) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(directory, { recursive: true, force: true });
  });
  const supervisor = await startSupervisor(directory), client = await connectSupervisor(directory);
  t.after(async () => { client.close(); await supervisor.close(); });
  const launch = (sessionId: string, only: boolean) => client.call('sessions.launch', { sessionId, requestId: sessionId, nodeId: 'n', workspaceId: 'w', executable: '/usr/bin/env', args: [], cwd: directory, cols: 200, rows: 50,
    bindings: { [profile]: 'person' }, ...(only ? { providerVariablesFromBindingsOnly: true } : {}) });
  const output = async (sessionId: string) => {
    let text = '';
    await until(async () => { const read = await client.call<{ session: SessionRecord; chunks: { data: string }[] }>('sessions.read', { sessionId }); text = read.chunks.map(chunk => chunk.data).join(''); return read.session.state !== 'running' && read.session.state !== 'starting'; });
    return text;
  };
  await launch('only', true); await launch('inherits', false);
  const only = await output('only'), inherits = await output('inherits');
  assert.ok(!only.includes('app-credential-sentinel'), only);
  assert.match(only, new RegExp(`${profile}=person`)); assert.match(only, new RegExp(`${configFile}=/fixture/provider-config`));
  assert.ok(inherits.includes('app-credential-sentinel'), 'without the option the session inherits as before');
});
