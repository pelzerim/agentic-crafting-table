import test from 'node:test';
import assert from 'node:assert/strict';
import { patchedData, ResourceViewRegistry, savedSnapshot } from './views.ts';
import { PluginPackageRegistry } from './packages.ts';
import { defineResourcePlugin } from './define.ts';
import type { MountedResourceView, ResourceViewServices } from './types.ts';

test('a mounted view is updated with its item\'s saved map state, without a provider title or content', () => {
  const cues = [{ id: 'rollout-state', label: 'Ongoing', icon: 'clock' as const, tone: 'blue' as const }];
  assert.deepEqual(savedSnapshot({ activity: 'working', attention: 'none', summary: 'Ongoing', indicators: cues }, '2026-10-07T10:00:00.000Z'),
    { activity: 'working', attention: 'none', connection: 'unknown', label: 'Ongoing', observedAt: '2026-10-07T10:00:00.000Z', indicators: cues });
  const paused = savedSnapshot({ activity: 'idle', attention: 'review', summary: '', indicators: [...cues, { id: 'connection', label: 'Updates paused', icon: 'clock' as const, tone: 'amber' as const }] }, '2026-10-07T10:00:00.000Z');
  assert.equal(paused.connection, 'disconnected');
  assert.deepEqual(Object.keys(savedSnapshot({ activity: 'unknown', attention: 'none', summary: '' }, '2026-10-07T10:00:00.000Z')), ['activity', 'attention', 'connection', 'label', 'observedAt']);
});

test('a view saves fields into its item\'s data: a value replaces, null removes, the rest stays', () => {
  const data = { owner: 'acme', repo: 'app', number: 42 };
  assert.deepEqual(patchedData(data, { autoValidate: false }), { owner: 'acme', repo: 'app', number: 42, autoValidate: false });
  assert.deepEqual(patchedData({ ...data, autoValidate: false }, { autoValidate: null }), data);
  assert.deepEqual(patchedData(data, { autoValidate: null }), data);
  assert.deepEqual(data, { owner: 'acme', repo: 'app', number: 42 });
});

test('a mounted view is asked before it closes; one with no say, one that fails and one that is gone agree', async () => {
  const widget = defineResourcePlugin({ id: 'acme.widget', apiVersion: 1, schemaVersion: 1, name: 'Widget', icon: 'box', preferredView: 'inspector', fields: { name: { label: 'Name', kind: 'text', required: true } } });
  const packages = new PluginPackageRegistry();
  packages.register({ manifest: { id: 'acme', name: 'Acme', version: '1.0.0', apiRange: '^1.0.0', entries: { definitions: 'plugin.ts', service: 'service.ts' }, contributes: { itemTypes: ['acme.widget'] } }, module: { definitions: [widget] } });
  const views = new ResourceViewRegistry(packages.types);
  let confirmClose: MountedResourceView['confirmClose'];
  views.register('acme.widget', { mountDetail: () => ({ update() {}, dispose() {}, ...(confirmClose ? { confirmClose } : {}) }) });
  const mount = () => views.mount('detail', {} as HTMLElement, { id: 'r', pluginId: 'acme.widget', schemaVersion: 1, title: 'Widget', data: { name: 'One' } },
    { runAction: async () => null, openResource() {}, attachTerminal: () => ({ dispose() {} }) } as ResourceViewServices, () => ({ update() {}, dispose() {} }));

  assert.equal(mount().confirmClose!(), true, 'a view with no say agrees');
  confirmClose = () => false;
  assert.equal(mount().confirmClose!(), false);
  confirmClose = async () => false;
  assert.equal(await mount().confirmClose!(), false);
  confirmClose = () => { throw new Error('broken'); };
  assert.equal(mount().confirmClose!(), true, 'a view that fails cannot hold its item open');
  confirmClose = async () => { throw new Error('broken'); };
  assert.equal(await mount().confirmClose!(), true);
  let asked = 0;
  confirmClose = () => { asked += 1; return false; };
  const gone = mount(); gone.dispose();
  assert.equal(gone.confirmClose!(), true); assert.equal(asked, 0, 'a disposed view is not asked');
});

test('a map face is drawn again when its item\'s data changes; a view that names its own identity adds the data to it, one that does not already has it', () => {
  const sprite = defineResourcePlugin({ id: 'acme.sprite', apiVersion: 1, schemaVersion: 1, name: 'Sprite', icon: 'box', preferredView: 'inspector', fields: {} });
  const card = defineResourcePlugin({ id: 'acme.card', apiVersion: 1, schemaVersion: 1, name: 'Card', icon: 'box', preferredView: 'inspector', fields: {} });
  const packages = new PluginPackageRegistry();
  packages.register({ manifest: { id: 'acme', name: 'Acme', version: '1.0.0', apiRange: '^1.0.0', entries: { definitions: 'plugin.ts', service: 'service.ts' }, contributes: { itemTypes: ['acme.sprite', 'acme.card'] } }, module: { definitions: [sprite, card] } });
  const views = new ResourceViewRegistry(packages.types), face = () => ({ update() {}, dispose() {} });
  views.register('acme.sprite', { identity: resource => resource.id, mountDetail: face, mountNode: face });
  views.register('acme.card', { mountDetail: face, mountNode: face });
  const item = (pluginId: string, data: Record<string, string>) => ({ id: 'r', pluginId, schemaVersion: 1, title: 'Item', data });
  assert.notEqual(views.faceIdentity(item('acme.sprite', { star: 'off' })), views.faceIdentity(item('acme.sprite', { star: 'on' })));
  assert.notEqual(views.faceIdentity(item('acme.card', { text: 'a' })), views.faceIdentity(item('acme.card', { text: 'b' })));
  assert.equal(views.faceIdentity(item('acme.card', { text: 'a' })), views.identity(item('acme.card', { text: 'a' })), 'the data is not written into it twice');
});
