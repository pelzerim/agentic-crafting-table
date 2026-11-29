import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { SqliteStore } from '../../packages/workspace-service/sqlite-store.ts';
import { WorkspaceControl } from '../../packages/core/control.ts';

/** Main's own files that validate an agent item's data, taken from git as they are on main. */
const MAIN_FILES = ['src/resource-plugins/define.ts', 'src/graph/colors.ts', 'src/agents/display-names.ts', 'src/resource-plugins/items/agent-session/definition.ts'];

test('a workspace this branch wrote opens with main\'s code: main\'s agent item check takes the box fields, and the store keeps them', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'craft-downgrade-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  for (const file of MAIN_FILES) {
    mkdirSync(dirname(join(folder, 'main', file)), { recursive: true });
    writeFileSync(join(folder, 'main', file), execFileSync('git', ['show', `main:${file}`], { encoding: 'utf8' }));
  }
  // What this branch writes: an agent item on a box, its setup agent, and the records beside the items.
  let store = new SqliteStore(join(folder, 'workspace.sqlite'));
  const control = new WorkspaceControl(store), boxId = '5d0c6f1e-8a2b-4c3d-9e4f-a1b2c3d4e5f6';
  const onBox = { provider: 'claude', sessionId: 'session-1', nativeSessionId: '1b7c9a52-3c1e-4c38-9a68-0f1e2d3c4b5a', cwd: '/home/box/work/project', runsOn: boxId, awaitingBox: false, boxFork: true,
    goal: { id: 'goal-1', state: 'met', text: 'Done', check: ['true'], iterations: 1, limits: { iterations: 6, hours: 0.75, repeats: 3 } } };
  await control.dispatch({ commandId: 'write', expectedRevision: 0, actor: { kind: 'user', id: 'fixture' }, commands: [
    { type: 'item.add', id: 'agent', resourceId: 'agent-r', pluginId: 'agent.session', title: 'On a box', position: { x: 0, y: 0 }, data: onBox },
    { type: 'item.add', id: 'setup', resourceId: 'setup-r', pluginId: 'agent.session', title: 'Box setup', position: { x: 0, y: 200 }, data: { provider: 'claude', sessionId: 'session-2', runsOn: boxId, boxSetupFor: 'agent' } },
  ] });
  store.pluginStorage('host.box-placements').put('placements', 'agent', { boxId });
  store.pluginStorage('host.secrets').put('grants', 'agent', { names: ['GH_TOKEN'] });
  store.pluginStorage('host.session-supervisors').put('sessions', 'session-1', { supervisorId: boxId });
  store.pluginStorage('box').put('boxes', boxId, { id: boxId, state: 'stopped' });
  store.close();

  store = new SqliteStore(join(folder, 'workspace.sqlite'));
  t.after(() => store.close());
  const resources = (await new WorkspaceControl(store).read()).resources;
  const { agentSession } = await import(pathToFileURL(join(folder, 'main', 'src/resource-plugins/items/agent-session/definition.ts')).href);
  for (const resource of resources) assert.equal(agentSession.validateData(resource.data), true, `main takes ${resource.id}`);
  assert.deepEqual(resources.find(resource => resource.id === 'agent-r').data, { ...onBox }, 'every box field is kept as written');
  assert.equal(agentSession.schemaVersion, 1, 'the item\'s schema version is main\'s, so main runs no migration on it');
});
