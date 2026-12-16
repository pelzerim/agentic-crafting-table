import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { ResourceCoordinator } from '../../../../packages/workspace-service/resources.ts';
import { SqliteStore } from '../../../../packages/workspace-service/sqlite-store.ts';
import { WorkspaceControl } from '../../../../packages/core/control.ts';
import type { WorkspaceServices } from '../../../../packages/plugin-sdk/host.ts';
import type { WorkspaceCommand } from '../../../../packages/core/control.ts';
import { agentActionRefusal, humanOnlyMessage } from '../../host.ts';
import type { ResourceChoices, ResourceSnapshot } from '../../types.ts';
import { choiceInput } from '../../choices.ts';
import { itemFootprint } from '../../../graph/footprints.ts';
import { ITEM_GAP, layoutFootprints } from '../../../graph/movement.ts';
import { overlaps } from '../../../graph/spatial.ts';
import { resourceWebPage } from '../../web-page.ts';
import { ACTIONS, ALERT_TYPE, INCIDENT_TYPE, SHIFT_TYPE } from './definition.ts';
import { OncallCoordinator } from './coordinator.ts';
import { closeInvestigations, openInvestigations } from './investigation-store.ts';
import { ONCALL_SENTENCES } from '../../../../packages/provider-runtime/checkly-oncall.ts';
import { ACME, CHECKOUT, DISK, INCIDENT, ONCALL_CONNECTION, QUEUE, oncallProviders } from '../../../../tests/fixtures/checkly-oncall.ts';

async function setup(now?: () => number) {
  const directory = mkdtempSync(join(tmpdir(), 'craft-oncall-')), store = new SqliteStore(join(directory, 'workspace.sqlite')), control = new WorkspaceControl(store), providers = oncallProviders(Date.now(), now);
  const host = providers.host(control.registry), resources = new ResourceCoordinator(store, control, host, providers.connections, async () => {}, ...(now ? [now] : []) as []);
  const workspace = { control, resources, store, storage: store.pluginStorage('checkly-oncall'), broadcast: async () => {}, allowed: () => true } as unknown as WorkspaceServices;
  const coordinator = new OncallCoordinator(workspace, () => providers.settings, providers.overLimit, now);
  await resources.attach({ requestId: randomUUID(), nodeId: randomUUID(), resourceId: randomUUID(), pluginId: SHIFT_TYPE, title: 'On-call', data: { connection: ONCALL_CONNECTION }, position: { x: 0, y: 0 } });
  const shift = (await control.read()).nodes[0];
  const node = async (type: string, key: string, id: string) => { const state = await control.read(); return state.nodes.find(entry => state.resources.find(resource => resource.id === entry.resourceId && resource.pluginId === type && resource.data[key] === id)); };
  const close = async () => { await coordinator.close(); await resources.close(); store.close(); rmSync(directory, { recursive: true, force: true }); };
  return { store, control, providers, host, resources, coordinator, shift, node, close };
}
const reads = (calls: { path: string }[], path: string) => calls.filter(call => call.path.split('?')[0] === path).length;

test('the On-call item is added with its connection as its only field, once per connection, and reads its card from the shared lists', async () => {
  const run = await setup();
  try {
    const state = await run.control.read(), resource = state.resources[0];
    assert.equal(resource.connectionId, ONCALL_CONNECTION); assert.equal(resource.title, 'On-call · Acme');
    assert.deepEqual(await run.host.creationOptions(SHIFT_TYPE, 'connection', {}, AbortSignal.timeout(1000)), { options: [ONCALL_CONNECTION], default: ONCALL_CONNECTION, labels: { [ONCALL_CONNECTION]: 'Acme' } });
    const again = await run.resources.attach({ requestId: randomUUID(), nodeId: randomUUID(), resourceId: randomUUID(), pluginId: SHIFT_TYPE, title: 'On-call', data: { connection: ONCALL_CONNECTION }, position: { x: 600, y: 0 } }) as { nodeId: string };
    assert.equal(again.nodeId, run.shift.id, 'a second one for the same connection opens the existing one');
    assert.equal((await run.control.read()).nodes.length, 1);
    run.providers.accounts.push({ id: 'oncall-second', providerId: 'checkly-oncall', account: ACME, label: 'Acme staging', enabled: true, isDefault: false });
    assert.deepEqual(run.providers.connections.enabled('checkly-oncall').map(connection => connection.id), [ONCALL_CONNECTION, 'oncall-second'], 'the default first');
    await run.resources.attach({ requestId: randomUUID(), nodeId: randomUUID(), resourceId: randomUUID(), pluginId: SHIFT_TYPE, title: 'On-call', data: { connection: 'oncall-second' }, position: { x: 600, y: 0 } });
    assert.deepEqual((await run.control.read()).resources.map(entry => entry.connectionId), [ONCALL_CONNECTION, 'oncall-second'], 'the chosen connection, not the default');
    assert.match(run.shift.summary ?? '', /^On call until .* · Platform primary$/);
    assert.equal(run.shift.cardFill, 'info');
    assert.deepEqual(run.shift.indicators?.map(cue => cue.label), ['1 firing', '1 acknowledged', '1 incident', 'Database: nobody on call']);
    assert.equal(reads(run.providers.calls, '/v1/on-call/me'), 2, 'one read per connection');
  } finally { await run.close(); }
});

test('cards appear beside the On-call item by the settings, linked to it, never twice and never back', async () => {
  const run = await setup();
  try {
    await run.coordinator.run();
    let state = await run.control.read();
    const alerts = state.nodes.filter(node => state.resources.find(resource => resource.id === node.resourceId)?.pluginId === ALERT_TYPE);
    const incidents = state.nodes.filter(node => state.resources.find(resource => resource.id === node.resourceId)?.pluginId === INCIDENT_TYPE);
    assert.equal(alerts.length, 3); assert.equal(incidents.length, 1);
    for (const card of [...alerts, ...incidents]) {
      assert.ok(state.links.some(link => link.sourceId === run.shift.id && link.targetId === card.id), 'linked from the On-call item');
      assert.ok(card.position.x > run.shift.position.x, 'in a column to its right');
    }
    assert.ok(incidents[0].position.x > alerts[0].position.x, 'incidents one column further');
    const checkout = (await run.node(ALERT_TYPE, 'groupId', CHECKOUT))!, incident = (await run.node(INCIDENT_TYPE, 'incidentId', INCIDENT))!;
    assert.ok(state.links.some(link => [link.sourceId, link.targetId].includes(checkout.id) && [link.sourceId, link.targetId].includes(incident.id)), 'the alert is linked to its incident');
    await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(reads(run.providers.calls, '/v1/alert-groups'), 1, 'each card read from the one shared list read');
    await run.control.dispatch({ commandId: randomUUID(), expectedRevision: (await run.control.read()).revision, actor: { kind: 'user', id: 'fixture' }, commands: [{ type: 'node.archive', id: checkout.id }] as never });
    await run.coordinator.run();
    state = await run.control.read();
    assert.equal(state.nodes.filter(node => state.resources.find(resource => resource.id === node.resourceId)?.data.groupId === CHECKOUT).length, 1, 'an archived card is not placed again');
    run.providers.settings.alertsOnMap = 'none';
    await run.coordinator.run();
    state = await run.control.read();
    assert.ok(await run.node(ALERT_TYPE, 'groupId', DISK), 'a changed setting removes nothing already on the map');
  } finally { await run.close(); }
});

test('the alert card tells its state, asks me while firing, and its view reads detail on demand', async () => {
  const run = await setup();
  try {
    await run.coordinator.run();
    const checkout = (await run.node(ALERT_TYPE, 'groupId', CHECKOUT))!;
    const snapshot = await run.resources.read(checkout.id, true) as ResourceSnapshot;
    assert.equal(snapshot.cardFill, 'error'); assert.equal(snapshot.attentionReason, 'input'); assert.equal(snapshot.attentionNote, 'P1 alert firing');
    assert.deepEqual(snapshot.indicators?.map(cue => cue.label), ['P1', 'INC-12', '2 alerts']);
    const state = await run.control.read();
    assert.equal(state.nodes.find(node => node.id === checkout.id)?.attentionSources?.['provider:checkly-oncall.alert'], 'input');
    assert.equal(reads(run.providers.calls, `/v1/alert-groups/${CHECKOUT}/timeline`), 0, 'no detail in the background');
    const detail = await run.resources.execute(checkout.id, ACTIONS.alertDetail, {}, AbortSignal.timeout(2000)) as { timeline: unknown[]; members: Record<string, string> };
    assert.equal(detail.timeline.length, 3); assert.equal(Object.values(detail.members).length, 2);
    const queue = (await run.node(ALERT_TYPE, 'groupId', QUEUE))!, snoozed = await run.resources.read(queue.id, true) as ResourceSnapshot;
    assert.equal(snoozed.cardFill, 'info'); assert.equal(snoozed.attentionReason, null); assert.match(snoozed.label, /^Snoozed until /);
  } finally { await run.close(); }
});

test('an alert that left the open list is read once by id and becomes done', async () => {
  const run = await setup();
  try {
    await run.coordinator.run();
    const disk = (await run.node(ALERT_TYPE, 'groupId', DISK))!;
    const group = run.providers.data.groups.find(entry => entry.id === DISK)!;
    Object.assign(group, { state: 'RESOLVED', resolvedAt: new Date().toISOString() });
    await new Promise(resolve => setTimeout(resolve, 50));
    run.providers.reads?.forget(ONCALL_CONNECTION);
    const snapshot = await run.resources.read(disk.id, true) as ResourceSnapshot;
    assert.equal(snapshot.done, true); assert.match(snapshot.label, /^Resolved /);
    assert.equal(reads(run.providers.calls, `/v1/alert-groups/${DISK}`), 1);
  } finally { await run.close(); }
});

test('every alert write is refused to agents; the person’s acknowledge shows at once and lands, resolve and escalate confirm', async () => {
  const run = await setup();
  try {
    await run.coordinator.run();
    const checkout = (await run.node(ALERT_TYPE, 'groupId', CHECKOUT))!, resource = (await run.control.read()).resources.find(entry => entry.id === checkout.resourceId)!;
    const actions = run.host.actions(resource, AbortSignal.timeout(1000));
    for (const [actionId, values] of [[ACTIONS.respond, ['acknowledge', 'snooze', 'end-snooze']], [ACTIONS.close, ['escalate', 'resolve']]] as const)
      for (const value of values) assert.equal(agentActionRefusal(actions.find(action => action.id === actionId), true, { value }), humanOnlyMessage, value);
    const read = await run.host.getContext(resource, AbortSignal.timeout(2000));
    assert.match(read.content, /^Checkly On-call alert group · Firing since /); assert.match(read.content, /Alert \(Firing\): /);
    const state = await run.control.read();
    for (const other of state.resources.filter(entry => entry.pluginId !== ALERT_TYPE)) assert.ok((await run.host.getContext(other, AbortSignal.timeout(2000))).content.startsWith('Checkly On-call '), other.pluginId);
    const options = await run.resources.execute(checkout.id, ACTIONS.respondOptions, {}, AbortSignal.timeout(2000)) as { options: { id: string; confirm?: { pick?: { options: { label: string }[] } } }[] };
    assert.deepEqual(options.options.map(option => option.id), ['acknowledge', 'snooze']);
    assert.deepEqual(options.options[1].confirm?.pick?.options.map(option => option.label), ['30 minutes', '1 hour', '4 hours', 'Tomorrow 09:00']);
    assert.equal((options.options[1].confirm as { back?: string } | undefined)?.back, 'Don’t snooze');
    const close = await run.resources.execute(checkout.id, ACTIONS.closeOptions, {}, AbortSignal.timeout(2000)) as unknown as ResourceChoices;
    assert.deepEqual(close.options.map(option => [option.id, option.confirm?.prompt]), [['escalate', 'Page the next step now?'], ['resolve', 'Resolve this alert group? It closes every alert still firing in it.']]);
    await run.resources.read(checkout.id, true);
    const posts = () => run.providers.calls.filter(call => call.method === 'POST');
    const escalated = await run.resources.execute(checkout.id, ACTIONS.close, { ...choiceInput(close, 'escalate'), answerAtOnce: true }, AbortSignal.timeout(2000)) as { snapshot: ResourceSnapshot; pending?: string };
    assert.equal(escalated.pending, undefined, 'escalate shows nothing until the answer');
    assert.deepEqual(posts().map(call => [call.path, call.body]), [[`/v1/alert-groups/${CHECKOUT}/escalate`, { stepRunCount: 1, escalationVersion: 'v1-fixture' }]]);
    const shown = await run.resources.execute(checkout.id, ACTIONS.respond, { value: 'acknowledge', sourceResourceId: resource.id, requestId: randomUUID(), answerAtOnce: true }, AbortSignal.timeout(2000)) as { pending?: string; snapshot: ResourceSnapshot };
    assert.equal(shown.pending, 'Acknowledged'); assert.equal(shown.snapshot.cardFill, 'info');
    await run.resources.writing();
    assert.deepEqual(posts().at(-1)!.path, `/v1/alert-groups/${CHECKOUT}/acknowledge`); assert.equal(posts().at(-1)!.body, undefined);
    await run.resources.execute(checkout.id, ACTIONS.close, { value: 'resolve', sourceResourceId: resource.id, requestId: randomUUID(), answerAtOnce: true }, AbortSignal.timeout(2000));
    await run.resources.writing();
    const after = await run.resources.read(checkout.id, true) as ResourceSnapshot;
    assert.equal(after.done, true); assert.equal(after.attentionReason, null);
  } finally { await run.close(); }
});

test('a refused write is taken back with the sentence; a write without an answer is outcome unknown and never sent again', async () => {
  const run = await setup();
  try {
    await run.coordinator.run();
    const checkout = (await run.node(ALERT_TYPE, 'groupId', CHECKOUT))!, resourceId = checkout.resourceId!;
    await run.resources.read(checkout.id, true);
    run.providers.reply(`POST /v1/alert-groups/${CHECKOUT}/acknowledge`, run.providers.refusal(409, 'resolved'));
    await run.resources.execute(checkout.id, ACTIONS.respond, { value: 'acknowledge', sourceResourceId: resourceId, requestId: randomUUID(), answerAtOnce: true }, AbortSignal.timeout(2000));
    await run.resources.writing();
    const reverted = await run.resources.read(checkout.id) as ResourceSnapshot;
    assert.match(reverted.reverted?.message ?? '', new RegExp(`didn’t go through: ${ONCALL_SENTENCES.resolvedAlready}`));
    run.providers.reply(`POST /v1/alert-groups/${CHECKOUT}/escalate`, run.providers.refusal(409, 'stale'));
    await assert.rejects(run.resources.execute(checkout.id, ACTIONS.close, { value: 'escalate', sourceResourceId: resourceId, stepRunCount: 1, escalationVersion: 'v1-fixture', requestId: randomUUID(), answerAtOnce: true }, AbortSignal.timeout(2000)), new RegExp(ONCALL_SENTENCES.escalationMoved.replace('.', '\\.')));
    run.providers.reply(`POST /v1/alert-groups/${CHECKOUT}/acknowledge`, 'network');
    const requestId = randomUUID(), before = run.providers.calls.filter(call => call.method === 'POST').length;
    await run.resources.execute(checkout.id, ACTIONS.respond, { value: 'acknowledge', sourceResourceId: resourceId, requestId, answerAtOnce: true }, AbortSignal.timeout(2000));
    await run.resources.writing();
    await assert.rejects(run.resources.execute(checkout.id, ACTIONS.respond, { value: 'acknowledge', sourceResourceId: resourceId, requestId, answerAtOnce: true }, AbortSignal.timeout(2000)), /could not be confirmed/);
    assert.equal(run.providers.calls.filter(call => call.method === 'POST').length - before, 1, 'nothing resent');
    run.providers.reply(`GET *`, 'network');
    const unanswered = await run.resources.read(checkout.id, true) as ResourceSnapshot;
    assert.equal(unanswered.pending, 'Acknowledged');
    assert.equal(unanswered.unconfirmed, ONCALL_SENTENCES.outcomeUnknown, 'the view has the sentence to show while the change is unconfirmed');
  } finally { await run.close(); }
});

test('Show on map places a card beside the open view, or answers the one already there', async () => {
  const run = await setup();
  try {
    run.providers.settings.alertsOnMap = 'none'; run.providers.settings.incidentsOnMap = 'none';
    await run.coordinator.run();
    assert.equal((await run.control.read()).nodes.length, 1);
    const shown = await run.coordinator.show(run.shift.id, { kind: 'alert', id: DISK });
    assert.equal((await run.node(ALERT_TYPE, 'groupId', DISK))?.id, shown.nodeId);
    assert.deepEqual(await run.coordinator.show(run.shift.id, { kind: 'alert', id: DISK }), shown);
  } finally { await run.close(); }
});

test('an alert rings once per asking period: again after acknowledge and a new firing, after a snooze ends, and when I come on call; never again after a restart', async () => {
  const run = await setup();
  try {
    await run.coordinator.run();
    const card = (await run.node(ALERT_TYPE, 'groupId', CHECKOUT))!, group = run.providers.data.groups.find(entry => entry.id === CHECKOUT)!;
    const source = 'provider:checkly-oncall.alert';
    const read = async (resources = run.resources) => { run.providers.reads?.forget(ONCALL_CONNECTION); await resources.read(card.id, true); const node = (await run.control.read()).nodes.find(entry => entry.id === card.id)!; return { asking: node.attentionSources?.[source], rings: node.attentionVersion ?? 0 }; };
    const first = await read();
    assert.equal(first.asking, 'input');
    assert.deepEqual(await read(), first, 'the same period rings once');
    run.providers.fire(CHECKOUT);
    assert.deepEqual(await read(), first, 'a further firing inside the period rings nothing');

    Object.assign(group, { state: 'ACKNOWLEDGED', acknowledgedAt: new Date().toISOString() });
    assert.equal((await read()).asking, undefined, 'acknowledged: it stops asking');
    run.providers.fire(CHECKOUT);
    const again = await read();
    assert.equal(again.asking, 'input'); assert.equal(again.rings, first.rings + 1, 'firing again after the acknowledgement is a new period');

    group.snoozedUntil = new Date(Date.now() + 3_600_000).toISOString();
    assert.equal((await read()).asking, undefined, 'snoozed: it stops asking');
    group.snoozedUntil = new Date(Date.now() - 1000).toISOString();
    const woke = await read();
    assert.equal(woke.asking, 'input'); assert.equal(woke.rings, again.rings + 1, 'the snooze ended by itself: a new period');

    run.providers.data.me.onCall = false;
    assert.equal((await read()).asking, undefined, 'off call: it stops asking');
    run.providers.data.me.onCall = true;
    const back = await read();
    assert.equal(back.asking, 'input'); assert.equal(back.rings, woke.rings + 1, 'on call again while it fires: a new period');

    await run.resources.close();
    const restarted = new ResourceCoordinator(run.store, run.control, run.host, run.providers.connections, async () => {});
    try { assert.deepEqual(await read(restarted), back, 'a restart neither rings again nor loses the period'); } finally { await restarted.close(); }
  } finally { await run.close(); }
});

test('escalate sends the counters read when the confirm opened: a step that moved meanwhile, or a repeat after no answer, pages nobody', async () => {
  const run = await setup();
  try {
    await run.coordinator.run();
    const card = (await run.node(ALERT_TYPE, 'groupId', CHECKOUT))!, group = run.providers.data.groups.find(entry => entry.id === CHECKOUT)!;
    await run.resources.read(card.id, true);
    const paged = () => run.providers.calls.filter(call => call.method === 'POST' && call.path.endsWith('/escalate'));
    const options = await run.resources.execute(card.id, ACTIONS.closeOptions, {}, AbortSignal.timeout(2000)) as unknown as ResourceChoices;
    assert.deepEqual([options.context.stepRunCount, options.context.escalationVersion], [1, 'v1-fixture'], 'read when the confirm opens');
    group.escalationStepRunCount = 2;
    const stale = choiceInput(options, 'escalate');
    await assert.rejects(run.resources.execute(card.id, ACTIONS.close, stale, AbortSignal.timeout(2000)), new RegExp(ONCALL_SENTENCES.escalationMoved.replace(/\./g, '\\.')));
    assert.deepEqual(paged().map(call => call.body), [{ stepRunCount: 1, escalationVersion: 'v1-fixture' }], 'sent unchanged, never read again');
    assert.equal(group.escalationStepRunCount, 2, 'nobody else was paged');

    const fresh = await run.resources.execute(card.id, ACTIONS.closeOptions, {}, AbortSignal.timeout(2000)) as unknown as ResourceChoices;
    run.providers.reply(`POST /v1/alert-groups/${CHECKOUT}/escalate`, 'network');
    await assert.rejects(run.resources.execute(card.id, ACTIONS.close, { ...choiceInput(fresh, 'escalate'), answerAtOnce: true }, AbortSignal.timeout(2000)), /did not confirm/);
    group.escalationStepRunCount = 3;
    run.providers.reply(`POST /v1/alert-groups/${CHECKOUT}/escalate`, undefined);
    await assert.rejects(run.resources.execute(card.id, ACTIONS.close, { ...choiceInput(fresh, 'escalate'), answerAtOnce: true }, AbortSignal.timeout(2000)), new RegExp(ONCALL_SENTENCES.escalationMoved.replace(/\./g, '\\.')));
    assert.equal(group.escalationStepRunCount, 3, 'the repeat after no answer pages nobody');

    const missing = { ...choiceInput(fresh, 'escalate') }; delete missing.stepRunCount;
    const before = paged().length;
    await assert.rejects(run.resources.execute(card.id, ACTIONS.close, missing, AbortSignal.timeout(2000)), /Nothing was sent/);
    assert.equal(paged().length, before, 'without counters nothing is sent');
  } finally { await run.close(); }
});

test('the alert menus open from the saved read without a request, and picking sends the write first (ACTION-BEST-EFFORT)', async () => {
  const run = await setup();
  try {
    await run.coordinator.run();
    const card = (await run.node(ALERT_TYPE, 'groupId', CHECKOUT))!;
    await run.resources.read(card.id, true);
    const before = run.providers.calls.length;
    const respond = await run.resources.execute(card.id, ACTIONS.respondOptions, { cached: true }, AbortSignal.timeout(2000)) as unknown as ResourceChoices;
    const close = await run.resources.execute(card.id, ACTIONS.closeOptions, { cached: true }, AbortSignal.timeout(2000)) as unknown as ResourceChoices;
    assert.equal(run.providers.calls.length, before, 'opening both menus asks Checkly nothing');
    assert.deepEqual(respond.options.map(option => option.id), ['acknowledge', 'snooze']);
    assert.deepEqual([close.context.stepRunCount, close.context.escalationVersion], [1, 'v1-fixture'], 'the counters come from the saved read');
    await run.resources.execute(card.id, ACTIONS.respond, { ...choiceInput(respond, 'acknowledge'), answerAtOnce: true }, AbortSignal.timeout(2000));
    await run.resources.writing();
    assert.deepEqual(run.providers.calls[before], { ...run.providers.calls[before], method: 'POST', path: `/v1/alert-groups/${CHECKOUT}/acknowledge` }, 'the write is the first request');
  } finally { await run.close(); }
});

test('a saved alert read without the escalation counters asks for them once when the menu opens; a poll makes no more requests', async () => {
  const run = await setup();
  try {
    const group = run.providers.data.groups.find(entry => entry.id === CHECKOUT)! as Record<string, unknown>;
    const counters = { escalationStepRunCount: group.escalationStepRunCount, escalationVersion: group.escalationVersion };
    delete group.escalationStepRunCount; delete group.escalationVersion; run.providers.reads?.forget(ONCALL_CONNECTION);
    await run.coordinator.run();
    const card = (await run.node(ALERT_TYPE, 'groupId', CHECKOUT))!;
    await run.resources.read(card.id, true);
    run.providers.reply(`GET /v1/alert-groups/${CHECKOUT}`, { status: 200, body: { ...group, ...counters } });
    const before = run.providers.calls.length;
    const close = await run.resources.execute(card.id, ACTIONS.closeOptions, { cached: true }, AbortSignal.timeout(2000)) as unknown as ResourceChoices;
    assert.deepEqual([close.context.stepRunCount, close.context.escalationVersion], [counters.escalationStepRunCount, counters.escalationVersion]);
    assert.deepEqual(run.providers.calls.slice(before).map(call => call.path), [`/v1/alert-groups/${CHECKOUT}`], 'one detail read for the counters');
    const respondBefore = run.providers.calls.length;
    await run.resources.execute(card.id, ACTIONS.respondOptions, { cached: true }, AbortSignal.timeout(2000));
    assert.equal(run.providers.calls.length, respondBefore, 'the respond menu needs no counters');
    run.providers.reads?.forget(ONCALL_CONNECTION);
    const pollBefore = run.providers.calls.length;
    await run.resources.read(card.id, true);
    assert.deepEqual(run.providers.calls.slice(pollBefore).map(call => call.path.split('?')[0]), ['/v1/on-call/me', '/v1/on-call/schedules/on-calls', '/v1/alert-groups', '/v1/response-incidents', `/v1/response-incidents/${INCIDENT}/alert-groups`], 'a poll reads the lists as before');
  } finally { await run.close(); }
});

test('Declare incident on the On-call item: four severities from no request, a required name, one POST, then the lists are read again', async () => {
  const run = await setup();
  try {
    const resource = (await run.control.read()).resources.find(entry => entry.pluginId === SHIFT_TYPE)!;
    const declare = run.host.actions(resource, AbortSignal.timeout(1000)).find(action => action.id === ACTIONS.declare)!;
    assert.equal(agentActionRefusal(declare, true, { value: 'MAJOR' }), humanOnlyMessage, 'an agent may not declare');
    const before = run.providers.calls.length;
    const choices = await run.resources.execute(run.shift.id, ACTIONS.declareOptions, { cached: true }, AbortSignal.timeout(2000)) as unknown as ResourceChoices;
    assert.equal(run.providers.calls.length, before, 'the severities need no request');
    assert.deepEqual(choices.options.map(option => [option.id, option.label, option.confirm?.prompt]), [['CRITICAL', 'Critical', 'Declare a critical incident?'], ['MAJOR', 'Major', 'Declare a major incident?'], ['MEDIUM', 'Medium', 'Declare a medium incident?'], ['MINOR', 'Minor', 'Declare a minor incident?']]);
    assert.deepEqual(choices.options[1].confirm, { prompt: 'Declare a major incident?', note: 'It is recorded under your name. Checkly may open a Slack channel and tell people, as your account is set up.',
      action: 'Declare incident', back: 'Don’t declare', text: { field: 'name', label: 'Name', maxLength: 255, required: true } });
    assert.throws(() => choiceInput(choices, 'MAJOR', '  '), /Name is required/);
    await assert.rejects(run.resources.execute(run.shift.id, ACTIONS.declare, { ...choices.context, value: 'MAJOR', name: '   ', requestId: randomUUID() }, AbortSignal.timeout(2000)), /Name the incident/);
    await run.resources.execute(run.shift.id, ACTIONS.declare, choiceInput(choices, 'MAJOR', '  Checkout\n down  '), AbortSignal.timeout(2000));
    await run.resources.writing();
    const sent = run.providers.calls.slice(before);
    assert.deepEqual(sent[0], { ...sent[0], method: 'POST', path: '/v1/response-incidents', body: { name: 'Checkout down', severity: 'MAJOR' } }, 'the write is the first request');
    assert.ok(sent.slice(1).some(call => call.path.startsWith('/v1/response-incidents?')), 'the lists are read again afterwards');
    const lists = (await run.resources.cached(run.shift.id))?.detail?.lists as unknown as { incidents: { name: string }[] };
    assert.ok(lists.incidents.some(entry => entry.name === 'Checkout down'), 'the incident is in the item’s list');

    run.providers.reply('POST /v1/response-incidents', 'network');
    const requestId = randomUUID(), posts = () => run.providers.calls.filter(call => call.method === 'POST').length, sentBefore = posts();
    await assert.rejects(run.resources.execute(run.shift.id, ACTIONS.declare, { ...choiceInput(choices, 'MINOR', 'Disk'), requestId }, AbortSignal.timeout(2000)), /Look at the incidents before you declare it again/);
    await assert.rejects(run.resources.execute(run.shift.id, ACTIONS.declare, { ...choiceInput(choices, 'MINOR', 'Disk'), requestId }, AbortSignal.timeout(2000)), /could not be confirmed/);
    assert.equal(posts() - sentBefore, 1, 'never sent again');
  } finally { await run.close(); }
});

test('a title over the limit or blank, or a failing pass, never stops placement: titles are clipped, one refused card blocks no other', async () => {
  const run = await setup();
  try {
    const checkout = run.providers.data.groups.find(entry => entry.id === CHECKOUT)!, disk = run.providers.data.groups.find(entry => entry.id === DISK)!;
    checkout.title = 'x'.repeat(600); disk.title = '   ';
    run.providers.data.incidents[0].name = 'y'.repeat(1000);
    run.providers.reads?.forget(ONCALL_CONNECTION); await run.resources.read(run.shift.id, true);
    const read = run.control.read.bind(run.control);
    let failing = true;
    run.control.read = (async () => { if (failing) { failing = false; throw new Error('store unavailable'); } return read(); }) as typeof run.control.read;
    await run.coordinator.run();
    run.control.read = read;
    await run.coordinator.run();
    const state = await run.control.read(), titles = (type: string) => state.resources.filter(entry => entry.pluginId === type).map(entry => entry.title);
    assert.deepEqual(titles(ALERT_TYPE).map(title => title.length).sort((a, b) => a - b), [5, 21, 500]);
    assert.ok(titles(ALERT_TYPE).includes('Alert'), 'a blank title becomes "Alert"');
    assert.equal(titles(INCIDENT_TYPE)[0].length, 500);
    const card = (await run.node(ALERT_TYPE, 'groupId', CHECKOUT))!, snapshot = await run.resources.read(card.id, true) as ResourceSnapshot;
    assert.equal(snapshot.title?.length, 500); assert.equal(snapshot.stale, undefined, 'its own read is accepted');
  } finally { await run.close(); }
});

test('a write without an answer that did land is settled by a fresh read: kept, never taken back from the list read before it', async () => {
  const run = await setup();
  try {
    await run.coordinator.run();
    const checkout = (await run.node(ALERT_TYPE, 'groupId', CHECKOUT))!;
    await run.resources.read(checkout.id, true);
    run.providers.reply(`POST /v1/alert-groups/${CHECKOUT}/acknowledge`, 'network');
    await run.resources.execute(checkout.id, ACTIONS.respond, { value: 'acknowledge', sourceResourceId: checkout.resourceId!, requestId: randomUUID(), answerAtOnce: true }, AbortSignal.timeout(2000));
    await run.resources.writing();
    Object.assign(run.providers.data.groups.find(entry => entry.id === CHECKOUT)!, { state: 'ACKNOWLEDGED', acknowledgedAt: new Date().toISOString() });
    const after = await run.resources.read(checkout.id, true) as ResourceSnapshot;
    assert.equal(after.reverted, undefined, 'not taken back');
    assert.match(after.label, /^Acknowledged/);
    const node = (await run.control.read()).nodes.find(entry => entry.id === checkout.id)!;
    assert.deepEqual(node.attentionSources ?? {}, {}, 'no error and no ask in Needs me');
  } finally { await run.close(); }
});

test('a card the person deleted stays away after the On-call item is deleted and added again', async () => {
  const run = await setup();
  try {
    await run.coordinator.run();
    const user = { kind: 'user', id: 'fixture' } as const;
    const remove = async (id: string) => {
      await run.control.dispatch({ commandId: randomUUID(), expectedRevision: (await run.control.read()).revision, actor: user, commands: [{ type: 'node.archive', id }] as never });
      await run.control.dispatch({ commandId: randomUUID(), expectedRevision: (await run.control.read()).revision, actor: user, commands: [{ type: 'node.delete', id }] as never });
    };
    await remove((await run.node(ALERT_TYPE, 'groupId', CHECKOUT))!.id);
    await remove(run.shift.id);
    await run.resources.attach({ requestId: randomUUID(), nodeId: randomUUID(), resourceId: randomUUID(), pluginId: SHIFT_TYPE, title: 'On-call', data: { connection: ONCALL_CONNECTION }, position: { x: 0, y: 400 } });
    run.providers.reads?.forget(ONCALL_CONNECTION);
    await run.coordinator.run();
    assert.equal(await run.node(ALERT_TYPE, 'groupId', CHECKOUT), undefined, 'not placed again for the same group');
  } finally { await run.close(); }
});

test('an alert that pages me but gets no card because of the limit makes the On-call item ask, whatever the setting', async () => {
  const run = await setup();
  try {
    const checkout = run.providers.data.groups.find(entry => entry.id === CHECKOUT)!;
    for (let index = 0; index < 12; index++)
      run.providers.data.groups.push({ ...structuredClone(checkout), id: `3f000000-0000-4000-8000-${String(index).padStart(12, '0')}`, title: `Older alert ${index}`, lastFiredAt: new Date(Date.parse(checkout.lastFiredAt as string) - (index + 1) * 60_000).toISOString() });
    run.providers.reads?.forget(ONCALL_CONNECTION);
    await run.resources.read(run.shift.id, true);
    await run.coordinator.run();
    const state = await run.control.read(), alerts = state.resources.filter(entry => entry.pluginId === ALERT_TYPE);
    assert.equal(alerts.length, 12, 'the limit');
    assert.ok(!alerts.some(entry => entry.data.groupId === '3f000000-0000-4000-8000-000000000011'), 'the oldest firing alert has no card');
    const shift = state.nodes.find(entry => entry.id === run.shift.id)!;
    assert.equal(shift.attentionSources?.['provider:checkly-oncall.shift'], 'input');
    assert.equal(shift.attentionNotes?.['provider:checkly-oncall.shift'], '1 alert firing');
  } finally { await run.close(); }
});

test('an On-call item that only muted projects show is read and placed at the longest step only', async () => {
  let now = Date.now();
  const run = await setup(() => now);
  try {
    await run.coordinator.run();
    await run.control.dispatch({ commandId: randomUUID(), expectedRevision: (await run.control.read()).revision, actor: { kind: 'user', id: 'fixture' },
      commands: [{ type: 'project.create', id: 'quiet', title: 'Quiet', summary: '', position: { x: 0, y: 900 } }, { type: 'node.attach', id: run.shift.id, projectId: 'quiet' }, { type: 'project.mute', id: 'quiet', muted: true }] as never });
    const before = reads(run.providers.calls, '/v1/on-call/me');
    now += 61_000; run.providers.reads?.forget(ONCALL_CONNECTION);
    await run.coordinator.run();
    assert.equal(reads(run.providers.calls, '/v1/on-call/me'), before, 'a minute later: not read');
    now += 10 * 60_000;
    await run.coordinator.run();
    assert.equal(reads(run.providers.calls, '/v1/on-call/me'), before + 1, 'at the longest step: read');
  } finally { await run.close(); }
});

test('with no On-call item on the map an alert or incident card reads only itself, by id', async () => {
  let now = Date.now();
  const run = await setup(() => now);
  try {
    await run.coordinator.run();
    const checkout = (await run.node(ALERT_TYPE, 'groupId', CHECKOUT))!, incident = (await run.node(INCIDENT_TYPE, 'incidentId', INCIDENT))!;
    await Promise.all([run.resources.read(checkout.id), run.resources.read(incident.id)]);
    await run.control.dispatch({ commandId: randomUUID(), expectedRevision: (await run.control.read()).revision, actor: { kind: 'user', id: 'fixture' }, commands: [{ type: 'node.archive', id: run.shift.id }] as never });
    now += 3 * 60_000; run.providers.reads?.forget(ONCALL_CONNECTION);
    const lists = () => ['/v1/on-call/me', '/v1/on-call/schedules/on-calls', '/v1/alert-groups', '/v1/response-incidents'].map(path => reads(run.providers.calls, path));
    const before = lists(), group = reads(run.providers.calls, `/v1/alert-groups/${CHECKOUT}`), one = reads(run.providers.calls, `/v1/response-incidents/${INCIDENT}`);
    const alert = await run.resources.read(checkout.id, true) as ResourceSnapshot;
    await run.resources.read(incident.id, true);
    assert.deepEqual(lists(), before, 'no list is read');
    assert.equal(reads(run.providers.calls, `/v1/alert-groups/${CHECKOUT}`), group + 1);
    assert.equal(reads(run.providers.calls, `/v1/response-incidents/${INCIDENT}`), one + 1);
    assert.match(alert.label, /^Firing since/);
  } finally { await run.close(); }
});

test('a failed read of the On-call item places nothing from its old lists', async () => {
  const run = await setup();
  try {
    run.providers.settings.alertsOnMap = 'none'; run.providers.settings.incidentsOnMap = 'none';
    await run.coordinator.run();
    run.providers.settings.alertsOnMap = 'paging';
    run.providers.reply('GET *', 'network'); run.providers.reads?.forget(ONCALL_CONNECTION);
    await run.resources.read(run.shift.id, true);
    await run.coordinator.run();
    assert.equal(await run.node(ALERT_TYPE, 'groupId', CHECKOUT), undefined);
  } finally { await run.close(); }
});

test('alert cards stack in consecutive free places of their column, by the real card size and the map gap; the host moves none', async () => {
  const run = await setup();
  try {
    await run.control.dispatch({ commandId: randomUUID(), expectedRevision: (await run.control.read()).revision, actor: { kind: 'user', id: 'fixture' },
      commands: [{ type: 'project.create', id: 'ops', title: 'Ops', summary: '', position: { x: 280, y: 116 } }, { type: 'node.attach', id: run.shift.id, projectId: 'ops' }] as never });
    const requested: { id: string; position: { x: number; y: number } }[] = [], dispatch = run.control.dispatch.bind(run.control);
    run.control.dispatch = (async (envelope: { commands: WorkspaceCommand[] }) => {
      for (const command of envelope.commands) if (command.type === 'item.create' && command.position) requested.push({ id: command.id, position: command.position });
      return dispatch(envelope);
    }) as typeof run.control.dispatch;
    await run.coordinator.run();
    const state = await run.control.read(), registry = run.control.registry, drawn = layoutFootprints(state.nodes, state.resources, registry);
    const cards = state.nodes.filter(node => state.resources.find(resource => resource.id === node.resourceId)?.pluginId === ALERT_TYPE).map(node => itemFootprint(node, state.resources, registry)).sort((a, b) => a.y - b.y);
    assert.equal(cards.length, 3);
    for (const card of cards) assert.deepEqual(requested.find(entry => entry.id === card.id)?.position, { x: card.x, y: card.y }, 'where the coordinator put it');
    assert.equal(new Set(cards.map(card => card.x)).size, 1, 'one column');
    for (let index = 1; index < cards.length; index++) {
      const above = cards[index - 1], card = cards[index], between = drawn.some(box => box.id !== above.id && box.id !== card.id && overlaps(box, { id: '', x: card.x, y: (above.y + card.y) / 2, width: card.width, height: card.y - above.y - card.height }, 0));
      assert.ok(card.y - above.y === card.height + ITEM_GAP || between, `card ${index} right under the one above, or under what stands between them`);
    }
  } finally { await run.close(); }
});

test('a burst of alerts in one read asks once in Needs me, on the On-call item, with no extra read; going off call and on again rings once, a restart nothing', async () => {
  const run = await setup();
  const storage = run.store.pluginStorage('checkly-oncall');
  openInvestigations(storage);
  try {
    run.providers.burst(12); run.providers.reads?.forget(ONCALL_CONNECTION);
    await run.resources.read(run.shift.id, true);
    await run.coordinator.run();
    await new Promise(resolve => setTimeout(resolve, 100));
    const asking = async () => { const state = await run.control.read(); return state.nodes.filter(node => node.attentionSources?.['provider:checkly-oncall.alert'] === 'input' || node.attentionSources?.['provider:checkly-oncall.shift'] === 'input'); };
    let entries = await asking();
    assert.equal(entries.length, 1, 'one entry for thirteen alerts');
    assert.equal(Object.values(entries[0].attentionNotes ?? {})[0], '13 alerts firing · P1');
    assert.equal(await run.node(ALERT_TYPE, 'groupId', CHECKOUT), undefined, 'the oldest alert is left without a card by the limit of twelve');
    assert.equal(entries[0].id, run.shift.id, 'the On-call item carries it, and counts the alert without a card once');
    assert.equal(reads(run.providers.calls, '/v1/alert-groups'), 2, 'the set is taken from the one list read after the burst');
    const versions = new Map((await run.control.read()).nodes.map(node => [node.id, node.attentionVersion ?? 0]));
    run.providers.data.me.onCall = false; run.providers.reads?.forget(ONCALL_CONNECTION);
    await run.resources.read(run.shift.id, true); await run.coordinator.run(); await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal((await asking()).length, 0, 'off call nothing asks');
    run.providers.data.me.onCall = true; run.providers.reads?.forget(ONCALL_CONNECTION);
    await run.resources.read(run.shift.id, true); await run.coordinator.run(); await new Promise(resolve => setTimeout(resolve, 100));
    entries = await asking();
    assert.equal(entries.length, 1);
    const raised = (await run.control.read()).nodes.filter(node => (node.attentionVersion ?? 0) > (versions.get(node.id) ?? 0));
    assert.deepEqual(raised.map(node => node.id), [entries[0].id], 'on call again, the set rings once');
    const after = new Map((await run.control.read()).nodes.map(node => [node.id, node.attentionVersion ?? 0]));
    const restarted = new OncallCoordinator({ control: run.control, resources: run.resources, store: run.store, storage: run.store.pluginStorage('checkly-oncall'), broadcast: async () => {}, allowed: () => true } as unknown as WorkspaceServices, () => run.providers.settings, run.providers.overLimit);
    try { run.providers.reads?.forget(ONCALL_CONNECTION); await run.resources.read(run.shift.id, true); await restarted.run(); await new Promise(resolve => setTimeout(resolve, 100)); } finally { await restarted.close(); }
    assert.deepEqual((await run.control.read()).nodes.filter(node => (node.attentionVersion ?? 0) > (after.get(node.id) ?? 0)).map(node => node.id), [], 'a restart rings nothing');
    assert.equal((await asking()).length, 1);
  } finally { closeInvestigations(storage); await run.close(); }
});

test('what a read writes into an item of the family leaves its identity alone, so a ring that arrives while the item opens does not fail the opening', async () => {
  const run = await setup();
  try {
    await run.coordinator.run();
    const state = await run.control.read();
    for (const resource of state.resources) {
      const definition = run.control.registry.get(resource.pluginId)!, own = new Set(Object.keys(definition.fields ?? {}));
      assert.deepEqual(Object.keys(resource.data).filter(key => !own.has(key) && !definition.providerData?.includes(key)), [], definition.name);
    }
    for (const key of ['askingPeriods', 'askingEvent', 'askingSets']) assert.ok(run.control.registry.get(SHIFT_TYPE)!.providerData!.includes(key), key);
  } finally { await run.close(); }
});

test('every item opens its own page of the account on the web: the On-call item all alerts, an alert and an incident their own', async () => {
  const run = await setup();
  try {
    await run.coordinator.run();
    for (const node of (await run.control.read()).nodes) await run.resources.read(node.id, true, AbortSignal.timeout(2000));
    const state = await run.control.read();
    const address = (template: string) => template.replace('{accountId}', ACME).replace('{groupId}', CHECKOUT).replace('{incidentId}', INCIDENT);
    const page = (type: string, match: (data: Record<string, unknown>) => boolean, data = (saved: Record<string, unknown>) => saved) => {
      const resource = state.resources.find(entry => entry.pluginId === type && match(entry.data))!;
      return resourceWebPage({ ...resource, data: data(resource.data) as never }, run.control.registry, () => undefined);
    };
    assert.deepEqual(page(SHIFT_TYPE, () => true), { label: 'Open on Checkly', url: address('https://app.checklyhq.com/accounts/{accountId}/incident-response/alerts') });
    assert.deepEqual(page(ALERT_TYPE, data => data.groupId === CHECKOUT), { label: 'Open on Checkly', url: address('https://app.checklyhq.com/accounts/{accountId}/incident-response/alerts/{groupId}') });
    assert.deepEqual(page(INCIDENT_TYPE, data => data.incidentId === INCIDENT), { label: 'Open on Checkly', url: address('https://app.checklyhq.com/accounts/{accountId}/incident-response/incidents/{incidentId}') });
    const unread = (saved: Record<string, unknown>) => { const { accountId, ...rest } = saved; assert.equal(accountId, ACME); return rest; };
    assert.equal(page(SHIFT_TYPE, () => true, unread)?.url, address('https://app.checklyhq.com/incident-response/alerts'), 'an item not read since it knows its account opens the account the browser is in');
    assert.equal(page(ALERT_TYPE, data => data.groupId === CHECKOUT, unread)?.url, address('https://app.checklyhq.com/incident-response/alerts/{groupId}'));
    assert.equal(page(INCIDENT_TYPE, data => data.incidentId === INCIDENT, unread)?.url, address('https://app.checklyhq.com/incident-response/incidents/{incidentId}'));
  } finally { await run.close(); }
});
