import test from 'node:test';
import assert from 'node:assert/strict';
import { bundledPackages } from '../../bundled/packages.generated.ts';
import { PluginPackageRegistry } from '../../packages.ts';
import { presentResource } from '../../views.ts';
import { withAdventPackage } from '../../../../packages/core/advent/built-in.ts';
import { settingsSchema } from '../../../../packages/core/settings.ts';

const withoutCalendar = () => { const packages = new PluginPackageRegistry(); for (const entry of withAdventPackage(bundledPackages, false)) packages.register(entry); return packages.types; };

test('without the calendar, an Advent item is an item whose type is not installed: kept with its data, shown by its title with the type id', () => {
  const tree = { id: 'tree-1', pluginId: 'advent.christmas-tree', schemaVersion: 1, title: 'Christmas tree', data: { decorations: [{ kind: 'bauble-red', x: 17, y: 44 }], christmasEve: true } };
  const registry = withoutCalendar();
  for (const pluginId of ['advent.christmas-tree', 'advent.sled', 'advent.snowman']) assert.equal(registry.get(pluginId), undefined, pluginId);
  const resolved = registry.resolve(tree);
  assert.equal(resolved.available, false);
  assert.equal(resolved.available ? '' : resolved.reason, 'Plugin is not installed');
  assert.deepEqual(resolved.resource.data, tree.data, 'its data is kept as it was');
  const shown = presentResource(registry, tree);
  assert.deepEqual([shown.title, shown.typeName, shown.icon, shown.available, shown.reason], ['Christmas tree', 'advent.christmas-tree', 'puzzle', false, 'Plugin is not installed']);
  assert.ok(registry.get('workspace.note'), 'the other bundled types are there');
});

test('without the calendar, saved Advent settings still read and are kept as they are', () => {
  const saved = { enabled: true, opened: { 2026: ['santa-hats'] }, switchedOff: [], giftOptions: { 'cocoa-break': { added: '2026' } } };
  assert.deepEqual(settingsSchema.parse({ advent: saved }).advent, saved);
});
