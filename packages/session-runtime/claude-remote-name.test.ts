import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { prepareClaude, remoteControlName, remoteSessionName, REMOTE_CONTROL_NAME_LENGTH, supportsClaudeRemoteControlName } from './claude.ts';
import { settingsSchema } from '../core/settings.ts';
import { WorkspaceControl, MemoryStore } from '../core/control.ts';
import type { ResourceCreate } from '../core/resource-creation.ts';

test('Claude capability reads whether Remote Control takes a session name from its help', () => {
  assert.equal(supportsClaudeRemoteControlName('  --remote-control [name]               Start an interactive session with Remote\n'), true);
  assert.equal(supportsClaudeRemoteControlName('  --remote-control                      Start an interactive session with Remote Control\n'), false);
  assert.equal(supportsClaudeRemoteControlName('  --remote-control-session-name-prefix <prefix>\n'), false);
});

test('a Remote Control session name is one plain line of at most REMOTE_CONTROL_NAME_LENGTH characters', () => {
  assert.equal(remoteControlName('  Validate ·\n\tShip   it \r\n'), 'Validate · Ship it');
  assert.equal(remoteControlName('Fix\u0000F1\u001b[31m‮evil​'), 'Fix F1 [31mevil');
  assert.equal(remoteControlName(' \n\u0007 '), '');
  assert.equal(remoteControlName(`${'a'.repeat(REMOTE_CONTROL_NAME_LENGTH - 1)} ${'b'.repeat(40)}`), 'a'.repeat(REMOTE_CONTROL_NAME_LENGTH - 1), 'cut to the cap, then trimmed');
  assert.equal([...remoteControlName('\u{1F600}'.repeat(REMOTE_CONTROL_NAME_LENGTH + 5))].length, REMOTE_CONTROL_NAME_LENGTH, 'the cap counts characters and never halves one');
});

test('a launch label wins over the item title, and a title that cleans to a creation default names nothing', () => {
  const defaults = ['Claude session'];
  assert.equal(remoteSessionName({ title: 'Validate ·\n Ship it', defaults }), 'Validate · Ship it');
  assert.equal(remoteSessionName({ title: 'Claude \t session ', defaults }), '');
  assert.equal(remoteSessionName({ title: 'Claude session', label: 'Running skill\nreview', defaults }), 'Running skill review');
  assert.equal(remoteSessionName({ title: 'Architecture · #42', label: ' \u0007', defaults }), '', 'an empty label is no name, never the title');
});

test('a Claude session with Remote Control is named after its item, bound to the flag so no argument or prompt is read as the name', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-claude-remote-name-'));
  try {
    const control = new WorkspaceControl(new MemoryStore());
    const runtime = { directory: join(directory, 'runtime'), executable: '/Example App/Electron', entrypoint: '/Example App/dist/session-supervisor.cjs', electronRuntime: true };
    const capability = { executable: '/Users/example/.local/bin/claude', version: '2.1.337 (test capability)', remoteControl: true, remoteControlName: true };
    const settings = settingsSchema.parse({ claude: { remoteControl: true } }).claude;
    const request = (title: string): ResourceCreate => ({ requestId: randomUUID(), nodeId: randomUUID(), resourceId: randomUUID(), pluginId: 'agent.session', title, position: { x: 0, y: 0 }, data: { provider: 'claude', cwd: directory, task: 'Do the work' } });
    const remote = (args: readonly string[]) => args.filter(arg => arg.startsWith('--remote-control'));
    const launch = async (title: string, extra: object = {}) => prepareClaude({ request: request(title), state: await control.read(), directory, runtime, capability, settings, ...extra }).launch.args;

    const named = await launch('Validate ·\nShip it');
    assert.deepEqual(remote(named), ['--remote-control=Validate · Ship it']);
    assert.ok(!named.includes('--name') && !named.includes('-n'), 'the CLI name stays with the prompt hook that keeps it equal to the item');
    assert.equal(named.at(-2), '--'); assert.match(named.at(-1)!, /Do the work/);

    const dashed = await launch('--print --dangerously-skip-permissions');
    assert.deepEqual(remote(dashed), ['--remote-control=--print --dangerously-skip-permissions'], 'a name starting with a dash is the value of the flag, never a flag');
    assert.ok(!dashed.includes('--print') && !dashed.includes('--dangerously-skip-permissions'));

    for (const title of ['Claude session', 'Claude  session', ' Claude\tsession\n', '  \n\u0007 ', ''])assert.deepEqual(remote(await launch(title)), ['--remote-control'], `${JSON.stringify(title)} names nothing`);
    const older = prepareClaude({ request: request('Validate · Ship it'), state: await control.read(), directory, runtime, capability: { ...capability, remoteControlName: undefined }, settings });
    assert.deepEqual(remote(older.launch.args), ['--remote-control'], 'an older Claude gets the bare flag');
    assert.deepEqual(remote(await launch('Validate · Ship it', { settings: { ...settings, remoteControl: false } })), [], 'Remote Control off passes no flag');
    assert.deepEqual(remote(await launch('Box setup', { hosted: { prompt: 'Set up the box.', data: {}, withoutPermissionPrompts: true } })), [], 'a launch without permission prompts has no Remote Control');

    const architecture = { prompt: 'Explain it.', data: {}, remoteControlName: 'Explaining architecture of example/app#42' };
    assert.deepEqual(remote(await launch('Architecture · #42', { hosted: architecture })), ['--remote-control=Explaining architecture of example/app#42'], 'a host launch may say what it does');
    assert.deepEqual(remote(await launch('review', { skill: { id: 'review', name: 'review', prompt: '/review' } })), ['--remote-control=Running skill review']);

    const first = prepareClaude({ request: request('Architecture · #42'), state: await control.read(), directory, runtime, capability, settings, hosted: architecture });
    await control.dispatch({ commandId: randomUUID(), expectedRevision: (await control.read()).revision, actor: { kind: 'system', id: 'test' }, commands: first.commands });
    await control.apply({ type: 'node.update', id: first.nodeId, title: 'Payments flow' }, (await control.read()).revision);
    const resumed = prepareClaude({ request: { ...request('ignored'), requestId: randomUUID(), data: {} }, state: await control.read(), directory, runtime, capability, settings, resumeNodeId: first.nodeId });
    assert.deepEqual(remote(resumed.launch.args), ['--remote-control=Payments flow'], 'a resume takes the item title as it is then');
    assert.deepEqual(remote(resumed.launch.continueArgs!), ['--remote-control=Payments flow']);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
