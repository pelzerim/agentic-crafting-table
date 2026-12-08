import test, { afterEach, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { MemoryStore, WorkspaceControl, reduceCommands, stateSchema } from './control.ts';
import { createResourcePluginRegistry } from '../../src/resource-plugins/builtins.ts';
import type { WorkspaceCommand } from './control.ts';
import { AGENT_REQUEST_INTERVAL_MS, agentRequestCommand, agentRequestSentence, agentWithdrawCommands, checkedAgentRequest, recordAgentRequest } from './needs-me-request.ts';
import { agentRequestSource, attentionCounts, attentionItems, attentionReceipt, nodeWaitingAttention } from '../../src/graph/attention.ts';
import { revisionRefusal } from './revision-policy.ts';
import { boxCallerRequest } from './box-callers.ts';

const AT = Date.parse('2026-12-07T10:00:00.000Z');
/** The reducer reads the time a request is raised from the clock. */
beforeEach(() => mock.timers.enable({ apis: ['Date'], now: AT }));
afterEach(() => mock.timers.reset());
const SOURCE = agentRequestSource('agent');
const pull = (id: string, extra: Record<string, unknown> = {}) => ({ type: 'item.add', id, resourceId: `resource-${id}`, pluginId: 'github.pull-request', title: id, position: { x: 0, y: 0 }, data: { owner: 'fixture', repo: id, number: 1 }, ...extra });

async function fixture(agent: Record<string, unknown> = {}) {
  const control = new WorkspaceControl(new MemoryStore());
  const apply = async (command: unknown) => control.apply(command, (await control.read()).revision);
  await apply(pull('rollout'));
  await apply(pull('agent', agent));
  /** As the agent itself, without a revision, as its MCP tools send it. */
  const asAgent = async (commands: WorkspaceCommand[], id = 'agent') => {
    const state = await control.read(), refusal = revisionRefusal(commands, { state, actor: { kind: 'agent', id } });
    if (refusal) throw new Error(refusal);
    return (await control.dispatch({ commandId: randomUUID(), expectedRevision: state.revision, actor: { kind: 'agent', id }, commands })).state;
  };
  const raise = async (input: Parameters<typeof agentRequestCommand>[2], now = AT) => { mock.timers.setTime(now); return asAgent([agentRequestCommand(await control.read(), 'agent', input)]); };
  return { control, apply, asAgent, raise };
}

test('NEEDS-ME-AGENT-REQUEST: the sentence is one plain line, never empty and never cut', () => {
  assert.equal(agentRequestSentence('  Refactor done,\n\tready to look.  '), 'Refactor done, ready to look');
  assert.equal(agentRequestSentence('Rollout\u0007 failed​ in eu-west'), 'Rollout failed in eu-west');
  assert.throws(() => agentRequestSentence(' \n. '), /sentence/);
  assert.equal(agentRequestSentence('x'.repeat(48)), 'x'.repeat(48));
  assert.throws(() => agentRequestSentence('x'.repeat(49)), /48 characters/);
  const coder = '\u{1F469}\u200D\u{1F4BB}';
  assert.equal(agentRequestSentence(`${coder} done`), `${coder} done`, 'a joined emoji stays joined');
  assert.equal(agentRequestSentence(coder.repeat(48)), coder.repeat(48), 'and counts once');
  assert.throws(() => agentRequestSentence(coder.repeat(49)), /this one has 49/);
});

test('NEEDS-ME-AGENT-REQUEST: review is My turn in amber, error is Asking me in red, the sentence is the reason everywhere', async () => {
  const { raise } = await fixture();
  let state = await raise({ sentence: 'Refactor done, ready to look', level: 'review' });
  let [item] = attentionItems(state.nodes);
  assert.deepEqual([item.node.id, item.tier, item.outcome, item.details, item.outcomes], ['agent', 'turn', 'neutral', ['Refactor done, ready to look'], ['neutral']]);
  assert.equal(state.nodes.find(node => node.id === 'agent')!.attentionSources?.[SOURCE], 'review');
  state = await raise({ sentence: 'Rollout failed in eu-west', level: 'error' }, AT + AGENT_REQUEST_INTERVAL_MS);
  [item] = attentionItems(state.nodes);
  assert.deepEqual([item.tier, item.outcome, item.details, item.outcomes], ['asking', 'bad', ['Rollout failed in eu-west'], ['bad']], 'a new request replaces the previous one');
});

test('NEEDS-ME-AGENT-REQUEST: a hidden validation agent raises on the rollout it was hidden for, beside the rollout’s own attention', async () => {
  const { apply, asAgent, raise } = await fixture({ hidden: { label: 'validation agent', for: 'rollout' }, links: [{ otherId: 'rollout', kind: 'reference', newItemIs: 'target' }] });
  await apply({ type: 'attention.set', id: 'rollout', source: 'provider:github.rollout', reason: 'finished', note: 'Rollout finished', outcome: 'good', eventId: 'run-1' });
  let state = await raise({ sentence: 'Error rate up after deploy', level: 'error', sound: true });
  const rollout = () => state.nodes.find(node => node.id === 'rollout')!;
  assert.equal(state.nodes.find(node => node.id === 'agent')!.attentionSources, undefined, 'nothing on the hidden agent');
  let [item] = attentionItems(state.nodes);
  assert.deepEqual([item.node.id, item.tier, item.outcome, item.details, item.outcomes], ['rollout', 'asking', 'bad', ['Error rate up after deploy', 'Rollout finished'], ['bad', 'good']]);
  assert.equal(attentionCounts(attentionItems(state.nodes)).needsMe, 1);
  assert.equal(rollout().attentionSoundVersion, rollout().attentionVersion);
  state = await apply({ type: 'attention.set', id: 'rollout', source: 'provider:github.rollout', reason: 'finished', note: 'Rollout failed', outcome: 'bad', eventId: 'run-2' });
  assert.deepEqual(attentionItems(state.nodes)[0].details, ['Error rate up after deploy', 'Rollout failed'], 'the rollout’s own mark and the request do not replace each other');
  state = await asAgent(agentWithdrawCommands(state, 'agent'));
  assert.deepEqual([rollout().attentionSources, rollout().attentionNotes], [{ 'provider:github.rollout': 'finished' }, { 'provider:github.rollout': 'Rollout failed' }]);
  state = await apply({ type: 'node.show', id: 'agent', near: ['rollout'] });
  state = await raise({ sentence: 'Shown now', level: 'review' }, AT + AGENT_REQUEST_INTERVAL_MS);
  [item] = attentionItems(state.nodes).filter(entry => entry.details.includes('Shown now'));
  assert.equal(item.node.id, 'agent', 'once shown, the agent raises on its own item');
});

test('NEEDS-ME-AGENT-REQUEST: with no drawn item to stand for the agent the request is refused', async () => {
  assert.throws(() => agentRequestCommand({ nodes: [] } as never, 'agent', { sentence: 'Done', level: 'review' }), /not on the map/);
  const hiddenAlone = await fixture({ hidden: { label: 'validation agent' } });
  const hiddenState = await hiddenAlone.control.read();
  assert.throws(() => agentRequestCommand(hiddenState, 'agent', { sentence: 'Done', level: 'review' }), /^Error: Neither your item nor an item you work for is shown on the map, so nobody would see the request\.$/, 'a hidden agent has no conversation the person reads');
  const below = await fixture();
  await below.apply({ type: 'node.below', id: 'agent' });
  const belowState = await below.control.read();
  assert.throws(() => agentRequestCommand(belowState, 'agent', { sentence: 'Done', level: 'review' }), /nobody would see/);
});

test('NEEDS-ME-AGENT-REQUEST: an agent writes only its own request, and only on the item that stands for it', async () => {
  const { asAgent } = await fixture();
  await assert.rejects(asAgent([{ type: 'attention.set', id: 'rollout', source: SOURCE, reason: 'error', note: 'Elsewhere', eventId: 'e1' }]), /needs expectedRevision/);
  const { control } = await fixture();
  const state = await control.read(), envelope = (commands: WorkspaceCommand[], id = 'agent') => control.dispatch({ commandId: randomUUID(), expectedRevision: state.revision, actor: { kind: 'agent', id }, commands });
  await assert.rejects(envelope([{ type: 'attention.set', id: 'rollout', source: SOURCE, reason: 'error', note: 'Elsewhere', eventId: 'e1' }]), /only on its own item/);
  await assert.rejects(envelope([{ type: 'attention.set', id: 'rollout', source: agentRequestSource('rollout'), reason: 'error', note: 'Not mine', eventId: 'e2' }]), /only its own Needs me request/);
});

test('NEEDS-ME-AGENT-REQUEST: each request is a new cycle that alerts again; within a minute only a more urgent one is taken', async () => {
  const { control, apply, raise } = await fixture();
  let state = await raise({ sentence: 'Refactor done', level: 'review' });
  const first = state.nodes.find(node => node.id === 'agent')!.attentionVersion!;
  state = await apply({ type: 'attention.acknowledge', ...attentionReceipt(state.nodes, 'agent') });
  assert.equal(attentionItems(state.nodes).length, 0);
  await assert.rejects(raise({ sentence: 'Refactor done again', level: 'review' }, AT + AGENT_REQUEST_INTERVAL_MS - 1), /at most once a minute; try again in 1 s\.$/);
  state = await raise({ sentence: 'Rollout failed', level: 'error' }, AT + 1000);
  assert.ok(state.nodes.find(node => node.id === 'agent')!.attentionVersion! > first);
  assert.equal(attentionItems(state.nodes).length, 1, 'a seen request raised again is unread');
  await assert.rejects(raise({ sentence: 'Rollout failed again', level: 'error' }, AT + 2000), /once a minute/);
  state = await raise({ sentence: 'Rollout failed again', level: 'error' }, AT + 1000 + AGENT_REQUEST_INTERVAL_MS);
  assert.deepEqual(attentionItems(state.nodes)[0].details, ['Rollout failed again']);
  assert.equal(stateSchema.parse(JSON.parse(JSON.stringify(await control.read()))).nodes.find(node => node.id === 'agent')!.attentionSources?.[SOURCE], 'error');
});

test('NEEDS-ME-AGENT-REQUEST: an urgent request follows a review that was seen and dropped, or withdrawn, at once', async () => {
  const dropped = await fixture();
  let state = await dropped.raise({ sentence: 'Refactor done', level: 'review' });
  state = await dropped.apply({ type: 'attention.acknowledge', ...attentionReceipt(state.nodes, 'agent') });
  state = await dropped.apply({ type: 'attention.set', id: 'agent', source: 'completion', reason: 'finished', eventId: 'turn-2' });
  assert.equal(state.nodes.find(node => node.id === 'agent')!.attentionSources?.[SOURCE], undefined);
  state = await dropped.raise({ sentence: 'Rollout failed', level: 'error' }, AT + 30_000);
  assert.equal(state.nodes.find(node => node.id === 'agent')!.attentionSources?.[SOURCE], 'error');
  const withdrawn = await fixture();
  state = await withdrawn.raise({ sentence: 'Refactor done', level: 'review' });
  state = await withdrawn.asAgent(agentWithdrawCommands(state, 'agent'));
  state = await withdrawn.raise({ sentence: 'Rollout failed', level: 'error' }, AT + 9000);
  assert.equal(state.nodes.find(node => node.id === 'agent')!.attentionSources?.[SOURCE], 'error');
});

test('NEEDS-ME-AGENT-REQUEST: the reducer holds a hand-written request to the same rules as the tool, with the time it records itself', async () => {
  const { asAgent } = await fixture();
  const write = (command: Record<string, unknown>) => asAgent([{ type: 'attention.set', id: 'agent', source: SOURCE, eventId: randomUUID(), ...command } as WorkspaceCommand]);
  await assert.rejects(write({ reason: 'input', note: 'Waiting' }), /review or error/);
  await assert.rejects(write({ reason: 'error', note: 'Rollout failed', outcome: 'good' }), /outcome/);
  await assert.rejects(write({ reason: 'error', note: 'Rollout failed', seen: true }), /seen/);
  await assert.rejects(write({ reason: 'error', note: 'x'.repeat(49) }), /48 characters/);
  await assert.rejects(write({ reason: 'error' }), /sentence/);
  const state = await write({ reason: 'error', note: '  Rollout\nfailed.', eventId: '2099-01-01T00:00:00.000Z#future', sound: true });
  const agent = state.nodes.find(node => node.id === 'agent')!;
  assert.equal(agent.attentionNotes?.[SOURCE], 'Rollout failed');
  assert.deepEqual(agent.agentRequestRaised, { at: new Date(AT).toISOString(), level: 'error' }, 'the time is the reducer’s, not the event id’s');
  await assert.rejects(write({ reason: 'error', note: 'Again' }), /once a minute/, 'a new event id does not get past the limit');
  mock.timers.setTime(AT + AGENT_REQUEST_INTERVAL_MS);
  assert.equal((await write({ reason: 'error', note: 'Again' })).nodes.find(node => node.id === 'agent')!.attentionNotes?.[SOURCE], 'Again', 'a future-dated event id locks nothing');
});

test('NEEDS-ME-AGENT-REQUEST: only an agent’s own urgent request asks for sound; no other source, and no one else raises it', async () => {
  const { apply, asAgent, raise } = await fixture();
  await raise({ sentence: 'Rollout failed', level: 'error' });
  await assert.rejects(asAgent([{ type: 'attention.set', id: 'agent', source: 'whatever', reason: 'error', note: 'Boom', eventId: 'z1', sound: true }]), /sound/);
  await assert.rejects(apply({ type: 'attention.set', id: 'agent', source: SOURCE, reason: 'error', note: 'Not the agent', eventId: 'z2' }), /Only the agent itself/);
  const state = await apply({ type: 'attention.set', id: 'agent', source: SOURCE, reason: null });
  assert.equal(state.nodes.find(node => node.id === 'agent')!.attentionSources?.[SOURCE], undefined, 'the person or the host may clear it');
});

test('NEEDS-ME-AGENT-REQUEST: a box agent’s hand-written request passes the box allowlist and meets the same rules', async () => {
  const { control, asAgent } = await fixture();
  const caller = { boxId: 'box', nodeId: 'agent' }, state = await control.read();
  const checked = (command: Record<string, unknown>) => boxCallerRequest(caller, 'apply', { commands: [command] }, state, () => 'box', { get: () => undefined, matchUrl: () => [] }).args!.commands as WorkspaceCommand[];
  const commands = checked({ type: 'attention.set', id: 'agent', source: SOURCE, reason: 'input', note: 'Waiting', eventId: 'b1' });
  await assert.rejects(asAgent(commands), /review or error/);
  await asAgent(checked({ type: 'attention.set', id: 'agent', source: SOURCE, reason: 'error', note: 'Disk full', eventId: 'b2' }));
  await assert.rejects(asAgent(checked({ type: 'attention.set', id: 'agent', source: SOURCE, reason: 'error', note: 'Disk full again', eventId: 'b3' })), /once a minute/);
});

test('NEEDS-ME-AGENT-REQUEST: the agent withdraws its request; another source on the item stays', async () => {
  const { apply, asAgent, raise } = await fixture();
  await apply({ type: 'attention.set', id: 'agent', source: 'github.assignment', reason: 'assigned' });
  let state = await raise({ sentence: 'Rollout failed', level: 'error' });
  state = await asAgent(agentWithdrawCommands(state, 'agent'));
  const agent = state.nodes.find(node => node.id === 'agent')!;
  assert.equal(agent.attentionSources?.[SOURCE], undefined);
  assert.equal(agent.attentionNotes?.[SOURCE], undefined);
  assert.deepEqual(attentionItems(state.nodes)[0].reasons, ['assigned']);
  assert.deepEqual(agentWithdrawCommands(state, 'agent'), [], 'nothing left to withdraw');
});

test('NEEDS-ME-AGENT-REQUEST: a request that was seen does not come back with the next cycle on the item', async () => {
  const { apply, raise } = await fixture();
  let state = await raise({ sentence: 'Refactor done', level: 'review' });
  state = await apply({ type: 'attention.acknowledge', ...attentionReceipt(state.nodes, 'agent') });
  state = await apply({ type: 'attention.set', id: 'agent', source: 'completion', reason: 'finished', eventId: 'turn-2' });
  assert.equal(state.nodes.find(node => node.id === 'agent')!.attentionSources?.[SOURCE], undefined);
  assert.deepEqual(attentionItems(state.nodes)[0].reasons, ['finished']);
  state = await raise({ sentence: 'Refactor done', level: 'review' }, AT + AGENT_REQUEST_INTERVAL_MS);
  state = await apply({ type: 'node.update', id: 'agent', attention: 'input', attentionNote: 'Agent waiting' });
  assert.deepEqual(attentionItems(state.nodes)[0].details, ['Agent waiting', 'Refactor done', 'Finished · ready to view'], 'an unseen request stays beside a new cycle');
});

test('NEEDS-ME-AGENT-REQUEST: only an urgent request asks for sound, and the cycle that asked is recorded', async () => {
  const { asAgent, raise } = await fixture();
  await assert.rejects(asAgent([{ type: 'attention.set', id: 'agent', source: SOURCE, reason: 'review', note: 'Done', eventId: 'e1', sound: true }]), /urgent/);
  assert.throws(() => agentRequestCommand({ nodes: [] } as never, 'agent', { sentence: 'Done', level: 'review', sound: true }), /urgent/);
  let state = await raise({ sentence: 'Rollout failed', level: 'error', sound: true });
  const agent = () => state.nodes.find(node => node.id === 'agent')!;
  assert.equal(agent().attentionSoundVersion, agent().attentionVersion);
  state = await raise({ sentence: 'Rollout failed again', level: 'error' }, AT + AGENT_REQUEST_INTERVAL_MS);
  assert.notEqual(agent().attentionSoundVersion, agent().attentionVersion, 'a later cycle without sound is quiet');
});

test('NEEDS-ME-AGENT-REQUEST: an agent shown or hidden again moves its request; it never has two', async () => {
  const { apply, raise } = await fixture({ hidden: { label: 'validation agent', for: 'rollout' } });
  const holders = (state: { nodes: { id: string; attentionSources?: Record<string, string> }[] }) => state.nodes.filter(node => node.attentionSources?.[SOURCE]).map(node => [node.id, node.attentionSources![SOURCE]]);
  let state = await raise({ sentence: 'Rollout failed in eu-west', level: 'error' });
  assert.deepEqual(holders(state), [['rollout', 'error']]);
  await apply({ type: 'node.show', id: 'agent', near: ['rollout'] });
  state = await raise({ sentence: 'Refactor done', level: 'review' }, AT + AGENT_REQUEST_INTERVAL_MS);
  assert.deepEqual(holders(state), [['agent', 'review']]);
  assert.deepEqual(attentionItems(state.nodes).map(item => [item.node.id, item.details]), [['agent', ['Refactor done']]]);
  await apply({ type: 'node.hide', id: 'agent' });
  state = await raise({ sentence: 'Rollout failed again', level: 'error' }, AT + 2 * AGENT_REQUEST_INTERVAL_MS);
  assert.deepEqual(holders(state), [['rollout', 'error']]);
});

test('NEEDS-ME-AGENT-REQUEST: archiving or deleting the agent ends its request once seen; an unseen one stays until seen, and a seen one never waits', async () => {
  for (const end of ['archive', 'delete'] as const) {
    const { apply, raise } = await fixture({ hidden: { label: 'validation agent', for: 'rollout' } });
    let state = await raise({ sentence: 'Error rate up after deploy', level: 'error' });
    state = await apply({ type: 'attention.acknowledge', ...attentionReceipt(state.nodes, 'rollout') });
    assert.equal(nodeWaitingAttention(state.nodes.find(node => node.id === 'rollout')!), undefined, `${end}: a seen request does not wait`);
    state = await apply({ type: 'node.archive', id: 'agent' });
    if (end === 'delete') state = await apply({ type: 'node.delete', id: 'agent' });
    assert.equal(state.nodes.find(node => node.id === 'rollout')!.attentionSources?.[SOURCE], undefined, `${end}: the seen request ends`);
  }
  const unseen = await fixture({ hidden: { label: 'validation agent', for: 'rollout' } });
  await unseen.raise({ sentence: 'Error rate up after deploy', level: 'error' });
  let state = await unseen.apply({ type: 'node.archive', id: 'agent' });
  assert.deepEqual(attentionItems(state.nodes).map(item => [item.node.id, item.details]), [['rollout', ['Error rate up after deploy']]], 'an alert nobody has seen yet stays');
  state = await unseen.apply({ type: 'node.delete', id: 'agent' });
  assert.deepEqual(attentionItems(state.nodes).map(item => item.node.id), ['rollout']);
  state = await unseen.apply({ type: 'attention.acknowledge', ...attentionReceipt(state.nodes, 'rollout') });
  assert.equal(nodeWaitingAttention(state.nodes.find(node => node.id === 'rollout')!), undefined, 'once seen it waits nowhere');
});

test('NEEDS-ME-AGENT-REQUEST: a request nobody would see, in a muted project or on a type the map does not draw now, is refused as such', async () => {
  const { apply, control, raise } = await fixture();
  const state = await control.read(), command = agentRequestCommand(state, 'agent', { sentence: 'Rollout failed', level: 'error' });
  assert.throws(() => reduceCommands(state, [command], state.revision, createResourcePluginRegistry(), { sizes: {}, undrawnTypes: new Set(['github.pull-request']) }, { kind: 'agent', id: 'agent' }), /nobody would see/);
  await apply({ type: 'project.create', id: 'quiet', title: 'Quiet', position: { x: 2000, y: 2000 } });
  await apply({ type: 'node.attach', id: 'agent', projectId: 'quiet' });
  await apply({ type: 'project.mute', id: 'quiet', muted: true });
  await assert.rejects(raise({ sentence: 'Rollout failed', level: 'error' }), /nobody would see/);
});

test('NEEDS-ME-AGENT-REQUEST: a resent event of the agent’s request changes nothing, within the minute or after it', async () => {
  const { control, asAgent, raise } = await fixture();
  await raise({ sentence: 'Refactor done', level: 'review' });
  const command = { ...agentRequestCommand(await control.read(), 'agent', { sentence: 'Rollout failed', level: 'error' }) } as Extract<WorkspaceCommand, { type: 'attention.set' }>;
  mock.timers.setTime(AT + 1000);
  await asAgent([command]);
  const before = (await control.read()).nodes;
  for (const at of [AT + 2000, AT + 5 * AGENT_REQUEST_INTERVAL_MS]) {
    mock.timers.setTime(at);
    await asAgent([command]);
    await asAgent([{ ...command, note: 'Other words' }]);
    assert.deepEqual((await control.read()).nodes, before, `replayed at +${at - AT} ms`);
  }
});

test('NEEDS-ME-AGENT-REQUEST: checking a request writes nothing; recording it stamps the time and ends the agent’s request elsewhere', async () => {
  const { control, apply, raise } = await fixture({ hidden: { label: 'validation agent', for: 'rollout' } });
  await raise({ sentence: 'Rollout failed in eu-west', level: 'error' });
  await apply({ type: 'node.show', id: 'agent', near: ['rollout'] });
  const state = structuredClone(await control.read()), before = structuredClone(state);
  mock.timers.setTime(AT + AGENT_REQUEST_INTERVAL_MS);
  const command = checkedAgentRequest(state, agentRequestCommand(state, 'agent', { sentence: 'Refactor done.', level: 'review' }) as never, { kind: 'agent', id: 'agent' })!;
  assert.equal(command.note, 'Refactor done');
  assert.deepEqual(state, before, 'the check is pure');
  recordAgentRequest(state, command);
  const agent = state.nodes.find(node => node.id === 'agent')!, rollout = state.nodes.find(node => node.id === 'rollout')!;
  assert.deepEqual(agent.agentRequestRaised, { at: new Date(AT + AGENT_REQUEST_INTERVAL_MS).toISOString(), level: 'review' });
  assert.equal(rollout.attentionSources?.[SOURCE], undefined);
});

test('NEEDS-ME-AGENT-REQUEST: a sentence longer than a note in code units is refused, whatever it counts as visible characters', () => {
  const chain = Array(120).fill('\u{1F600}').join('\u200D');
  assert.throws(() => agentRequestSentence(`${chain} done`), /too long/);
});
