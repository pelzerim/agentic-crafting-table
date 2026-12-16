import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WorkspaceControl } from '../core/control.ts';
import type { WorkspaceCommand } from '../core/control.ts';
import { SqliteStore } from './sqlite-store.ts';
import { Plots } from './plots.ts';
import { agentRuntimeRefusal } from '../core/runtime.ts';
import { humanOnlyMessage } from '../../src/resource-plugins/host.ts';
import { PLOT_NAME_DEBOUNCE_MS, PLOT_NAME_INTERVAL_MS } from './plots.ts';
import type { ActivitySummaryClient } from '../../src/agents/activity-summary.ts';

type Fixture = { directory: string; store: SqliteStore; control: WorkspaceControl; apply(...commands: WorkspaceCommand[]): Promise<void> };
async function fixture(run: (value: Fixture) => Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), 'craft-plots-'));
  const store = new SqliteStore(join(directory, 'workspace.sqlite')), control = new WorkspaceControl(store);
  const apply = async (...commands: WorkspaceCommand[]) => { await control.dispatch({ commandId: crypto.randomUUID(), expectedRevision: (await control.read()).revision, actor: { kind: 'user', id: 'fixture' }, commands }); };
  try {
    await apply({ type: 'project.create', id: 'photos', title: 'Photos', summary: '', position: { x: 0, y: 0 } });
    const note = (id: string, title: string, x: number, y: number): WorkspaceCommand => ({ type: 'item.add', id, resourceId: `${id}-r`, pluginId: 'workspace.note', title, data: { text: title }, projectId: 'photos', position: { x, y } });
    await apply(note('a1', 'Billing proration', 0, 0), note('a2', 'Billing invoice tests', 0, 0), note('a3', 'Plan switcher', 0, 0));
    await apply(note('b1', 'Upload size check', 3000, 0), note('b2', 'Upload samples', 3000, 0), note('b3', 'Upload stalls', 3000, 0));
    await apply(note('loose', 'Ideas', 1500, 2000));
    await run({ directory, store, control, apply });
  } finally { for (const plots of running.splice(0)) await plots.close(); store.close(); await rm(directory, { recursive: true, force: true }); }
}
const running: Plots[] = [];
const groups = (plots: ReturnType<Plots['observe']>) => plots.list.map(plot => plot.memberIds.join(','));

test('plots come from committed layout with a local name, and keep their identity across a restart', () => fixture(async ({ store, control }) => {
  const plots = new Plots(store, control);
  const first = plots.observe(await control.read());
  assert.deepEqual(groups(first), ['a1,a2,a3', 'b1,b2,b3']);
  assert.deepEqual(first.list.map(plot => [plot.name, plot.source, plot.hidden]), [['Billing · 3 items', 'local', false], ['Upload · 3 items', 'local', false]]);
  assert.equal(plots.observe(await control.read()), first, 'an unchanged revision reuses the result');
  const again = new Plots(store, control).observe(await control.read());
  assert.deepEqual(again.list.map(plot => plot.id), first.list.map(plot => plot.id));
}));

test('a moved card leaves its plot only past the leave gap; archived and Undermap items never count', () => fixture(async ({ store, control, apply }) => {
  const plots = new Plots(store, control), first = plots.observe(await control.read());
  const b2 = (await control.read()).nodes.find(node => node.id === 'b2')!;
  await apply({ type: 'node.move', id: 'b2', position: { x: b2.position.x, y: b2.position.y + 80 } });
  const nudged = plots.observe(await control.read());
  assert.deepEqual(groups(nudged), groups(first)); assert.equal(nudged.list[1].id, first.list[1].id);
  await apply({ type: 'node.move', id: 'b2', position: { x: 6000, y: 4000 } });
  assert.deepEqual(groups(plots.observe(await control.read())), ['a1,a2,a3']);
  await apply({ type: 'node.archive', id: 'a3' });
  assert.deepEqual(groups(plots.observe(await control.read())), []);
  await apply({ type: 'node.restore', id: 'a3' });
  assert.deepEqual(plots.observe(await control.read()).list.map(plot => plot.id), [first.list[0].id], 'a re-formed plot reclaims its dormant identity');
}));

test('saving or removing a link recomputes plots, joining linked items however far apart', () => fixture(async ({ store, control, apply }) => {
  const plots = new Plots(store, control);
  const note = (id: string, x: number, y: number): WorkspaceCommand => ({ type: 'item.add', id, resourceId: `${id}-r`, pluginId: 'workspace.note', title: id, data: { text: id }, projectId: 'photos', position: { x, y } });
  await apply(note('f1', 1500, -2000), note('f2', -2000, 1500));
  assert.deepEqual(groups(plots.observe(await control.read())), ['a1,a2,a3', 'b1,b2,b3']);
  await apply({ type: 'link.save', link: { id: 'l1', sourceId: 'loose', targetId: 'f1', kind: 'reference', label: '' } }, { type: 'link.save', link: { id: 'l2', sourceId: 'f2', targetId: 'loose', kind: 'reference', label: '' } });
  assert.deepEqual(groups(plots.observe(await control.read())), ['a1,a2,a3', 'b1,b2,b3', 'f1,f2,loose']);
  const linked = plots.observe(await control.read()).list[2];
  await apply({ type: 'link.remove', id: 'l2' });
  const pair = plots.observe(await control.read());
  assert.deepEqual(groups(pair), ['a1,a2,a3', 'b1,b2,b3', 'f1,loose'], 'two linked items are still a plot');
  assert.equal(pair.list[2].id, linked.id);
  assert.equal(pair.list[2].name, '2 items');
  await apply({ type: 'link.remove', id: 'l1' });
  assert.deepEqual(groups(plots.observe(await control.read())), ['a1,a2,a3', 'b1,b2,b3']);
}));

test('a link saved between two plots keeps both, also after a restart; a link from a loose item joins one', () => fixture(async ({ store, control, apply }) => {
  const plots = new Plots(store, control);
  await apply({ type: 'link.save', link: { id: 'l1', sourceId: 'a3', targetId: 'loose', kind: 'reference', label: '' } });
  const first = plots.observe(await control.read());
  assert.deepEqual(groups(first), ['a1,a2,a3,loose', 'b1,b2,b3']);
  await apply({ type: 'link.save', link: { id: 'l2', sourceId: 'loose', targetId: 'b1', kind: 'reference', label: '' } }, { type: 'link.save', link: { id: 'l3', sourceId: 'b2', targetId: 'a1', kind: 'reference', label: '' } });
  const kept = plots.observe(await control.read());
  assert.deepEqual(kept.list.map(plot => [plot.id, plot.memberIds.join(',')]), first.list.map(plot => [plot.id, plot.memberIds.join(',')]));
  const restarted = new Plots(store, control).observe(await control.read());
  assert.deepEqual(restarted.list.map(plot => [plot.id, plot.memberIds.join(',')]), first.list.map(plot => [plot.id, plot.memberIds.join(',')]), 'the saved plots are the boundary');
}));

test('a person renames, hides and turns plots off per project; an empty name hands it back; agents cannot', () => fixture(async ({ store, control }) => {
  const plots = new Plots(store, control), first = plots.observe(await control.read()), billing = first.list[0];
  await plots.run('photos', { operation: 'rename', plotId: billing.id, name: '  Q4   pricing ' });
  let view = plots.observe(await control.read());
  assert.deepEqual([view.list[0].name, view.list[0].source], ['Q4 pricing', 'user']);
  await plots.run('photos', { operation: 'hide', plotId: billing.id, hidden: true });
  assert.equal(plots.observe(await control.read()).list[0].hidden, true);
  await plots.run('photos', { operation: 'project', shown: false });
  assert.deepEqual(plots.observe(await control.read()).hiddenProjects, ['photos']);
  await plots.run('photos', { operation: 'rename', plotId: billing.id, name: '' });
  view = plots.observe(await control.read());
  assert.deepEqual([view.list[0].name, view.list[0].source], ['Billing · 3 items', 'local']);
  await assert.rejects(plots.run('other', { operation: 'hide', plotId: billing.id, hidden: true }), /not in this project/);
  await assert.rejects(plots.run('photos', { operation: 'rename', plotId: billing.id, name: 'x'.repeat(49) }));
  assert.equal(agentRuntimeRefusal({ action: 'plot', arguments: { operation: 'rename' } }), humanOnlyMessage);
}));

const colors = (plots: ReturnType<Plots['observe']>) => plots.list.map(plot => [plot.memberIds[0], plot.color, plot.chosenColor]);
const note = (id: string, x: number, y: number): WorkspaceCommand => ({ type: 'item.add', id, resourceId: `${id}-r`, pluginId: 'workspace.note', title: id, data: { text: id }, projectId: 'photos', position: { x, y } });

test('plots in a project get distinct colors that stay through recomputes, other plots coming and going, and a restart', () => fixture(async ({ store, control, apply }) => {
  const plots = new Plots(store, control);
  assert.deepEqual(colors(plots.observe(await control.read())), [['a1', 'rose', undefined], ['b1', 'sky', undefined]]);
  await apply(note('c1', 0, 3000), note('c2', 0, 3000), note('c3', 0, 3000));
  assert.deepEqual(colors(plots.observe(await control.read())), [['a1', 'rose', undefined], ['b1', 'sky', undefined], ['c1', 'citron', undefined]]);
  await apply({ type: 'node.move', id: 'b2', position: { x: 6000, y: 4000 } });
  assert.deepEqual(colors(plots.observe(await control.read())), [['a1', 'rose', undefined], ['c1', 'citron', undefined]], 'a dissolving plot recolors nothing');
  assert.deepEqual(colors(new Plots(store, control).observe(await control.read())), [['a1', 'rose', undefined], ['c1', 'citron', undefined]]);
  await apply(note('d1', -3000, 0), note('d2', -3000, 0), note('d3', -3000, 0));
  const view = plots.observe(await control.read());
  assert.equal(view.list.find(plot => plot.memberIds[0] === 'd1')!.color, 'sky', 'a new plot takes the first free color');
  assert.deepEqual(colors(view).filter(([id]) => id !== 'd1'), [['a1', 'rose', undefined], ['c1', 'citron', undefined]]);
}));

test(`a person picks a plot color; it survives recomputes and a restart, may repeat another plot's, and Automatic clears it`, () => fixture(async ({ store, control, apply }) => {
  const plots = new Plots(store, control), [billing, uploads] = plots.observe(await control.read()).list;
  await plots.run('photos', { operation: 'color', plotId: uploads.id, color: 'rose' });
  assert.deepEqual(colors(plots.observe(await control.read())), [['a1', 'rose', undefined], ['b1', 'sky', 'rose']], 'both keep rose; nothing reshuffles');
  const b2 = (await control.read()).nodes.find(node => node.id === 'b2')!;
  await apply({ type: 'node.move', id: 'b2', position: { x: b2.position.x, y: b2.position.y + 80 } });
  assert.deepEqual(colors(plots.observe(await control.read())), [['a1', 'rose', undefined], ['b1', 'sky', 'rose']]);
  assert.deepEqual(colors(new Plots(store, control).observe(await control.read())), [['a1', 'rose', undefined], ['b1', 'sky', 'rose']]);
  await plots.run('photos', { operation: 'color', plotId: billing.id, color: 'orchid' });
  await plots.run('photos', { operation: 'color', plotId: uploads.id, color: null });
  assert.deepEqual(colors(plots.observe(await control.read())), [['a1', 'rose', 'orchid'], ['b1', 'sky', undefined]]);
  await assert.rejects(plots.run('other', { operation: 'color', plotId: billing.id, color: 'sky' }), /not in this project/);
  await assert.rejects(plots.run('photos', { operation: 'color', plotId: billing.id, color: 'teal' }));
  assert.equal(agentRuntimeRefusal({ action: 'plot', arguments: { operation: 'color' } }), humanOnlyMessage);
}));

test('a person may choose a custom #rrggbb plot color; it is stored in lower case, keeps its slot for others and is refused in any other form', () => fixture(async ({ store, control, apply }) => {
  const plots = new Plots(store, control), [billing, uploads] = plots.observe(await control.read()).list;
  await plots.run('photos', { operation: 'color', plotId: uploads.id, color: '#3366CC' });
  assert.deepEqual(colors(plots.observe(await control.read())), [['a1', 'rose', undefined], ['b1', 'sky', '#3366cc']]);
  assert.deepEqual(colors(new Plots(store, control).observe(await control.read())), [['a1', 'rose', undefined], ['b1', 'sky', '#3366cc']], 'across a restart');
  await apply(note('c1', 0, 3000), note('c2', 0, 3000), note('c3', 0, 3000));
  assert.equal(plots.observe(await control.read()).list.find(plot => plot.memberIds[0] === 'c1')!.color, 'citron', 'the custom plot still holds its slot');
  for (const color of ['#36c', '3366cc', 'blue', '#3366cg']) await assert.rejects(plots.run('photos', { operation: 'color', plotId: billing.id, color }), Error, color);
  await plots.run('photos', { operation: 'color', plotId: uploads.id, color: null });
  assert.equal(plots.observe(await control.read()).list.find(plot => plot.id === uploads.id)!.chosenColor, undefined);
}));

test('a plot moved to another project keeps its identity, name and chosen color there',() => fixture(async ({ store, control, apply }) => {
  const plots = new Plots(store, control), [billing] = plots.observe(await control.read()).list;
  await plots.run('photos', { operation: 'rename', plotId: billing.id, name: 'Pricing' });
  await plots.run('photos', { operation: 'color', plotId: billing.id, color: 'orchid' });
  const resident = (id: string, x: number): WorkspaceCommand => ({ ...note(id, x, 6000), projectId: 'video' } as WorkspaceCommand);
  await apply({ type: 'project.create', id: 'video', title: 'Video', summary: '', position: { x: 0, y: 6000 } }, resident('v1', 0), resident('v2', 1500), resident('v3', 3000), resident('v4', 4500), resident('v5', 6000));
  await apply({ type: 'nodes.send', ids: ['a1', 'a2', 'a3'], projectId: 'video' });
  const moved = plots.observe(await control.read()).list.find(plot => plot.projectId === 'video')!;
  assert.deepEqual([moved.id, moved.name, moved.source, moved.chosenColor], [billing.id, 'Pricing', 'user', 'orchid']);
  assert.ok(['a1', 'a2', 'a3'].every(id => moved.memberIds.includes(id)));
  assert.equal(plots.observe(await control.read()).list.filter(plot => plot.id === billing.id).length, 1);
  await plots.run('video', { operation: 'rename', plotId: billing.id, name: 'Pricing v2' });
}));

const pinnedOnly = (plots: ReturnType<Plots['observe']>) => plots.list.filter(plot => plot.pinnedMemberIds.length).map(plot => [plot.id, plot.pinnedMemberIds.join(',')]);
const pinnedGroups = (plots: ReturnType<Plots['observe']>) => plots.list.filter(plot => plot.pinnedMemberIds.length).map(plot => [plot.id, plot.memberIds.join(','), plot.pinnedMemberIds.join(',')]);

test('a person creates a pinned plot of far-apart items, pins more into it and unpins; pins hold through moves and a restart', () => fixture(async ({ store, control, apply }) => {
  const plots = new Plots(store, control);
  await apply(note('f1', -4000, 4000), note('f2', 6000, 5000));
  assert.deepEqual(plots.observe(await control.read()).list.map(plot => plot.pinnedMemberIds), [[], []]);
  const created = await plots.run('photos', { operation: 'create', memberIds: ['f1', 'f2'] }) as { ok: boolean; plotId: string };
  assert.equal(created.ok, true);
  let view = plots.observe(await control.read());
  assert.deepEqual(pinnedGroups(view), [[created.plotId, 'f1,f2', 'f1,f2']]);
  assert.deepEqual([view.list.find(plot => plot.id === created.plotId)!.name, view.list.find(plot => plot.id === created.plotId)!.source], ['2 items', 'local'], 'named like any other plot');
  await plots.run('photos', { operation: 'pin', plotId: created.plotId, memberIds: ['loose'] });
  await apply({ type: 'node.move', id: 'f2', position: { x: -9000, y: -9000 } });
  assert.deepEqual(pinnedGroups(plots.observe(await control.read())), [[created.plotId, 'f1,f2,loose', 'f1,f2,loose']]);
  assert.deepEqual(pinnedGroups(new Plots(store, control).observe(await control.read())), [[created.plotId, 'f1,f2,loose', 'f1,f2,loose']], 'after a restart');
  const billing = plots.observe(await control.read()).list.find(plot => plot.memberIds.includes('a1'))!;
  await plots.run('photos', { operation: 'pin', plotId: billing.id, memberIds: ['loose'] });
  view = plots.observe(await control.read());
  assert.deepEqual(pinnedGroups(view), [[billing.id, 'a1,a2,a3,loose', 'a1,a2,a3,loose'], [created.plotId, 'f1,f2', 'f1,f2']], 'a pin in a second plot replaces the first; a plot pinned into the first time keeps its members pinned');
  await plots.run('photos', { operation: 'unpin', memberIds: ['f1'] });
  assert.deepEqual(pinnedGroups(plots.observe(await control.read())), [[billing.id, 'a1,a2,a3,loose', 'a1,a2,a3,loose'], [created.plotId, 'f2', 'f2']], 'one pinned member keeps the plot');
  await plots.run('photos', { operation: 'unpin', memberIds: ['f2', 'loose', 'a1', 'a2', 'a3'] });
  view = plots.observe(await control.read());
  assert.deepEqual(pinnedGroups(view), []);
  assert.deepEqual(groups(view), ['a1,a2,a3', 'b1,b2,b3'], 'unpinned, the items follow detection again');
}));

test('a pin receipt covers every plot it changed, with stored pins: an emptied plot and an archived member', () => fixture(async ({ store, control, apply }) => {
  const plots = new Plots(store, control);
  await apply(note('f1', -4000, 4000), note('f2', 6000, 5000), note('f3', 6200, 5000));
  const lone = (await plots.run('photos', { operation: 'create', memberIds: ['f1'] }) as { plotId: string }).plotId;
  const pair = (await plots.run('photos', { operation: 'create', memberIds: ['f2', 'f3'] }) as { plotId: string }).plotId;
  await apply({ type: 'node.archive', id: 'f3' });
  type Pinned = { receipt?: { plots: { id: string; before: { pinnedMemberIds: string[] }; after: { pinnedMemberIds: string[] } }[] } };
  const pins = (result: Pinned) => Object.fromEntries(result.receipt!.plots.map(plot => [plot.id, [plot.before.pinnedMemberIds.join(','), plot.after.pinnedMemberIds.join(',')]]));
  assert.deepEqual(pins(await plots.run('photos', { operation: 'pin', plotId: pair, memberIds: ['f1'] }) as Pinned), { [lone]: ['f1', ''], [pair]: ['f2,f3', 'f1,f2,f3'] });
}));

test('moving an item to another plot or a new plot takes only that item; the plot it sat in stays', () => fixture(async ({ store, control, apply }) => {
  const plots = new Plots(store, control);
  await apply(note('b4', 3000, 0), note('b5', 3000, 0));
  const start = plots.observe(await control.read()), billing = start.list.find(plot => plot.memberIds.includes('a1'))!, upload = start.list.find(plot => plot.memberIds.includes('b1'))!;
  await plots.run('photos', { operation: 'pin', plotId: billing.id, memberIds: ['b1'] });
  let view = plots.observe(await control.read());
  assert.deepEqual(view.list.map(plot => [plot.id, plot.memberIds.join(',')]), [[billing.id, 'a1,a2,a3,b1'], [upload.id, 'b2,b3,b4,b5']]);
  const { plotId } = await plots.run('photos', { operation: 'create', memberIds: ['b2'] }) as { plotId: string };
  view = plots.observe(await control.read());
  assert.deepEqual(view.list.map(plot => [plot.id, plot.memberIds.join(',')]).sort(), [[billing.id, 'a1,a2,a3,b1'], [plotId, 'b2'], [upload.id, 'b3,b4,b5']].sort());
}));

test('moving a linked item to another plot or a new plot leaves the rest of its plot apart', () => fixture(async ({ store, control, apply }) => {
  const plots = new Plots(store, control), link = (id: string, sourceId: string, targetId: string): WorkspaceCommand => ({ type: 'link.save', link: { id, sourceId, targetId, kind: 'reference', label: '' } });
  await apply(note('b4', 3000, 0), note('b5', 3000, 0), link('l1', 'b1', 'b2'), link('l2', 'b3', 'b4'));
  const start = plots.observe(await control.read()), billing = start.list.find(plot => plot.memberIds.includes('a1'))!, upload = start.list.find(plot => plot.memberIds.includes('b1'))!;
  await plots.run('photos', { operation: 'pin', plotId: billing.id, memberIds: ['b1'] });
  let view = plots.observe(await control.read());
  assert.deepEqual(view.list.map(plot => [plot.id, plot.memberIds.join(',')]).sort(), [[billing.id, 'a1,a2,a3,b1'], [upload.id, 'b2,b3,b4,b5']].sort());
  const { plotId } = await plots.run('photos', { operation: 'create', memberIds: ['b3'] }) as { plotId: string };
  view = plots.observe(await control.read());
  assert.deepEqual(view.list.map(plot => [plot.id, plot.memberIds.join(',')]).sort(), [[billing.id, 'a1,a2,a3,b1'], [plotId, 'b3'], [upload.id, 'b2,b4,b5']].sort());
}));

test('unlocking keeps the pins set before locking, so it never merges with a plot 100 px away', () => fixture(async ({ store, control, apply }) => {
  // Notes are 160 wide: A and B sit 100 px apart, b1 (pinned in A by a person) sits 32 px from b2.
  const plots = new Plots(store, control);
  const at: [string, number, number][] = [['a1', 0, 0], ['a2', 192, 0], ['a3', 384, 0], ['b1', 644, 0], ['b2', 836, 0], ['b3', 1028, 0], ['b4', 836, 120], ...Array.from({ length: 8 }, (_, i) => [`z${i}`, i * 960, 2880 + i * 960] as [string, number, number])];
  await apply(...at.filter(([id]) => id === 'b4' || id.startsWith('z')).map(([id, x, y]) => note(id, x, y)));
  await apply({ type: 'nodes.move', positions: at.map(([id, x, y]) => ({ id, position: { x, y } })) });
  const billing = plots.observe(await control.read()).list.find(plot => plot.memberIds.includes('a1'))!;
  await plots.run('photos', { operation: 'pin', plotId: billing.id, memberIds: ['b1'] });
  assert.deepEqual(plots.observe(await control.read()).list.map(plot => plot.memberIds.join(',')).sort(), ['a1,a2,a3,b1', 'b2,b3,b4']);
  await plots.run('photos', { operation: 'lock', plotId: billing.id, locked: true });
  await plots.run('photos', { operation: 'lock', plotId: billing.id, locked: false });
  assert.deepEqual(plots.observe(await control.read()).list.map(plot => plot.memberIds.join(',')).sort(), ['a1,a2,a3,b1', 'b2,b3,b4']);
}));

test('a locked plot keeps its members through a restart and a project merge; merging a plot into another forgets it', () => fixture(async ({ store, control, apply }) => {
  const plots = new Plots(store, control), [billing, upload] = plots.observe(await control.read()).list;
  await plots.run('photos', { operation: 'lock', plotId: billing.id, locked: true });
  await plots.run('photos', { operation: 'rename', plotId: billing.id, name: 'Pricing' });
  const at = (await control.read()).nodes.find(node => node.id === 'a1')!.position;
  await apply({ ...note('near', at.x, at.y + 120) });
  let view = new Plots(store, control).observe(await control.read()), kept = view.list.find(plot => plot.id === billing.id)!;
  assert.deepEqual([kept.memberIds, kept.locked], [['a1', 'a2', 'a3'], true], 'a new neighbour stays out, also after a restart');
  await apply({ type: 'project.create', id: 'video', title: 'Video', summary: '', position: { x: 0, y: 6000 } }, { type: 'project.merge', id: 'photos', into: 'video' });
  kept = plots.observe(await control.read()).list.find(plot => plot.id === billing.id)!;
  assert.deepEqual([kept.projectId, kept.name, kept.memberIds, kept.locked], ['video', 'Pricing', ['a1', 'a2', 'a3'], true]);
  await plots.run('video', { operation: 'merge', plotId: upload.id, into: billing.id });
  view = plots.observe(await control.read()); kept = view.list.find(plot => plot.id === billing.id)!;
  assert.deepEqual([kept.memberIds, kept.locked, view.list.some(plot => plot.id === upload.id), store.plotRecords().some(record => record.id === upload.id)], [['a1', 'a2', 'a3', 'b1', 'b2', 'b3'], true, false, false]);
  await plots.run('video', { operation: 'lock', plotId: billing.id, locked: false });
  kept = plots.observe(await control.read()).list.find(plot => plot.id === billing.id) ?? plots.observe(await control.read()).list.find(plot => plot.memberIds.includes('a1'))!;
  assert.deepEqual([kept.locked, kept.pinnedMemberIds], [undefined, ['b1', 'b2', 'b3']], 'unlocked, the pins the merge set stay and the lock pins go');
}));

test('a project merge moves its plot records at once, so joining a resident plot never prunes a named one', () => fixture(async ({ store, control, apply }) => {
  const plots = new Plots(store, control), [billing] = plots.observe(await control.read()).list;
  await plots.run('photos', { operation: 'rename', plotId: billing.id, name: 'Pricing' });
  // Twenty newer dormant records in the source project would outrank the named one once it goes dormant there.
  const active = store.plotRecords().filter(record => record.active).map(record => ({ id: record.id, projectId: record.projectId, memberIds: record.memberIds }));
  store.savePlots([...active, ...Array.from({ length: 20 }, (_, i) => ({ id: `old-${i}`, projectId: 'photos', memberIds: [`gone-${i}`] }))], Date.now() + 60_000);
  store.savePlots(active, Date.now() + 60_000);
  await apply({ type: 'project.create', id: 'video', title: 'Video', summary: '', position: { x: 0, y: 6000 } },
    ...[note('v1', 0, 6000), note('v2', 0, 6000), note('v3', 0, 6000), note('w1', -6000, 6000), note('w2', -6000, 12000), note('w3', 0, 12000)].map(command => ({ ...command, projectId: 'video' }) as WorkspaceCommand));
  assert.ok(plots.observe(await control.read()).list.some(plot => plot.projectId === 'video' && plot.memberIds.includes('v1')), 'the target has a resident plot');
  await apply({ type: 'project.merge', id: 'photos', into: 'video' });
  const view = plots.observe(await control.read()), record = store.plotRecords().find(record => record.id === billing.id);
  assert.ok(view.list.some(plot => plot.memberIds.includes('a1') && plot.memberIds.includes('v1')), 'the merged plot joined the resident one');
  assert.deepEqual([record?.projectId, record?.name], ['video', 'Pricing'], 'the named record moved with its items and survived pruning');
}));

test('pinned members in another project or below are left out and come back; the pin stays', () => fixture(async ({ store, control, apply }) => {
  const plots = new Plots(store, control);
  await apply(note('f1', -4000, 4000), note('f2', 6000, 5000), note('f3', 6000, -5000), { type: 'project.create', id: 'video', title: 'Video', summary: '', position: { x: 0, y: 9000 } });
  const { plotId } = await plots.run('photos', { operation: 'create', memberIds: ['f1', 'f2', 'f3'] }) as { plotId: string };
  await apply({ type: 'nodes.send', ids: ['f2'], projectId: 'video' }, { type: 'node.below', id: 'f3' });
  assert.deepEqual(pinnedOnly(plots.observe(await control.read())), [[plotId, 'f1']]);
  await apply({ type: 'nodes.send', ids: ['f2'], projectId: 'photos' }, { type: 'node.surface', id: 'f3' });
  assert.deepEqual(pinnedOnly(plots.observe(await control.read())), [[plotId, 'f1,f2,f3']]);
  await apply({ type: 'node.below', id: 'f1' }, { type: 'node.below', id: 'f2' }, { type: 'node.below', id: 'f3' });
  assert.ok(!plots.observe(await control.read()).list.some(plot => plot.id === plotId), 'with none on the map there is no plot');
  await apply({ type: 'node.surface', id: 'f2' });
  assert.deepEqual(pinnedOnly(plots.observe(await control.read())), [[plotId, 'f2']], 'and it returns with its identity');
}));

test('pin and create are refused for items outside the project or a plot of another project; agents cannot pin', () => fixture(async ({ store, control, apply }) => {
  const plots = new Plots(store, control), [billing] = plots.observe(await control.read()).list;
  await apply({ type: 'project.create', id: 'video', title: 'Video', summary: '', position: { x: 0, y: 9000 } }, { ...note('v1', 0, 9000), projectId: 'video' } as WorkspaceCommand);
  await assert.rejects(plots.run('photos', { operation: 'pin', plotId: billing.id, memberIds: ['v1'] }), /not in this project/);
  await assert.rejects(plots.run('photos', { operation: 'pin', plotId: billing.id, memberIds: ['ghost'] }), /not in this project/);
  await assert.rejects(plots.run('video', { operation: 'pin', plotId: billing.id, memberIds: ['v1'] }), /not in this project/);
  await assert.rejects(plots.run('photos', { operation: 'create', memberIds: ['loose', 'v1'] }), /not in this project/);
  await assert.rejects(plots.run('photos', { operation: 'create', memberIds: [] }));
  assert.deepEqual(store.plotRecords().map(record => record.pinnedMemberIds), store.plotRecords().map(() => []), 'nothing was pinned');
  for (const operation of ['pin', 'create', 'unpin']) assert.equal(agentRuntimeRefusal({ action: 'plot', arguments: { operation } }), humanOnlyMessage);
}));

test('a short note shown as a badge on an item is no plot member', async () => fixture(async ({ store, control, apply }) => {
  const plots = new Plots(store, control);
  await apply({ type: 'item.add', id: 'pr', resourceId: 'pr-r', pluginId: 'github.pull-request', title: 'Proration', data: { owner: 'acme', repo: 'app', number: 7 }, projectId: 'photos', position: { x: 0, y: 0 } },
    note('s2', 50, 0), { type: 'item.update', id: 's2', data: { text: 'S2' } }, { type: 'link.save', link: { id: 's2-pr', sourceId: 's2', targetId: 'pr', kind: 'reference', label: '' } });
  assert.ok(plots.observe(await control.read()).list.every(plot => !plot.memberIds.includes('s2')));
  await apply({ type: 'item.update', id: 's2', data: { text: 'S2', display: 'note' } });
  assert.ok(plots.observe(await control.read()).list.some(plot => plot.memberIds.includes('s2')), 'kept as paper it joins its neighbours');
}));

function naming(store: SqliteStore, control: WorkspaceControl, answers: string[], now: { value: number }) {
  const requests: any[] = [];
  const client: ActivitySummaryClient = { async complete(request) { requests.push(request); return answers.shift() ?? 'KEEP'; } };
  const plots = new Plots(store, control, { clock: () => now.value, client, timeoutMs: 50 });
  plots.start(); running.push(plots);
  return { requests, plots };
}
function limit(store: SqliteStore, summaries: Record<string, unknown>) {
  const settings = store.readSettings(); store.writeSettings({ expectedRevision: settings.revision, value: { ...settings.value, summaries: { ...settings.value.summaries, ...summaries } } });
}

test('a seen plot is named 30 s after it forms from titles only, once per membership, at most every 10 min', () => fixture(async ({ store, control, apply }) => {
  await apply({ type: 'item.add', id: 'agent', resourceId: 'agent-r', pluginId: 'agent.session', title: 'Proration agent', data: { sessionId: 'static', provider: 'claude' }, projectId: 'photos', position: { x: 0, y: 0 } });
  await apply({ type: 'node.update', id: 'agent', summary: 'Writing invoice tests' });
  const now = { value: 1_000_000 }, { requests, plots } = naming(store, control, ['"Billing plan switch."', 'Billing and invoices'], now);
  let view = plots.observe(await control.read());
  const billing = view.list.find(plot => plot.memberIds.includes('agent'))!;
  await plots.tick(); assert.equal(requests.length, 0, 'not seen yet');
  await plots.run('photos', { operation: 'seen', plotIds: [billing.id] });
  await plots.tick(); assert.equal(requests.length, 0, 'membership settles for 30 s first');
  now.value += PLOT_NAME_DEBOUNCE_MS; await plots.tick();
  assert.equal(requests.length, 1);
  const input = JSON.parse(requests[0].messages[0].content);
  assert.equal(input.project, 'Photos'); assert.equal(input.currentName, null);
  assert.deepEqual(input.items.find((item: { title: string }) => item.title === 'Proration agent'), { type: 'Agent session', title: 'Proration agent', summary: 'Writing invoice tests' });
  assert.ok(input.items.every((item: { summary?: string }) => !item.summary || item.summary === 'Writing invoice tests'), 'notes send their title only');
  view = plots.observe(await control.read());
  assert.deepEqual([view.list.find(plot => plot.id === billing.id)!.name, view.list.find(plot => plot.id === billing.id)!.source], ['Billing plan switch', 'generated']);
  now.value += PLOT_NAME_INTERVAL_MS; await plots.tick(); assert.equal(requests.length, 1, 'unchanged membership is not named again');
  const a3 = (await control.read()).nodes.find(node => node.id === 'a3')!;
  await apply({ type: 'node.move', id: 'a3', position: { x: 9000, y: 9000 } });
  await apply({ type: 'item.add', id: 'a4', resourceId: 'a4-r', pluginId: 'workspace.note', title: 'Invoice rounding', data: { text: 'PRIVATE NOTE BODY' }, projectId: 'photos', position: a3.position });
  plots.observe(await control.read());
  now.value += PLOT_NAME_DEBOUNCE_MS; await plots.tick();
  assert.equal(requests.length, 2);
  const second = JSON.parse(requests[1].messages[0].content);
  assert.equal(second.currentName, 'Billing plan switch'); assert.doesNotMatch(requests[1].messages[0].content, /PRIVATE NOTE BODY/);
}));

test('a user name is never replaced; Name automatically hands it back at once; off or out of allowance keeps the local name', () => fixture(async ({ store, control }) => {
  const now = { value: 1_000_000 }, { requests, plots } = naming(store, control, ['Billing plan switch', 'Upload stall triage'], now);
  const [billing, uploads] = plots.observe(await control.read()).list;
  await plots.run('photos', { operation: 'seen', plotIds: [billing.id, uploads.id] });
  await plots.run('photos', { operation: 'rename', plotId: uploads.id, name: 'My upload work' });
  limit(store, { requestsPerHour: 1 });
  now.value += PLOT_NAME_DEBOUNCE_MS; await plots.tick(); await plots.tick();
  assert.equal(requests.length, 1, 'only the automation-owned plot is named');
  assert.equal(JSON.parse(requests[0].messages[0].content).items.length, 3);
  let view = plots.observe(await control.read());
  assert.equal(view.list.find(plot => plot.id === uploads.id)!.name, 'My upload work');
  await plots.run('photos', { operation: 'auto', plotId: uploads.id });
  view = plots.observe(await control.read());
  assert.deepEqual([view.list.find(plot => plot.id === uploads.id)!.name, view.list.find(plot => plot.id === uploads.id)!.source], ['Upload · 3 items', 'local']);
  await plots.tick(); assert.equal(requests.length, 1, 'the shared hourly allowance is used up; the local name stays');
  limit(store, { requestsPerHour: 12, plotNames: false });
  await plots.tick(); assert.equal(requests.length, 1, 'Name plots off');
  await assert.rejects(plots.run('photos', { operation: 'auto', plotId: uploads.id }), /Name plots/);
  limit(store, { plotNames: true });
  await plots.tick(); assert.equal(requests.length, 2, 'the requested plot skips the 30 s wait');
  assert.equal(plots.observe(await control.read()).list.find(plot => plot.id === uploads.id)!.name, 'Upload stall triage');
}));

test('turning Show plots off stops naming as well as drawing', () => fixture(async ({ store, control }) => {
  const now = { value: 1_000_000 }, { requests, plots } = naming(store, control, ['Billing plan switch'], now);
  const [billing] = plots.observe(await control.read()).list;
  await plots.run('photos', { operation: 'seen', plotIds: [billing.id] });
  const settings = store.readSettings(); store.writeSettings({ expectedRevision: settings.revision, value: { ...settings.value, mapPlots: false } });
  now.value += PLOT_NAME_DEBOUNCE_MS; await plots.tick();
  assert.equal(requests.length, 0);
}));

test('an item the host keeps hidden is no member of a plot and not counted in its name; shown, it joins', () => fixture(async ({ store, control, apply }) => {
  const plots = new Plots(store, control);
  await apply({ type: 'item.add', id: 'a4', resourceId: 'a4-r', pluginId: 'workspace.note', title: 'Billing helper', data: { text: 'Billing helper' }, projectId: 'photos', near: ['a1'], hidden: { label: 'helper' } } as WorkspaceCommand);
  const hidden = plots.observe(await control.read());
  assert.deepEqual(groups(hidden), ['a1,a2,a3', 'b1,b2,b3']);
  assert.equal(hidden.list[0].name, 'Billing · 3 items');
  const at = (await control.read()).nodes.find(node => node.id === 'a4')!.position;
  await apply({ type: 'node.show', id: 'a4' } as WorkspaceCommand, { type: 'node.move', id: 'a4', position: at });
  assert.equal(plots.observe(await control.read()).list.find(plot => plot.memberIds.includes('a1'))!.name, 'Billing · 4 items', 'shown where it was kept, it joins');
}));
