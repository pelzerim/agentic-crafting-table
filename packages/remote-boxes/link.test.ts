import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { workspacePaths } from '../workspace-service/paths.ts';
import { BOX_MCP_SOCKET, BoxLink, commandArguments, forwardArguments, knownHostsLine, permanentLinkFailure, linkArguments, measureRoundTrip, proxyCommandText, roundTripStats, supervisorSocketOnBox } from './link.ts';
import type { LinkProcess, LinkState } from './link.ts';

const paths = { keyFile: '/data/Application Support/boxes/id_ed25519', knownHostsFile: '/tmp/act-box-501/0b6c2f7e.known_hosts', controlPath: '/tmp/act-box-501/0b6c2f7e.ctl', localSocket: '/tmp/act-box-501/0b6c2f7e.sock' };
const target = { boxId: '0b6c2f7e-1d1e-4c55-9a6b-3f1a2b3c4d5e', machineId: 'machine-12', remoteSocket: '/tmp/agent-crafting-table-1000/abc.sock', proxyCommand: ['proxy-tool', 'session', '--target', 'machine-12', '--parameters', 'portNumber=%p', '--profile', 'my profile'] };

test('BOX-LINK-03: the link is one ssh process: no command, control master, the supervisor socket forwarded, the pinned key only', () => {
  assert.deepEqual(linkArguments(paths, target), ['-F', 'none', '-i', paths.keyFile, '-o', 'IdentitiesOnly=yes', '-o', 'IdentityAgent=none', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes',
    '-o', `UserKnownHostsFile=${paths.knownHostsFile}`, '-o', 'GlobalKnownHostsFile=/dev/null', '-o', 'HostKeyAlias=act-box-0b6c2f7e', '-o', 'UpdateHostKeys=no', '-o', 'CheckHostIP=no',
    '-o', `ProxyCommand=proxy-tool session --target machine-12 --parameters portNumber=%p --profile 'my profile'`, '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=3', '-o', 'ConnectTimeout=60',
    '-S', paths.controlPath, '-N', '-M', '-o', 'ControlPersist=no', '-o', 'ExitOnForwardFailure=yes', '-o', 'StreamLocalBindUnlink=yes',
    '-L', `${paths.localSocket}:${target.remoteSocket}`, 'ubuntu@machine-12']);
  assert.deepEqual(commandArguments(paths, target).slice(-6), ['-o', 'ControlMaster=no', '-T', 'ubuntu@machine-12', 'sh', '-s'], 'a command reads its script from standard input');
  assert.equal(knownHostsLine(target.boxId, 'ssh-ed25519 AAAAkey'), 'act-box-0b6c2f7e ssh-ed25519 AAAAkey\n', 'the pin is stored under the box, which keeps it across a disk move');
  assert.throws(() => linkArguments(paths, { ...target, machineId: 'machine; rm -rf /' }), /machine id/);
  assert.throws(() => linkArguments({ ...paths, localSocket: '/tmp/with space.sock' }, target), /plain absolute path/);
  assert.throws(() => proxyCommandText(['tool', '100%']), /may not contain %/);
  assert.equal(proxyCommandText(['tool', `it's`]), `tool 'it'\\''s'`);
});

test('the supervisor socket on the box is where the supervisor listens for that folder', () => {
  const uid = process.getuid?.();
  if (uid === undefined || process.platform === 'win32') return;
  const folder = mkdtempSync(join(tmpdir(), 'act-box-socket-'));
  try { assert.equal(supervisorSocketOnBox(folder, uid), workspacePaths(folder).socket); } finally { rmSync(folder, { recursive: true, force: true }); }
});

class FakeProcess extends EventEmitter implements LinkProcess {
  stderr = new PassThrough(); stdout = new PassThrough(); stdin = new PassThrough();
  killed = false;
  kill() { this.killed = true; setImmediate(() => this.emit('exit', null, 'SIGTERM')); return true; }
  end(code: number, said = '') { this.stderr.write(said); setImmediate(() => this.emit('exit', code, null)); }
}
async function until(fn: () => boolean) { const deadline = Date.now() + 3000; while (!fn()) { if (Date.now() > deadline) throw new Error('timed out'); await new Promise(resolve => setTimeout(resolve, 5)); } }

test('BOX-LINK-03: the link reconnects with backoff, says connected only once the forwarded socket answers, and stops for good on stop', async () => {
  const spawned: FakeProcess[] = [], starts: number[] = [], states: LinkState[] = [];
  let answering = false;
  const link = new BoxLink(paths, target, { spawn: () => { const child = new FakeProcess(); spawned.push(child); starts.push(Date.now()); return child; }, ready: async () => answering, backoffMs: [20, 60], readyPollMs: 5 });
  link.onState(state => { states.push(state); });
  link.start();
  await until(() => spawned.length === 1);
  assert.equal(link.state, 'not connected', 'ssh running is not yet a connection');
  answering = true;
  await until(() => link.state === 'connected');
  answering = false; spawned[0].end(255, 'Connection closed by remote host\n');
  await until(() => link.state === 'not connected');
  assert.match(link.lastError ?? '', /Connection closed/);
  await until(() => spawned.length === 2);
  spawned[1].end(255); await until(() => spawned.length === 3);
  spawned[2].end(255); await until(() => spawned.length === 4);
  const waits = starts.slice(1).map((at, index) => at - starts[index]);
  assert.ok(waits[0] >= 18 && waits[1] >= 18 && waits[2] >= 55, `the waits grow and then repeat the last: ${waits.join(', ')}`);
  answering = true; await until(() => link.state === 'connected');
  link.stop();
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(spawned.length, 4, 'nothing starts again after stop');
  assert.deepEqual(states, ['connected', 'not connected', 'connected', 'not connected']);
});

test('BOX-LINK-02: a changed host key refuses the connection and is never retried', async () => {
  const spawned: FakeProcess[] = [], reasons: string[] = [];
  const link = new BoxLink(paths, target, { spawn: () => { const child = new FakeProcess(); spawned.push(child); return child; }, ready: async () => false, backoffMs: [5], readyPollMs: 5 });
  link.onState((_state, reason) => { if (reason) reasons.push(reason); });
  link.start();
  await until(() => spawned.length === 1);
  spawned[0].end(255, '@@@@@@@@@@@\n@    WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!     @\nHost key verification failed.\n');
  await until(() => link.state === 'host key refused');
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(spawned.length, 1);
  assert.match(reasons.join(), /another host key/);
});

test('a command and a file copy run over the connection as a script on standard input', async () => {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'act-box-copy-')));
  const scripts: string[] = [];
  // ssh stand-in: run the command's script with the local shell, exactly as the box user's shell would.
  const link = new BoxLink(paths, target, { ready: async () => true, readyPollMs: 5, spawn: (_command, args) => {
    if (args.includes('-N')) return new FakeProcess();
    const child = spawn('/bin/sh', ['-s'], { stdio: ['pipe', 'pipe', 'pipe'] });
    return { stdout: child.stdout, stderr: child.stderr, kill: (signal?: NodeJS.Signals) => child.kill(signal), on: (event: string, listener: (...args: any[]) => void) => child.on(event, listener),
      stdin: { end: (data?: string | Buffer) => { if (data) scripts.push(String(data)); child.stdin.end(data); } } } as LinkProcess;
  } });
  try {
    await assert.rejects(link.command('echo hi'), /not connected/);
    link.start(); await until(() => link.state === 'connected');
    assert.equal(await link.command('echo "$((1 + 1))"'), '2\n');
    await assert.rejects(link.command('echo bad >&2; exit 3'), /failed \(3\): bad/);
    const content = Buffer.from([0, 1, 2, 255, 10, 39, 34]).toString('binary').repeat(100);
    await link.copy(join(directory, 'nested', 'file.bin'), Buffer.from(content, 'binary'), 0o600);
    assert.deepEqual(readFileSync(join(directory, 'nested', 'file.bin')), Buffer.from(content, 'binary'));
    assert.equal(statSync(join(directory, 'nested', 'file.bin')).mode & 0o777, 0o600);
    assert.ok(!scripts.some(script => script.includes(content)), 'file content travels encoded, never as shell text');
  } finally { link.stop(); rmSync(directory, { recursive: true, force: true }); }
});

test('BOX-LINK-05: round-trip times give min, median and 95th percentile', async () => {
  assert.deepEqual(roundTripStats([5, 1, 3, 2, 4]), { min: 1, median: 3, p95: 5, samples: 5 });
  assert.deepEqual(roundTripStats([1, 2, 3, 4]), { min: 1, median: 2.5, p95: 4, samples: 4 });
  const times = Array.from({ length: 100 }, (_, index) => index + 1);
  assert.equal(roundTripStats(times).p95, 95);
  let clock = 0, calls = 0;
  const measured = await measureRoundTrip(async () => { calls++; clock += calls; }, 4, () => clock);
  assert.deepEqual(measured, { min: 1, median: 2.5, p95: 4, samples: 4 });
  assert.throws(() => roundTripStats([]), /No round trips/);
});

test('a path copied to the box may not carry shell characters', async () => {
  const link = new BoxLink(paths, target, { ready: async () => true });
  for (const path of ['/home/ubuntu/$(touch x)', '/home/ubuntu/a;b', '/home/ubuntu/a`b`', '/home/ubuntu/a|b', '/home/ubuntu/a&b'])
    await assert.rejects(link.copy(path, Buffer.from('x')), /plain absolute path/, path);
});

test('the link reports the proxy command\'s own reason, not ssh\'s closing line', async () => {
  const spawned: FakeProcess[] = [];
  const link = new BoxLink(paths, target, { spawn: () => { const child = new FakeProcess(); spawned.push(child); return child; }, ready: async () => false, backoffMs: [10_000], readyPollMs: 5 });
  link.start();
  await until(() => spawned.length === 1);
  spawned[0].end(255, '\nAn error occurred (TargetNotConnected) when calling the StartSession operation: machine-12 is not connected.\nkex_exchange_identification: Connection closed by remote host\nConnection closed by UNKNOWN port 65535\n');
  await until(() => link.lastError !== undefined);
  assert.equal(link.lastError, 'An error occurred (TargetNotConnected) when calling the StartSession operation: machine-12 is not connected.');
  link.stop();
});

test('the link counts the same failure in a row and tells which failures will not heal by waiting', async () => {
  const spawned: FakeProcess[] = [];
  const link = new BoxLink(paths, target, { spawn: () => { const child = new FakeProcess(); spawned.push(child); return child; }, ready: async () => false, backoffMs: [1], readyPollMs: 5 });
  link.start();
  for (let index = 0; index < 3; index++) { await until(() => spawned.length === index + 1); spawned[index].end(255, '/bin/sh: session-tool: Bad CPU type in executable\nConnection closed by UNKNOWN port 65535\n'); }
  await until(() => link.failuresInRow === 3);
  await until(() => spawned.length === 4); spawned[3].end(255, 'An error occurred (TargetNotConnected) when calling the StartSession operation: not connected\n');
  await until(() => link.failuresInRow === 1);
  link.stop();
  for (const reason of ['/bin/sh: session-tool: Bad CPU type in executable', 'zsh:1: command not found: session-tool', 'An error occurred (AccessDeniedException) when calling the StartSession operation: denied', '/bin/sh: tool: cannot execute binary file'])
    assert.equal(permanentLinkFailure(reason), true, reason);
  for (const reason of ['An error occurred (TargetNotConnected) when calling the StartSession operation: machine-12 is not connected.', 'Connection timed out', undefined])
    assert.equal(permanentLinkFailure(reason), false, String(reason));
});

test('BOX-MCP-03: the app\'s tool endpoint is forwarded to the box over the open connection, its stale socket removed first', async () => {
  const local = '/tmp/act-box-501/0b6c2f7e.mcp';
  assert.deepEqual(forwardArguments(paths, target, BOX_MCP_SOCKET, local).slice(-5), ['-O', 'forward', '-R', `${BOX_MCP_SOCKET}:${local}`, 'ubuntu@machine-12']);
  assert.ok(forwardArguments(paths, target, BOX_MCP_SOCKET, local).includes(`UserKnownHostsFile=${paths.knownHostsFile}`), 'the pinned key only');
  assert.throws(() => forwardArguments(paths, target, '/home/ubuntu/with space.sock', local), /plain absolute path/);
  const calls: string[][] = [], scripts: string[] = [];
  const link = new BoxLink(paths, target, { ready: async () => true, readyPollMs: 5, spawn: (_command, args) => {
    calls.push(args);
    const child = new FakeProcess();
    if (args.includes('-N')) return child;
    child.stdin = Object.assign(new PassThrough(), { end: (data?: string) => { if (data) scripts.push(data); setImmediate(() => child.emit('exit', 0, null)); return child.stdin; } }) as never;
    if (args.includes('-O')) setImmediate(() => child.emit('exit', 0, null));
    return child;
  } });
  link.start(); await until(() => link.state === 'connected');
  await link.forwardToBox(BOX_MCP_SOCKET, local);
  assert.match(scripts.at(-1)!, /rm -f \/home\/ubuntu\/\.act-box\/mcp\/app\.sock/);
  assert.match(scripts.at(-1)!, /chmod 700 \/home\/ubuntu\/\.act-box\/mcp/);
  assert.deepEqual(calls.at(-1)!.slice(-5), ['-O', 'forward', '-R', `${BOX_MCP_SOCKET}:${local}`, 'ubuntu@machine-12']);
  link.stop();
});

test('M3: a command whose output passes the cap is ended and refused, so a box cannot flood this computer', async () => {
  const { COMMAND_OUTPUT_LIMIT } = await import('./link.ts');
  const link = new BoxLink(paths, target, { ready: async () => true, readyPollMs: 5, spawn: (_command, args) => {
    const child = new FakeProcess();
    if (!args.includes('-N')) setImmediate(() => { child.stdout.write('y'.repeat(COMMAND_OUTPUT_LIMIT + 10)); });
    return child;
  } });
  link.start(); await until(() => link.state === 'connected');
  await assert.rejects(link.command('yes'), /more output than/);
  link.stop();
});
