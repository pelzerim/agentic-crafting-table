import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { ResourceCoordinator } from './resources.ts';
import { SqliteStore } from './sqlite-store.ts';
import { WorkspaceControl } from '../core/control.ts';
import { ResourcePluginHost } from '../../src/resource-plugins/host.ts';
import type { ResourceSnapshot } from '../../src/resource-plugins/types.ts';
import { linearProviders } from '../../tests/fixtures/linear.ts';

test('a snapshot’s card fill lands on its cards, changes with the next read and is cleared when the read names none', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'craft-card-fill-')), store = new SqliteStore(join(directory, 'workspace.sqlite')), control = new WorkspaceControl(store);
  let now = Date.now(), fill: ResourceSnapshot['cardFill'] = 'error';
  const host = new ResourcePluginHost(control.registry);
  host.register('linear.ticket', { pollIntervalMs: 60_000, async load() { return { title: 'Fixture', label: 'Open', activity: 'idle', attention: 'none', connection: 'connected', observedAt: new Date(now).toISOString(), ...(fill ? { cardFill: fill } : {}) }; } });
  const resources = new ResourceCoordinator(store, control, host, linearProviders().connections, async () => {}, () => now);
  const fillOf = async () => (await control.read()).nodes.find(node => node.id === 'ticket')?.cardFill;
  try {
    await control.dispatch({ commandId: randomUUID(), expectedRevision: 0, actor: { kind: 'user', id: 'fixture' }, commands: [{ type: 'item.add', id: 'ticket', resourceId: 'ticket-r', pluginId: 'linear.ticket', title: 'Fixture', data: { issueId: 'FIX-1' }, connectionId: 'linear-fixture', position: { x: 0, y: 0 } }] });
    await resources.read('ticket', true);
    assert.equal(await fillOf(), 'error');
    fill = 'info'; now += 61_000; await resources.read('ticket', true);
    assert.equal(await fillOf(), 'info');
    fill = undefined; now += 61_000; await resources.read('ticket', true);
    assert.equal(await fillOf(), undefined);
    const revision = (await control.read()).revision;
    await assert.rejects(control.dispatch({ commandId: randomUUID(), expectedRevision: revision, actor: { kind: 'user', id: 'fixture' }, commands: [{ type: 'node.update', id: 'ticket', cardFill: 'amber' as never }] }));
  } finally { await resources.close(); store.close(); rmSync(directory, { recursive: true, force: true }); }
});
