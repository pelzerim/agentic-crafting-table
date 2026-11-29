import test from 'node:test';
import assert from 'node:assert/strict';
import { FakeMachines } from './fake-machines.ts';
import { BoxCloud } from './lifecycle.ts';
import { listTestResources, removeTestResources, requireTestOnly } from './live-run.ts';

const spec = { size: 'small' as const, diskGb: 50, market: 'spot' as const, instanceProfile: 'box-profile', securityGroupName: 'act-box' };
const options = { sleep: async () => {}, pollMs: 0, waitMs: 2000 };

test('the live run removes exactly what carries its test tag and leaves every other box alone', async () => {
  const machines = new FakeMachines();
  const real = new BoxCloud(machines, options), live = new BoxCloud(machines, { ...options, test: true });
  const kept = await real.create({ boxId: '11111111-0000-4000-8000-000000000001', itemId: 'a', workspaceHash: 'w' }, spec);
  await live.create({ boxId: '22222222-0000-4000-8000-000000000002', itemId: 'b', workspaceHash: 'w' }, spec);
  // A resource of a test box that lost its test tag is not the run's to remove.
  const left = await removeTestResources(machines, options);
  assert.deepEqual(left, { machines: [], disks: [], spotRequests: [], securityGroups: [] });
  const inventory = machines.inventory();
  assert.deepEqual(inventory.machines.map(machine => machine.id), [kept.machineId]);
  assert.deepEqual(inventory.disks.map(disk => disk.id), [kept.diskId]);
  assert.deepEqual(inventory.spotRequests.map(request => request.machineId), [kept.machineId]);
});

test('terminating a box in the live run is refused unless every one of its resources carries the test tag', async () => {
  const machines = new FakeMachines(), real = new BoxCloud(machines, options), live = new BoxCloud(machines, { ...options, test: true });
  const realId = '33333333-0000-4000-8000-000000000003', liveId = '44444444-0000-4000-8000-000000000004';
  await real.create({ boxId: realId, itemId: 'a', workspaceHash: 'w' }, spec);
  const placement = await live.create({ boxId: liveId, itemId: 'b', workspaceHash: 'w' }, spec);
  const inventory = await real.inventory();
  assert.throws(() => requireTestOnly(inventory.find(box => box.boxId === realId), realId), /do not carry act:test=1|does not carry act:test=1/);
  assert.throws(() => requireTestOnly(undefined, 'nothing'), /nothing of box/);
  requireTestOnly(inventory.find(box => box.boxId === liveId), liveId);
  await machines.untag([placement.diskId], ['act:test']);
  const untagged = (await real.inventory()).find(box => box.boxId === liveId);
  assert.throws(() => requireTestOnly(untagged, liveId), new RegExp(placement.diskId));
  assert.equal((await listTestResources(machines)).disks.length, 0, 'a disk without the tag is not listed as the run\'s');
});

test('the live absence check reads its value on standard input, prints only counts, and searches the supervisor\'s log, journal and launch folders but its secrets file', async () => {
  const { execFileSync } = await import('node:child_process');
  const { mkdtempSync, mkdirSync, rmSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { valueAbsenceScript } = await import('./live-run.ts');
  const home = mkdtempSync(join(tmpdir(), 'act-absence-'));
  try {
    const value = 'absence-sentinel-0123456789';
    const supervisor = join(home, 'supervisor');
    mkdirSync(join(supervisor, 'agent-launches', 's1'), { recursive: true });
    writeFileSync(join(supervisor, 'secrets.json'), JSON.stringify({ s1: { X: value } }));
    writeFileSync(join(supervisor, 'supervisor.sqlite'), 'journal without it');
    writeFileSync(join(home, 'journalctl'), '#!/bin/sh\necho "log line"\n', { mode: 0o755 });
    const script = valueAbsenceScript(value, { boxDirectory: home, units: ['act-supervisor'] });
    const lines = script.split('\n');
    assert.ok(lines.some(line => line === value), 'the value is a line of a here-document, read on standard input');
    assert.ok(!lines.some(line => line !== value && line.includes(value)), 'no command line carries it');
    const run = () => execFileSync('bash', ['-s'], { input: script, encoding: 'utf8', env: { PATH: `${home}:/usr/bin:/bin` } });
    assert.equal(run().trim(), 'files 0\nlog 0');
    writeFileSync(join(supervisor, 'agent-launches', 's1', 'leak'), `x ${value} y`);
    assert.equal(run().trim(), 'files 1\nlog 0');
    assert.ok(!run().includes(value));
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test('the live secret step reads the box file\'s mode, folder mode and value hash each on its own, and says "no file" when there is none', async () => {
  const { execFileSync } = await import('node:child_process');
  const { createHash } = await import('node:crypto');
  const { mkdtempSync, rmSync, writeFileSync, chmodSync, readFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join, resolve } = await import('node:path');
  const { secretsFileScript, secretsFileState, LIVE_SECRET_NAME } = await import('./live-run.ts');
  const { secretNameRefusal } = await import('../core/secret-names.ts');
  assert.equal(secretNameRefusal(LIVE_SECRET_NAME), undefined, 'the throwaway name is one a supervisor takes');
  assert.match(readFileSync(resolve(import.meta.dirname, '../../scripts/box-live.mjs'), 'utf8'), /LIVE_SECRET_NAME/);
  const folder = mkdtempSync(join(tmpdir(), 'act-live-secrets-'));
  try {
    chmodSync(folder, 0o700);
    const read = () => secretsFileState(execFileSync('bash', ['-s'], { input: secretsFileScript(folder, process.execPath), encoding: 'utf8' }));
    assert.deepEqual(read(), { file: 'no file', folder: '700', sha256: undefined });
    writeFileSync(join(folder, 'secrets.json'), JSON.stringify({ s1: { [LIVE_SECRET_NAME]: 'throwaway' } }), { mode: 0o600 });
    assert.deepEqual(read(), { file: '600', folder: '700', sha256: createHash('sha256').update('throwaway').digest('hex') });
    writeFileSync(join(folder, 'secrets.json'), JSON.stringify({ s1: { OTHER: 'x' } }), { mode: 0o600 });
    assert.deepEqual(read(), { file: '600', folder: '700', sha256: undefined });
  } finally { rmSync(folder, { recursive: true, force: true }); }
});

test('connect --tools checks on the box that the forwarded tools socket answers, and says which sub-step failed', async () => {
  const { execFileSync } = await import('node:child_process');
  const { mkdtempSync, rmSync, readFileSync } = await import('node:fs');
  const { createServer } = await import('node:net');
  const { tmpdir } = await import('node:os');
  const { join, resolve } = await import('node:path');
  const { toolsReachScript, toolsReach } = await import('./live-run.ts');
  const folder = mkdtempSync(join(tmpdir(), 'act-live-tools-'));
  try {
    const socket = join(folder, 'app.sock'), run = () => toolsReach(execFileSync('bash', ['-s'], { input: toolsReachScript(socket, process.execPath), encoding: 'utf8' }));
    assert.deepEqual(run(), { socket: 'missing', reached: false });
    const server = createServer(connection => connection.end());
    await new Promise<void>(done => server.listen(socket, done));
    try { assert.deepEqual(run(), { socket: 'present', reached: true }); } finally { server.close(); }
  } finally { rmSync(folder, { recursive: true, force: true }); }
  const script = readFileSync(resolve(import.meta.dirname, '../../scripts/box-live.mjs'), 'utf8');
  assert.match(script, /tools: \{ type: 'boolean' \}/); assert.match(script, /connect \[--tools\]/); assert.match(script, /new BoxMcpEndpoints/);
});
