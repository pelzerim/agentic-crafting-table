import test from 'node:test';
import assert from 'node:assert/strict';
import { COFFEE_GAP_MS, COFFEE_PROMPT, coffeeAgent, coffeeRefusal } from './agent-coffee.ts';
import type { GraphNode } from '../../src/graph/graph.ts';

type Node = GraphNode & { activity?: string; attention?: string };
const NOW = 1_800_000_000_000;
const project = (extra: Partial<Node> = {}): Node => ({ id: 'p', title: 'Project', position: { x: 0, y: 0 }, ...extra });
const item = (extra: Partial<Node> = {}): Node => ({ id: 'a', title: 'Claude', position: { x: 0, y: 0 }, resourceId: 'r', projectId: 'p', activity: 'working', ...extra });
const state = (node: Node, provider = 'claude', pluginId = 'agent.session', projectExtra: Partial<Node> = {}) => ({
  nodes: [project(projectExtra), node], resources: [{ id: 'r', pluginId, schemaVersion: 1, title: 'Claude', data: { provider, sessionId: 's' } }],
}) as never;

test('AGENT-COFFEE-01: the prompt a coffee types is the one the person wrote', () => {
  assert.equal(COFFEE_PROMPT, 'This is taking too long. Please speed this up.');
});

test('AGENT-COFFEE-01: a coffee goes to a Claude or Codex agent item on the map; any other item, or one below, archived or muted, gets nothing', () => {
  assert.deepEqual(coffeeAgent(state(item()), 'a'), { nodeId: 'a', name: 'Claude', provider: 'claude', activity: 'working', attention: undefined, moment: undefined });
  assert.equal(coffeeAgent(state(item(), 'codex'), 'a')?.name, 'Codex');
  assert.equal(coffeeAgent(state(item(), 'opencode'), 'a'), undefined, 'another provider');
  assert.equal(coffeeAgent(state(item(), 'claude', 'web.link'), 'a'), undefined, 'not an agent item');
  assert.equal(coffeeAgent(state(item()), 'missing'), undefined);
  assert.equal(coffeeAgent(state(item({ belowAt: '2026-11-30T10:00:00.000Z' })), 'a'), undefined, 'in the Undermap');
  assert.equal(coffeeAgent(state(item(), 'claude', 'agent.session', { belowAt: '2026-11-30T10:00:00.000Z' }), 'a'), undefined, 'its project in the Undermap');
  assert.equal(coffeeAgent(state(item({ archivedAt: '2026-11-30T10:00:00.000Z' })), 'a'), undefined, 'archived');
  assert.equal(coffeeAgent(state(item(), 'claude', 'agent.session', { mutedAt: '2026-11-30T10:00:00.000Z' }), 'a'), undefined, 'a muted project’s member');
});

test('AGENT-COFFEE-01: only a working Claude is served; one not working or asking gets its notice, one served a moment ago is ignored without one', () => {
  const agent = (extra: Partial<Node> = {}, provider = 'claude') => coffeeAgent(state(item(extra), provider), 'a')!;
  assert.equal(coffeeRefusal(agent(), 'working', NOW), undefined);
  assert.equal(coffeeRefusal(agent(), 'unknown', NOW), undefined, 'a supervisor without turn records: the item says it works');
  assert.deepEqual(coffeeRefusal(agent({ activity: 'idle' }), 'unknown', NOW), { notice: 'Claude is not working; it needs no coffee.' });
  for (const condition of ['idle', 'starting', 'stopped'] as const) assert.deepEqual(coffeeRefusal(agent(), condition, NOW), { notice: 'Claude is not working; it needs no coffee.' }, condition);
  assert.deepEqual(coffeeRefusal(agent(), 'asking', NOW), { notice: 'Claude is asking you something; answer it first.' });
  assert.deepEqual(coffeeRefusal(agent({ attention: 'input' }), 'working', NOW), { notice: 'Claude is asking you something; answer it first.' }, 'a permission prompt');
  assert.deepEqual(coffeeRefusal(agent({}, 'codex'), 'working', NOW), { notice: 'A coffee does not reach Codex yet.' }, 'Escape is not known to interrupt a Codex turn');
  assert.deepEqual(coffeeRefusal(agent(), 'box', NOW), { notice: 'Claude cannot be reached: its box is not connected.' });
  assert.deepEqual(coffeeRefusal(agent(), 'working', NOW, { personTypedAt: NOW - 9_000 }), { notice: 'You typed to Claude a moment ago; send or clear that first.' }, 'a draft in its input would be sent with the coffee');
  assert.equal(coffeeRefusal(agent(), 'working', NOW, { personTypedAt: NOW - 10_000 }), undefined);
  assert.deepEqual(coffeeRefusal(agent({ moment: { kind: 'coffee', at: NOW - COFFEE_GAP_MS + 1 } }), 'working', NOW), {}, 'one every 5 seconds');
  assert.equal(coffeeRefusal(agent({ moment: { kind: 'coffee', at: NOW - COFFEE_GAP_MS } }), 'working', NOW), undefined);
  assert.equal(coffeeRefusal(agent({ moment: { kind: 'stumble', at: NOW - 1 } }), 'working', NOW), undefined, 'another moment holds nothing back');
});
