import test from 'node:test';
import { SETUP_AGENT_VARIABLES } from '../../../../packages/remote-boxes/setup-agent-environment.ts';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, realpathSync, rmSync, statSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WorkspaceControl, MemoryStore } from '../../../../packages/core/control.ts';
import { boxSetupAgentService } from './setup-agent-service.ts';

test('BOX-SETUP-AGENT-02, -08: the service starts the box setup agent hidden, unprompted, never resumed at startup, with its variables and tools; its status file is private and goes with its item', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'act-setup-agent-service-'));
  try {
    const control = new WorkspaceControl(new MemoryStore()), launches: [Record<string, any>, Record<string, any>][] = [], calls: [string, unknown][] = [];
    const workspace = {
      control, broadcast: async () => {},
      agents: { ready: async () => {}, fallbackDirectory: () => '/fixture/default', launch: async (request: Record<string, any>, hosted: Record<string, any>) => { launches.push([request, hosted]); return { session: { id: 'session-1' } }; } },
      terminals: { runtime: { call: async (method: string, input: unknown) => { calls.push([method, input]); return {}; } } },
    };
    const service = boxSetupAgentService(workspace as never, directory);
    const started = await service.start({ requestId: 'r', nodeId: 'setup-node', resourceId: 'res', title: 'Box setup agent', placedBy: 'agent-1' }, { boxId: 'box-1', prompt: 'Fix it', environment: { [SETUP_AGENT_VARIABLES[0]]: 'person' }, tools: ['box_setup_status'] });
    assert.equal(started.sessionId, 'session-1');
    const [request, hosted] = launches[0];
    assert.deepEqual(request.hidden, { label: 'box setup agent', for: 'agent-1' }); assert.equal(request.pluginId, 'agent.session'); assert.equal(request.placedBy, 'agent-1');
    // It works in an empty folder of its own under the data folder, never in the person's project.
    // Where Claude may show it: as given, resolved (the temp folder is behind a link here), and from the home folder as ~.
    const [folder, ...others] = service.folders('box-1');
    assert.equal(folder, join(realpathSync(directory), 'boxes', 'setup-box-1'));
    assert.ok([folder, ...others].includes(join(directory, 'boxes', 'setup-box-1')), others.join());
    assert.deepEqual(request.data, { provider: 'claude', cwd: folder });
    assert.ok(statSync(folder).isDirectory()); assert.deepEqual(readdirSync(folder), []); assert.equal(statSync(folder).mode & 0o777, 0o700);
    await service.input('session-1', '\r');
    assert.deepEqual(calls.at(-1), ['sessions.input', { sessionId: 'session-1', data: '\r' }]);
    calls.length = 0;
    assert.deepEqual(hosted, { prompt: 'Fix it', data: { resumeAtStartup: false }, withoutPermissionPrompts: true, environment: { [SETUP_AGENT_VARIABLES[0]]: 'person' }, tools: ['box_setup_status'] });
    const file = service.writeStatus('box-1', 'box: creating\n');
    assert.equal(statSync(file).mode & 0o777, 0o600);
    await control.apply({ type: 'item.add', id: 'setup-node', resourceId: 'res', pluginId: 'agent.session', title: 'Box setup agent', position: { x: 0, y: 0 }, data: { provider: 'claude', sessionId: 'session-1' } }, 0);
    await service.remove('setup-node', 'session-1', 'box-1');
    assert.equal(existsSync(file), false);
    assert.equal(existsSync(folder), false, 'its folder goes with its item');
    assert.equal((await control.read()).nodes.some(node => node.id === 'setup-node'), false);
    assert.deepEqual(calls.at(0), ['sessions.stop', { sessionId: 'session-1' }]);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('BOX-SETUP-AGENT-08: the box setup agent joins the project of the agent it sets the box up for, linked to it', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'act-setup-agent-project-'));
  try {
    const control = new WorkspaceControl(new MemoryStore()), launches: Record<string, any>[] = [];
    await control.apply({ type: 'project.create', id: 'project', title: 'Billing', position: { x: 0, y: 0 } }, 0);
    await control.apply({ type: 'item.add', id: 'agent-1', resourceId: 'agent-resource', pluginId: 'agent.session', title: 'Waiting', position: { x: 0, y: 0 }, projectId: 'project', data: { provider: 'claude', sessionId: 'waiting' } }, (await control.read()).revision);
    const workspace = { control, broadcast: async () => {}, agents: { ready: async () => {}, fallbackDirectory: () => '/fixture/default', launch: async (request: Record<string, any>) => { launches.push(request); return { session: { id: 's' } }; } }, terminals: { runtime: { call: async () => ({}) } } };
    const link = { id: '00000000-0000-4000-8000-000000000001', otherId: 'agent-1', kind: 'context' as const, sourceIsNew: false as const, label: 'Box setup', reveal: 'hover' as const };
    await boxSetupAgentService(workspace as never, directory).start({ requestId: 'r', nodeId: 'n', resourceId: 'res', title: 'Box setup agent', placedBy: 'agent-1', connections: [link] }, { boxId: 'box-1', prompt: 'p', environment: {}, tools: [] });
    assert.equal(launches[0].projectId, 'project'); assert.deepEqual(launches[0].connections, [link]);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
