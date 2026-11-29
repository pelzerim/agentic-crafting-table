import test from 'node:test';
import assert from 'node:assert/strict';
import { agentSession, createResourcePluginRegistry } from '../../builtins.ts';
import { registryFromDescriptions } from '../../describe.client.ts';

test('a type an Advent gift brings names its gift, and the window learns it from the description', () => {
  const plugin = { ...agentSession, id: 'example.gift-item', advent: { gift: 'christmas-tree-item' } };
  const registry = createResourcePluginRegistry([plugin]);
  const described = registry.describe().find(entry => entry.id === plugin.id);
  assert.deepEqual(described?.advent, { gift: 'christmas-tree-item' });
  assert.deepEqual(registryFromDescriptions([described!]).get(plugin.id)?.advent, { gift: 'christmas-tree-item' });
  assert.throws(() => createResourcePluginRegistry([{ ...plugin, advent: { gift: '' } }]), /Advent gift/);
  assert.throws(() => createResourcePluginRegistry([{ ...plugin, advent: { gift: 3 } as never }]), /Advent gift/);
});
