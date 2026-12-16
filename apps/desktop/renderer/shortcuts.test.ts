import { test } from 'node:test';
import { RAIL_SLOTS, railKey } from './rail-slots.ts';
import { STANDUP_ENABLED } from '../../../packages/core/standup.ts';
import assert from 'node:assert/strict';
import { matchWorkspaceShortcut, shortcutGroups, shortcutKey, WORKSPACE_SHORTCUTS } from './shortcuts.ts';
import { viewSchema } from '../../../packages/core/control.ts';

const key = { key: 't', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, repeat: false, isComposing: false, defaultPrevented: false };
test('workspace shortcut matching respects modifiers, consumed keys, repeats and composition', () => {
  assert.equal(matchWorkspaceShortcut(key), 'todos.toggle');
  assert.equal(matchWorkspaceShortcut({ ...key, key: 'T' }), 'todos.toggle');
  assert.equal(matchWorkspaceShortcut({ ...key, key: 'M' }), 'map.overview');
  assert.equal(matchWorkspaceShortcut({ ...key, key: 'x' }), undefined);
  for (const flag of ['ctrlKey', 'metaKey', 'altKey', 'shiftKey', 'repeat', 'isComposing', 'defaultPrevented']) assert.equal(matchWorkspaceShortcut({ ...key, [flag]: true }), undefined);
  const shown = WORKSPACE_SHORTCUTS.filter(binding => !('hidden' in binding));
  assert.equal(new Set(shown.map(binding => binding.id)).size, shown.length);
});

test('undo and redo take the platform key: ⌘ on macOS, Ctrl elsewhere, plus Ctrl+Y off macOS', () => {
  const press = (value: string, flags: Partial<typeof key>, mac: boolean) => matchWorkspaceShortcut({ ...key, key: value, ...flags }, mac);
  assert.equal(press('z', { metaKey: true }, true), 'map.undo'); assert.equal(press('Z', { metaKey: true, shiftKey: true }, true), 'map.redo');
  assert.equal(press('z', { ctrlKey: true }, true), undefined); assert.equal(press('y', { ctrlKey: true }, true), undefined);
  assert.equal(press('z', { ctrlKey: true }, false), 'map.undo'); assert.equal(press('Z', { ctrlKey: true, shiftKey: true }, false), 'map.redo');
  assert.equal(press('y', { ctrlKey: true }, false), 'map.redo'); assert.equal(press('z', { metaKey: true }, false), undefined);
  assert.equal(press('z', {}, true), undefined, 'plain Z stays free');
  assert.deepEqual([shortcutKey('map.undo', true), shortcutKey('map.redo', true), shortcutKey('map.redo', false)], ['⌘Z', '⌘⇧Z', 'Ctrl+Shift+Z']);
});

test('the keyboard layer covers hotbar slots, Needs me, Undermap, Settings, zoom and the controls card', () => {
  const press = (value: string, shiftKey = false) => matchWorkspaceShortcut({ ...key, key: value, shiftKey });
  assert.deepEqual(['1', '2', '3', '4', '5', '6', '7'].map(value => press(value)), ['rail.attention', 'rail.todos', 'rail.reminders', 'rail.inbox', 'rail.undermap', STANDUP_ENABLED ? 'rail.actions' : undefined, 'rail.settings'], 'the Actions key stays reserved while the standup report is disabled');
  assert.deepEqual(RAIL_SLOTS.map(slot => [press(railKey(slot)), shortcutKey(`rail.${slot}`)]), RAIL_SLOTS.map(slot => [`rail.${slot}`, railKey(slot)]), 'every rail slot takes the number of its position');
  assert.equal(press('8'), undefined, 'numbers past the rail do nothing');
  assert.equal(press('n'), 'attention.toggle'); assert.equal(press('u'), 'layer.toggle'); assert.equal(press('/'), 'undermap.search'); assert.equal(press(','), 'settings.open');
  assert.equal(press('+', true), 'map.zoomIn', 'layouts that need Shift for + still zoom');
  assert.equal(press('='), 'map.zoomIn'); assert.equal(press('-'), 'map.zoomOut'); assert.equal(press('0'), 'map.zoomReset');
  assert.equal(press('?', true), 'shortcuts.help');
  assert.equal(press('['), 'rollout.jobsRail'); assert.equal(shortcutKey('rollout.jobsRail'), '[');
  assert.equal(matchWorkspaceShortcut({ ...key, key: 'e', metaKey: true }), 'view.closeSeen'); assert.equal(press('e'), undefined, 'plain E is no one-press key'); assert.equal(shortcutKey('view.closeSeen'), '⌘E');
  assert.equal(press('Escape', true), 'view.close'); assert.equal(press('Escape'), 'sheet.close', 'plain Escape is not the close-view key'); assert.equal(shortcutKey('view.close'), '⇧esc');
  assert.equal(press('N', true), undefined, 'Shift still changes letters');
  assert.equal(matchWorkspaceShortcut({ ...key, key: ',', metaKey: true }), undefined, 'Cmd+, stays with the app menu');
  assert.equal(press('m'), 'map.overview'); assert.equal(press('M', true), 'project.mute', 'Shift+M is its own gesture, not the overview');
  assert.equal(shortcutKey('project.mute'), '⇧M');
  assert.equal(matchWorkspaceShortcut({ ...key, key: 'f', metaKey: true }), 'map.find', 'Cmd+F on the map finds an item; a focused terminal keeps its own find');
  assert.equal(matchWorkspaceShortcut({ ...key, key: 'f', ctrlKey: true }, false), 'map.find', 'Ctrl+F finds on the map or the Undermap off macOS');
  assert.equal(matchWorkspaceShortcut({ ...key, key: 'f', metaKey: true }, false), 'map.find', 'the Super key still finds off macOS');
  assert.equal(matchWorkspaceShortcut({ ...key, key: 'f', ctrlKey: true }, true), undefined, 'Ctrl+F on macOS stays free');
  assert.equal(shortcutKey('map.find', false), 'Ctrl+F'); assert.equal(shortcutKey('map.find', true), '⌘F');
  // Views keys work while a view has focus, so a view may reuse a map gesture.
  const keys = WORKSPACE_SHORTCUTS.flatMap(binding => [binding.key, ...('aliases' in binding ? binding.aliases : [])].map(value => `${binding.group === 'Views' ? 'view:' : ''}${'meta' in binding && binding.meta ? 'meta+' : ''}${'primary' in binding ? 'primary+' : ''}${'ctrl' in binding ? 'ctrl+' : ''}${'shift' in binding && binding.shift ? 'shift+' : ''}${value}`));
  assert.equal(new Set(keys).size, keys.length, 'one action per gesture');
});

test('key labels and the controls card come from the registry', () => {
  assert.equal(shortcutKey('todos.toggle'), 'T'); assert.equal(shortcutKey('rail.inbox'), '4'); assert.equal(shortcutKey('sheet.close'), 'esc');
  const groups = shortcutGroups();
  assert.deepEqual(groups.map(group => group.group), ['Hotbar', 'Map', 'Views', 'App', 'Sheets']);
  assert.equal(groups.flatMap(group => group.rows).length, WORKSPACE_SHORTCUTS.filter(binding => !('hidden' in binding)).length);
  assert.deepEqual(groups[0].rows.slice(0, RAIL_SLOTS.length).map(row => [row.label, row.key]), [['Needs me', '1'], ['To-dos', '2'], ['Reminders', '3'], ['GitHub inbox', '4'], ['Undermap', '5'], ...(STANDUP_ENABLED ? [['Actions', '6']] : []), ['Settings', '7']]);
});

test('auto-hide is additive to saved view preferences without rewriting older values', () => {
  const old = { x: 20, y: 100, draft: 'Keep my draft', scrollTop: 40 };
  assert.deepEqual(viewSchema.parse({ todoOverlay: old }).todoOverlay, old);
  assert.deepEqual(viewSchema.parse({ todoOverlay: { ...old, autoHide: false } }).todoOverlay, { ...old, autoHide: false });
  assert.throws(() => viewSchema.parse({ todoOverlay: { ...old, autoHide: 'no' } }));
  assert.deepEqual(viewSchema.parse({ remindersPanel: { width: 400, height: 300 } }).remindersPanel, { width: 400, height: 300 }, 'the reminders sheet remembers its size like the other sheets');
});

test('AGENT-COFFEE-01: the Controls list names the coffee gesture, which no key press ever matches', () => {
  const map = shortcutGroups().find(group => group.group === 'Map')!.rows;
  assert.deepEqual(map.find(row => row.id === 'map.coffee'), { id: 'map.coffee', label: 'Give a working agent a coffee', key: 'Ctrl+Alt+click' });
  for (const pressed of ['c', 'Control', 'Alt', 'click']) assert.equal(matchWorkspaceShortcut({ ...key, key: pressed, ctrlKey: true, altKey: true }, false), undefined, pressed);
  assert.equal(matchWorkspaceShortcut({ ...key, key: 'click', ctrlKey: true, altKey: true }, true), undefined);
});

test('W, A, S, D, Q and E are held map keys: one Map row lists the pan keys, one the zoom keys, and they never match as a press', () => {
  const held = WORKSPACE_SHORTCUTS.filter(binding => 'code' in binding);
  assert.deepEqual(held.map(binding => [binding.id, binding.code]), [['map.panUp', 'KeyW'], ['map.panLeft', 'KeyA'], ['map.panDown', 'KeyS'], ['map.panRight', 'KeyD'], ['map.zoomInHeld', 'KeyQ'], ['map.zoomOutHeld', 'KeyE']]);
  for (const letter of ['w', 'a', 's', 'd', 'q', 'e', 'W', 'A', 'S', 'D', 'Q', 'E']) assert.equal(matchWorkspaceShortcut({ ...key, key: letter, shiftKey: letter !== letter.toLowerCase() }), undefined, letter);
  const map = shortcutGroups().find(group => group.group === 'Map')!.rows.filter(row => row.id.startsWith('map.pan') || row.id.endsWith('Held'));
  assert.deepEqual(map.map(row => [row.label, row.key]), [['Move the map', 'W A S D'], ['Zoom the map', 'Q E']]);
});
