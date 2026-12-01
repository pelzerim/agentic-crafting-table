import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { MemoryStore, WorkspaceControl } from './control.ts';

test('AGENT-HANDOFF-01: an agent’s update of an agent item never changes or drops what the service set on it (its hand-off origin, its type and the permission mode it started with)', async () => {
  const control = new WorkspaceControl(new MemoryStore()), id = randomUUID(), kept = { handoff: { fromNodeId: 'p', agentId: 'a1', byAgent: true }, agentType: 'Explore', startedPermissionMode: 'plan' };
  const apply = async (command: object, actor: object) => control.dispatch({ commandId: randomUUID(), expectedRevision: (await control.read()).revision, actor, commands: [command] } as never);
  await apply({ type: 'item.add', id, resourceId: randomUUID(), pluginId: 'agent.session', title: 'Moved', position: { x: 0, y: 0 }, data: { provider: 'claude', sessionId: 's', cwd: '/tmp', ...kept } }, { kind: 'system', id: 'subagent-handoff' });
  const data = async () => { const state = await control.read(); return state.resources.find(resource => resource.id === state.nodes.find(node => node.id === id)!.resourceId)!.data; };
  await apply({ type: 'item.update', id, data: { provider: 'claude', sessionId: 's', cwd: '/tmp' } }, { kind: 'agent', id });
  assert.deepEqual({ handoff: (await data()).handoff, agentType: (await data()).agentType, startedPermissionMode: (await data()).startedPermissionMode }, kept, 'dropped fields come back');
  await apply({ type: 'item.update', id, data: { provider: 'claude', sessionId: 's', cwd: '/tmp', handoff: { fromNodeId: 'p' }, startedPermissionMode: 'bypassPermissions' } }, { kind: 'agent', id });
  assert.deepEqual((await data()).handoff, kept.handoff); assert.equal((await data()).startedPermissionMode, 'plan');
  await apply({ type: 'item.update', id, data: { provider: 'claude', sessionId: 's', cwd: '/tmp' } }, { kind: 'system', id: 'subagent-handoff' });
  assert.equal((await data()).handoff, undefined, 'the service itself may change them');
});
