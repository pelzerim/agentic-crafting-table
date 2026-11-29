import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteStore } from './sqlite-store.ts';
import { WorkspaceControl } from '../core/control.ts';
import { SessionCoordinator } from './sessions.ts';
import { AgentSecrets, SECRETS_STORAGE, SecretStore } from './secrets.ts';
import type { SecretKeychain } from './secrets.ts';
import { prepareWorkspace } from './paths.ts';
import { serveLocal } from './local-rpc.ts';
import { SUPERVISOR_PROTOCOL } from '../session-runtime/protocol.ts';
import type { SessionRecord } from '../session-runtime/protocol.ts';
import { BoxPlacements } from './box-placements.ts';

/** A supervisor stand-in with one running agent session that was launched with secrets; it records every set it is given. */
async function fakeSupervisor(directory: string, launchedWithSecrets = true, refusesSecrets = false, nodeIds = ['agent']) {
  const paths = prepareWorkspace(directory), provided: { sessionId: string; environment: Record<string, string> }[] = [], calls: string[] = [];
  const session: SessionRecord = { id: 'session-agent', requestId: 'session-agent', nodeId: 'agent', workspaceId: 'w', cwd: directory, cols: 100, rows: 30, state: 'running', createdAt: '2026-11-25', updatedAt: '2026-11-25', ...(launchedWithSecrets ? { launchedWithSecrets } : {}) };
  const server = await serveLocal(paths.socket, paths.secret, async (method, input) => {
    calls.push(method);
    if (method === 'hello') return { protocol: SUPERVISOR_PROTOCOL, service: 'sessions' };
    if (method === 'sessions.list') return [...nodeIds.map(nodeId => ({ ...session, id: `session-${nodeId}`, nodeId })), { ...session, id: 'ended', state: 'exited' }];
    if (method === 'secrets.provide') { if (refusesSecrets) throw new Error('Unknown supervisor method'); provided.push(input as never); return {}; }
    if (method === 'sessions.launch') { const launch = input as { sessionId: string; requestId: string; nodeId: string }; return { session: { ...session, id: launch.sessionId, requestId: launch.requestId, nodeId: launch.nodeId }, chunks: [], firstSequence: 1, lastSequence: 0, truncated: false }; }
    if (method === 'sessions.read') return { session, chunks: [], firstSequence: 1, lastSequence: 0, truncated: false };
    return {};
  });
  return { provided, calls, address: { socket: paths.socket, token: paths.secret }, close: () => server.close() };
}

test('on every connect the workspace service gives each session that was launched with secrets the current set; a change replaces it and a withdrawn grant leaves it', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-secret-delivery-'));
  const store = new SqliteStore(join(directory, 'workspace.sqlite')), control = new WorkspaceControl(store);
  const local = await fakeSupervisor(join(directory, 'runtime'), false), box = await fakeSupervisor(join(directory, 'box'));
  const items = new Map<string, string>();
  const keychain: SecretKeychain = { read: async service => items.get(service), write: async (service, value) => { items.set(service, value); }, delete: async service => { items.delete(service); } };
  const sessions = new SessionCoordinator(store, control, { directory: join(directory, 'runtime'), executable: process.execPath, entrypoint: 'unused', electronRuntime: false }, async () => {});
  const secrets = new AgentSecrets(new SecretStore(store.pluginStorage(SECRETS_STORAGE), { keychain }), control, async () => {}, () => { void sessions.resendSecrets(); });
  sessions.secrets = { resolve: nodeId => secrets.resolve(nodeId), launched: (nodeId, sessionId, resolution) => secrets.launched(nodeId, sessionId, resolution) };
  const placements = new BoxPlacements(store.pluginStorage('host.box-placements')), boxId = '5d0c6f1e-8a2b-4c3d-9e4f-a1b2c3d4e5f6';
  sessions.boxSecrets = placements;
  t.after(async () => { await sessions.close(); await local.close(); await box.close(); store.close(); await rm(directory, { recursive: true, force: true }); });

  await control.apply({ type: 'item.add', id: 'agent', resourceId: 'agent-resource', pluginId: 'agent.session', title: 'Claude', position: { x: 0, y: 0 }, data: { provider: 'claude', sessionId: '00000000-0000-4000-8000-000000000003', nativeSessionId: '00000000-0000-4000-8000-000000000004', runsOn: boxId } }, 0);
  placements.place(await control.read(), 'agent', boxId);
  const added = await secrets.settings({ operation: 'add', name: 'DEPLOY_TOKEN', source: { kind: 'keychain', value: 'first' } }) as { added: { id: string } };
  await secrets.settings({ operation: 'grant', secretId: added.added.id, kind: 'agent', nodeId: 'agent' });
  sessions.addSupervisor(boxId, box.address);
  await sessions.runtime.call('sessions.list');
  await sessions.resendSecrets('not-connected');
  assert.ok(box.provided.length >= 1);
  for (const set of box.provided) assert.deepEqual(set, { sessionId: 'session-agent', environment: { DEPLOY_TOKEN: 'first' } }, 'the connect gave the running session its set; an ended session gets none');
  assert.deepEqual(local.provided, [], 'a session launched without secrets is given none');
  box.provided.length = 0;
  await secrets.settings({ operation: 'update', secretId: added.added.id, source: { kind: 'keychain', value: 'rotated' } });
  await sessions.resendSecrets();
  assert.deepEqual(box.provided.at(-1), { sessionId: 'session-agent', environment: { DEPLOY_TOKEN: 'rotated' } });
  await secrets.settings({ operation: 'withdraw', secretId: added.added.id, kind: 'agent', nodeId: 'agent' });
  await sessions.resendSecrets();
  assert.deepEqual(box.provided.at(-1), { sessionId: 'session-agent', environment: {} }, 'a withdrawn grant is taken out of the supervisor’s set');
});

test('a set the supervisor does not take is reported missing, not resolved', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-secret-refused-'));
  const store = new SqliteStore(join(directory, 'workspace.sqlite')), control = new WorkspaceControl(store);
  const local = await fakeSupervisor(join(directory, 'runtime'), false, true);
  const items = new Map<string, string>();
  const keychain: SecretKeychain = { read: async service => items.get(service), write: async (service, value) => { items.set(service, value); }, delete: async service => { items.delete(service); } };
  const sessions = new SessionCoordinator(store, control, { directory: join(directory, 'runtime'), executable: process.execPath, entrypoint: 'unused', electronRuntime: false }, async () => {});
  const secrets = new AgentSecrets(new SecretStore(store.pluginStorage(SECRETS_STORAGE), { keychain }), control, async () => {});
  sessions.secrets = { resolve: nodeId => secrets.resolve(nodeId), launched: (nodeId, sessionId, resolution) => secrets.launched(nodeId, sessionId, resolution) };
  t.after(async () => { await sessions.close(); await local.close(); store.close(); await rm(directory, { recursive: true, force: true }); });
  const added = await secrets.settings({ operation: 'add', name: 'DEPLOY_TOKEN', source: { kind: 'keychain', value: 'v' } }) as { added: { id: string } };
  await secrets.settings({ operation: 'grant', secretId: added.added.id, kind: 'agent', nodeId: 'agent' });
  await sessions.launchPrepared({ requestId: 'launch-1', nodeId: 'agent', action: 'agent.create',
    launch: { sessionId: 'launch-1', requestId: 'launch-1', nodeId: 'agent', workspaceId: 'w', executable: process.execPath, args: [], cwd: directory, cols: 100, rows: 30 },
    commands: [{ type: 'item.add', id: 'agent', resourceId: 'agent-resource', pluginId: 'agent.session', title: 'Claude', position: { x: 0, y: 0 }, data: { provider: 'claude', sessionId: 'launch-1', nativeSessionId: '00000000-0000-4000-8000-000000000002' } }] });
  assert.deepEqual(secrets.store.lastLaunch('agent')?.missing, [{ name: 'DEPLOY_TOKEN', reason: 'not delivered' }]);
  assert.equal((await control.read()).nodes.find(node => node.id === 'agent')?.attentionNotes?.secrets, 'Missing secret DEPLOY_TOKEN');
});

test('one session whose set cannot be resolved does not keep a withdrawal from the others', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-secret-partial-'));
  const store = new SqliteStore(join(directory, 'workspace.sqlite')), control = new WorkspaceControl(store);
  const box = await fakeSupervisor(join(directory, 'runtime'), true, false, ['broken', 'agent']);
  const items = new Map<string, string>();
  const keychain: SecretKeychain = { read: async service => items.get(service), write: async (service, value) => { items.set(service, value); }, delete: async service => { items.delete(service); } };
  const sessions = new SessionCoordinator(store, control, { directory: join(directory, 'runtime'), executable: process.execPath, entrypoint: 'unused', electronRuntime: false }, async () => {});
  const secrets = new AgentSecrets(new SecretStore(store.pluginStorage(SECRETS_STORAGE), { keychain }), control, async () => {});
  sessions.secrets = { resolve: async nodeId => { if (nodeId === 'broken') throw new Error('cannot resolve'); return secrets.resolve(nodeId); }, launched: async () => {} };
  t.after(async () => { await sessions.close(); await box.close(); store.close(); await rm(directory, { recursive: true, force: true }); });
  await sessions.resendSecrets();
  assert.deepEqual(box.provided, [{ sessionId: 'session-agent', environment: {} }], 'the session after the failing one still gets its (empty) set');
});

test('a change sends sets only to the sessions it affects', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-secret-affected-'));
  const store = new SqliteStore(join(directory, 'workspace.sqlite')), control = new WorkspaceControl(store);
  const local = await fakeSupervisor(join(directory, 'runtime'), true, false, ['agent', 'other']);
  const items = new Map<string, string>();
  const keychain: SecretKeychain = { read: async service => items.get(service), write: async (service, value) => { items.set(service, value); }, delete: async service => { items.delete(service); } };
  const sessions = new SessionCoordinator(store, control, { directory: join(directory, 'runtime'), executable: process.execPath, entrypoint: 'unused', electronRuntime: false }, async () => {});
  const secrets = new AgentSecrets(new SecretStore(store.pluginStorage(SECRETS_STORAGE), { keychain }), control, async () => {}, nodeIds => { void sessions.resendSecrets(undefined, nodeIds); });
  sessions.secrets = { resolve: nodeId => secrets.resolve(nodeId), launched: async () => {} };
  t.after(async () => { await sessions.close(); await local.close(); store.close(); await rm(directory, { recursive: true, force: true }); });
  for (const [index, id] of ['agent', 'other'].entries()) await control.apply({ type: 'item.add', id, resourceId: `${id}-resource`, pluginId: 'agent.session', title: id, position: { x: index * 600, y: 0 }, data: { provider: 'claude', sessionId: `00000000-0000-4000-8000-00000000001${index}`, nativeSessionId: `00000000-0000-4000-8000-00000000002${index}` } }, (await control.read()).revision);
  await sessions.runtime.call('sessions.list'); await sessions.resendSecrets('not-connected');
  secrets.observe(await control.read());
  const added = await secrets.settings({ operation: 'add', name: 'DEPLOY_TOKEN', source: { kind: 'keychain', value: 'v' } }) as { added: { id: string } };
  const sent = async (work: () => Promise<unknown>) => { local.provided.length = 0; await work(); await sessions.resendSecrets('not-connected'); return local.provided.map(set => set.sessionId).sort(); };
  assert.deepEqual(await sent(() => secrets.settings({ operation: 'grant', secretId: added.added.id, kind: 'agent', nodeId: 'agent' })), ['session-agent']);
  assert.deepEqual(await sent(() => secrets.settings({ operation: 'update', secretId: added.added.id, source: { kind: 'keychain', value: 'w' } })), ['session-agent']);
  assert.deepEqual(await sent(() => secrets.settings({ operation: 'withdraw', secretId: added.added.id, kind: 'agent', nodeId: 'agent' })), ['session-agent']);
  assert.deepEqual(await sent(() => secrets.settings({ operation: 'add', name: 'UNUSED_TOKEN', source: { kind: 'keychain', value: 'u' } })), [], 'a secret given to nobody sends nothing');
  assert.deepEqual(await sent(async () => { await control.apply({ type: 'node.archive', id: 'other' } as never, (await control.read()).revision); secrets.observe(await control.read()); }), ['session-other']);
});

test('SECRET-05: a box gets the grants of the item the person placed on it, with nothing accepted per box, and no other item\'s', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-secret-delivery-box-'));
  const store = new SqliteStore(join(directory, 'workspace.sqlite')), control = new WorkspaceControl(store);
  const local = await fakeSupervisor(join(directory, 'runtime'), false), box = await fakeSupervisor(join(directory, 'box'), true, false, ['agent', 'setup', 'stray']);
  const items = new Map<string, string>();
  const keychain: SecretKeychain = { read: async service => items.get(service), write: async (service, value) => { items.set(service, value); }, delete: async service => { items.delete(service); } };
  const sessions = new SessionCoordinator(store, control, { directory: join(directory, 'runtime'), executable: process.execPath, entrypoint: 'unused', electronRuntime: false }, async () => {});
  const secrets = new AgentSecrets(new SecretStore(store.pluginStorage(SECRETS_STORAGE), { keychain }), control, async () => {});
  sessions.secrets = { resolve: nodeId => secrets.resolve(nodeId), launched: (nodeId, sessionId, resolution) => secrets.launched(nodeId, sessionId, resolution) };
  const placements = new BoxPlacements(store.pluginStorage('host.box-placements')), boxId = '5d0c6f1e-8a2b-4c3d-9e4f-a1b2c3d4e5f6';
  sessions.boxSecrets = placements;
  t.after(async () => { await sessions.close(); await local.close(); await box.close(); store.close(); await rm(directory, { recursive: true, force: true }); });
  const add = async (id: string, data: Record<string, unknown>) => control.apply({ type: 'item.add', id, resourceId: `${id}-resource`, pluginId: 'agent.session', title: id, position: { x: 400 * (await control.read()).nodes.length, y: 0 }, data: { provider: 'claude', sessionId: `session-${id}`, ...data } }, (await control.read()).revision);
  await add('agent', { runsOn: boxId }); await add('setup', { runsOn: boxId, boxSetupFor: 'agent' }); await add('stray', { runsOn: boxId }); await add('elsewhere', {});
  placements.place(await control.read(), 'agent', boxId); placements.place(await control.read(), 'setup', boxId, 'agent');
  for (const [name, value, nodeId] of [['GH_TOKEN', 'gh-value', 'agent'], ['PROD_TOKEN', 'prod-value', 'agent'], ['OTHER_TOKEN', 'other-value', 'elsewhere'], ['STRAY_TOKEN', 'stray-value', 'stray']]) {
    const added = await secrets.settings({ operation: 'add', name, source: { kind: 'keychain', value } }) as { added: { id: string } };
    await secrets.settings({ operation: 'grant', secretId: added.added.id, kind: 'agent', nodeId });
  }
  sessions.addSupervisor(boxId, box.address);
  await sessions.runtime.call('sessions.list');
  const latest = () => Object.fromEntries(['agent', 'setup', 'stray'].map(id => [id, box.provided.filter(set => set.sessionId === `session-${id}`).at(-1)?.environment]));
  await sessions.resendSecrets(boxId);
  assert.deepEqual(latest(), { agent: { GH_TOKEN: 'gh-value', PROD_TOKEN: 'prod-value' }, setup: { GH_TOKEN: 'gh-value', PROD_TOKEN: 'prod-value' }, stray: {} },
    'the grant is the choice; the setup agent gets its item\'s grants; an item not placed there gets none');
  assert.ok(!JSON.stringify(box.provided).includes('other-value') && !JSON.stringify(box.provided).includes('stray-value'), 'no other item\'s value reaches the box');
});

test('through the app\'s own calls, the setup agent of a box and its placed agent each get the item\'s granted secrets', async t => {
  const { AgentCoordinator } = await import('./agents.ts');
  const directory = await mkdtemp(join(tmpdir(), 'craft-secret-setup-'));
  const store = new SqliteStore(join(directory, 'workspace.sqlite')), control = new WorkspaceControl(store);
  const local = await fakeSupervisor(join(directory, 'runtime'), false), box = await fakeSupervisor(join(directory, 'box'), true, false, []);
  const items = new Map<string, string>();
  const keychain: SecretKeychain = { read: async service => items.get(service), write: async (service, value) => { items.set(service, value); }, delete: async service => { items.delete(service); } };
  const runtimeOptions = { directory: join(directory, 'runtime'), executable: process.execPath, entrypoint: 'unused', electronRuntime: false };
  const sessions = new SessionCoordinator(store, control, runtimeOptions, async () => {});
  const secrets = new AgentSecrets(new SecretStore(store.pluginStorage(SECRETS_STORAGE), { keychain }), control, async () => {});
  sessions.secrets = { resolve: nodeId => secrets.resolve(nodeId), launched: (nodeId, sessionId, resolution) => secrets.launched(nodeId, sessionId, resolution) };
  const placements = new BoxPlacements(store.pluginStorage('host.box-placements')), boxId = '5d0c6f1e-8a2b-4c3d-9e4f-a1b2c3d4e5f6';
  sessions.boxSecrets = placements;
  const agents = new AgentCoordinator(directory, runtimeOptions, control, sessions, {} as never, async () => {}, store);
  agents.placements = placements;
  t.after(async () => { await sessions.close(); await local.close(); await box.close(); store.close(); await rm(directory, { recursive: true, force: true }); });
  sessions.addSupervisor(boxId, box.address);
  // The person places the agent on the new box; it shows at once.
  const agentRequest = { requestId: '00000000-0000-4000-8000-0000000000a1', nodeId: 'agent', resourceId: 'agent-resource', pluginId: 'agent.session', title: 'On the box', position: { x: 0, y: 0 }, data: { provider: 'claude', model: 'opus', task: '', runsOn: boxId } };
  placements.place(await control.read(), 'agent', boxId);
  await agents.place(agentRequest);
  for (const [name, value] of [['GH_TOKEN', 'gh-value'], ['CLAUDE_CODE_OAUTH_TOKEN', 'sign-in-value']]) {
    const added = await secrets.settings({ operation: 'add', name, source: { kind: 'keychain', value } }) as { added: { id: string } };
    await secrets.settings({ operation: 'grant', secretId: added.added.id, kind: 'agent', nodeId: 'agent' });
  }
  // The setup starts its agent as the box package does.
  placements.place(await control.read(), 'setup', boxId, 'agent');
  const setup = await agents.launchHosted({ requestId: '00000000-0000-4000-8000-0000000000b1', nodeId: 'setup', resourceId: 'setup-resource', pluginId: 'agent.session', title: 'Box setup', position: { x: 0, y: 160 }, placedBy: 'agent',
    data: { provider: 'claude', runsOn: boxId, cwd: '/home/ubuntu', boxSetupFor: 'agent' } }, { prompt: 'Set the box up', data: {} }) as { session: { id: string } };
  const given = (sessionId: string) => box.provided.filter(set => set.sessionId === sessionId).at(-1)?.environment;
  assert.deepEqual(given(setup.session.id), { CLAUDE_CODE_OAUTH_TOKEN: 'sign-in-value', GH_TOKEN: 'gh-value' }, 'the setup agent gets its item\'s granted secrets');
  assert.deepEqual(secrets.store.lastLaunch('setup')?.resolved.sort(), ['CLAUDE_CODE_OAUTH_TOKEN', 'GH_TOKEN']);
  const sequence = box.calls.filter(method => method === 'secrets.provide' || method === 'sessions.launch');
  assert.deepEqual(sequence.slice(0, 2), ['secrets.provide', 'sessions.launch'], 'the secrets reach the box supervisor before the launch');
  const launched = await agents.launchPlaced(agentRequest) as { session: { id: string } };
  assert.deepEqual(given(launched.session.id), { CLAUDE_CODE_OAUTH_TOKEN: 'sign-in-value', GH_TOKEN: 'gh-value' });
});

test('a box launch of an item that is not the person\'s placement there gets none of its grants and says so on the item', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-secret-none-'));
  const store = new SqliteStore(join(directory, 'workspace.sqlite')), control = new WorkspaceControl(store);
  const local = await fakeSupervisor(join(directory, 'runtime'), false), box = await fakeSupervisor(join(directory, 'box'), true, false, []);
  const keychain: SecretKeychain = { read: async () => undefined, write: async () => {}, delete: async () => {} };
  const sessions = new SessionCoordinator(store, control, { directory: join(directory, 'runtime'), executable: process.execPath, entrypoint: 'unused', electronRuntime: false }, async () => {});
  const secrets = new AgentSecrets(new SecretStore(store.pluginStorage(SECRETS_STORAGE), { keychain }), control, async () => {});
  sessions.secrets = { resolve: nodeId => secrets.resolve(nodeId), launched: (nodeId, sessionId, resolution) => secrets.launched(nodeId, sessionId, resolution) };
  const placements = new BoxPlacements(store.pluginStorage('host.box-placements')), boxId = '5d0c6f1e-8a2b-4c3d-9e4f-a1b2c3d4e5f6';
  sessions.boxSecrets = placements;
  t.after(async () => { await sessions.close(); await local.close(); await box.close(); store.close(); await rm(directory, { recursive: true, force: true }); });
  sessions.addSupervisor(boxId, box.address);
  sessions.secrets.granted = async () => [{ name: 'GH_TOKEN', source: 'keychain' }, { name: 'CLAUDE_CODE_OAUTH_TOKEN', source: 'keychain' }];
  // An item that names the box but is not the person's placement there gets nothing, and says so.
  await sessions.launchPrepared({ requestId: '00000000-0000-4000-8000-0000000000c1', nodeId: 'stray', action: 'agent.create', supervisorId: boxId, source: {},
    launch: { sessionId: '00000000-0000-4000-8000-0000000000c1', requestId: '00000000-0000-4000-8000-0000000000c1', nodeId: 'stray', workspaceId: 'w', executable: '/usr/local/bin/claude', args: [], cwd: '/home/ubuntu', cols: 80, rows: 24 },
    commands: [{ type: 'item.add', id: 'stray', resourceId: 'stray-resource', pluginId: 'agent.session', title: 'Stray', position: { x: 0, y: 0 }, data: { provider: 'claude', sessionId: '00000000-0000-4000-8000-0000000000c1', runsOn: boxId } }] } as never);
  const record = secrets.store.lastLaunch('stray');
  assert.deepEqual(record?.missing.map(entry => entry.name).sort(), ['CLAUDE_CODE_OAUTH_TOKEN', 'GH_TOKEN']);
  const node = (await control.read()).nodes.find(entry => entry.id === 'stray')!;
  assert.match(node.attentionNotes?.secrets ?? node.attentionNote ?? '', /Missing secrets/);
});
