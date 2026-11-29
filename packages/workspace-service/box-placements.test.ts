import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteStore } from './sqlite-store.ts';
import { WorkspaceControl } from '../core/control.ts';
import { BoxPlacements } from './box-placements.ts';

test('BOX-MCP-01: the box an agent may change is the one the person placed its item on, never one its data names alone', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'act-box-of-'));
  const store = new SqliteStore(join(directory, 'workspace.sqlite')), control = new WorkspaceControl(store), placements = new BoxPlacements(store.pluginStorage('host.box-placements'));
  t.after(async () => { store.close(); await rm(directory, { recursive: true, force: true }); });
  const box = '5d0c6f1e-8a2b-4c3d-9e4f-a1b2c3d4e5f6';
  const add = async (id: string, data: Record<string, unknown>) => control.apply({ type: 'item.add', id, resourceId: `${id}-resource`, pluginId: 'agent.session', title: id, position: { x: 400 * (await control.read()).nodes.length, y: 0 }, data: { provider: 'claude', sessionId: `session-${id}`, ...data } }, (await control.read()).revision);
  await add('agent', { runsOn: box }); await add('setup', { runsOn: box, boxSetupFor: 'agent' }); await add('stray', { runsOn: box }); await add('local', {});
  placements.place(await control.read(), 'agent', box); placements.place(await control.read(), 'setup', box, 'agent');
  const state = await control.read();
  assert.equal(placements.boxOf(state, 'agent'), box);
  assert.equal(placements.boxOf(state, 'setup'), box, 'the setup agent works on the box of the item it sets up');
  assert.equal(placements.boxOf(state, 'stray'), undefined, 'a runsOn the person did not place');
  assert.equal(placements.boxOf(state, 'local'), undefined);
  assert.equal(placements.boxOf(state, 'missing'), undefined);
});
