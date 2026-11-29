import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { connectSupervisor } from '../../packages/session-runtime/client.ts';
import { DOCTOR_FACTS } from '../../packages/remote-boxes/doctor.ts';

const standalone = resolve('dist/supervisor-node');
async function until(fn, timeout = 15_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) { const result = await fn(); if (result) return result; await new Promise(done => setTimeout(done, 50)); }
  throw new Error('Timed out');
}

test('act-box doctor, as built for the box, names the checked session\'s secrets through its supervisor and never holds or passes on a value', { timeout: 60_000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-box-doctor-')), home = await mkdtemp(join(tmpdir(), 'craft-box-doctor-home-'));
  const child = spawn(process.execPath, [join(standalone, 'session-supervisor.cjs'), '--keep-secrets-in-file'], { stdio: ['ignore', 'pipe', 'pipe'],
    env: { PATH: '/usr/bin:/bin', HOME: directory, SHELL: '/bin/sh', ACT_DATA_DIR: directory, TERM: 'dumb' } });
  t.after(async () => { if (child.exitCode === null) { const exited = once(child, 'exit'); child.kill('SIGTERM'); await exited; } await rm(directory, { recursive: true, force: true }); await rm(home, { recursive: true, force: true }); });
  const client = await until(() => connectSupervisor(directory).catch(() => undefined));
  const value = 'doctor-sentinel-value-0123456789abcdef';
  await client.call('secrets.provide', { sessionId: 'session-doctor', environment: { CLAUDE_CODE_OAUTH_TOKEN: value } });
  client.close();
  // A claude placed earlier on the path is never the one run: the doctor calls the installed path. Nothing reaches a model.
  const bin = join(home, 'bin'); await (await import('node:fs/promises')).mkdir(bin);
  await writeFile(join(bin, 'claude'), `#!/bin/sh\ntouch ${join(home, 'path-claude-ran')}\n`, { mode: 0o755 });
  const { stdout, code } = await new Promise(done => execFile(process.execPath, [join(standalone, 'box-doctor.cjs'), 'doctor'], { env: { PATH: `${bin}:/usr/bin:/bin`, HOME: home, ACT_DATA_DIR: directory, ACT_BUNDLE_DIR: standalone, ACT_SESSION_ID: 'session-doctor' } },
    (error, stdout) => done({ stdout, code: error ? error.code : 0 })));
  const lines = stdout.trim().split('\n');
  assert.deepEqual(lines.map(line => line.split(' ').filter(Boolean)[1].replace(/:$/, '')), DOCTOR_FACTS.slice(0, 7));
  for (const fact of ['supervisor', 'hooks', 'agent-sign-in']) assert.match(stdout, new RegExp(`^ok {3}${fact}:`, 'm'), `${fact} holds:\n${stdout}`);
  assert.match(stdout, /agent-sign-in: signed in through the granted secret CLAUDE_CODE_OAUTH_TOKEN/);
  assert.ok(!stdout.includes(value));
  const { existsSync } = await import('node:fs');
  assert.equal(existsSync(join(home, 'path-claude-ran')), false);
  // A home without a git identity fails that fact, and the doctor with it.
  assert.match(stdout, /^FAIL git-identity:/m); assert.equal(code, 1);
});

test('the doctor answers for the setup session\'s granted names both as its goal check runs it and as the app reads it afterwards, and fails both without them', { timeout: 240_000 }, async t => {
  const { doctorCommand } = await import('../../packages/remote-boxes/doctor.ts');
  const { chmod } = await import('node:fs/promises');
  const directory = await mkdtemp(join(tmpdir(), 'craft-box-doctor-callers-')), home = await mkdtemp(join(tmpdir(), 'craft-box-doctor-callers-home-'));
  const child = spawn(process.execPath, [join(standalone, 'session-supervisor.cjs'), '--keep-secrets-in-file', '--fixed-check-environment'], { stdio: ['ignore', 'pipe', 'pipe'],
    env: { PATH: '/usr/bin:/bin', HOME: directory, SHELL: '/bin/sh', ACT_DATA_DIR: directory, TERM: 'dumb' } });
  t.after(async () => { if (child.exitCode === null) { const exited = once(child, 'exit'); child.kill('SIGTERM'); await exited; } await rm(directory, { recursive: true, force: true }); await rm(home, { recursive: true, force: true }); });
  const client = await until(() => connectSupervisor(directory).catch(() => undefined));
  await client.call('secrets.provide', { sessionId: 'setup-session', environment: { CLAUDE_CODE_OAUTH_TOKEN: 'value-never-printed-0123456789' } });
  client.close();
  // The box's `act-box`, as the install writes it: it sets the supervisor's and the bundle's folders and nothing else.
  const actBox = join(home, 'act-box');
  await writeFile(actBox, `#!/bin/sh\nACT_DATA_DIR=${directory} ACT_BUNDLE_DIR=${standalone} exec ${process.execPath} ${join(standalone, 'box-doctor.cjs')} "$@"\n`); await chmod(actBox, 0o755);
  const sh = (script, env) => new Promise(done => execFile('/bin/sh', ['-c', script], { env }, (_error, stdout) => done(stdout)));
  // 1. As the setup goal's check: the supervisor's fixed environment and the session's id.
  const asCheck = await new Promise(done => execFile(actBox, ['doctor'], { env: { PATH: '/usr/local/bin:/usr/bin:/bin', HOME: home, LANG: 'C.UTF-8', ACT_SESSION_ID: 'setup-session' } }, (_error, stdout) => done(stdout)));
  assert.match(asCheck, /^ok {3}agent-sign-in: signed in through the granted secret CLAUDE_CODE_OAUTH_TOKEN/m, asCheck);
  // 2. As the app reads it over the link after the setup ended: a plain shell of the box user, no session around it.
  const asApp = await sh(doctorCommand([actBox, 'doctor'], 'setup-session'), { PATH: '/usr/bin:/bin', HOME: home });
  assert.match(asApp, /^ok {3}agent-sign-in: signed in through the granted secret CLAUDE_CODE_OAUTH_TOKEN/m, asApp);
  // 3. Without the names in the set, both fail.
  const other = await sh(doctorCommand([actBox, 'doctor'], 'a-session-with-nothing'), { PATH: '/usr/bin:/bin', HOME: home });
  assert.match(other, /^FAIL agent-sign-in:/m);
  assert.ok(!`${asCheck}${asApp}${other}`.includes('value-never-printed'));
});
