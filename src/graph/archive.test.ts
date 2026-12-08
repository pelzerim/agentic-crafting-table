import assert from 'node:assert/strict';
import test from 'node:test';
import { archiveNode, isArchived, restoreNode, shownFor, visibleGraph } from './archive.ts';
import type { GraphLink, GraphNode } from './graph.ts';

const nodes: GraphNode[] = [
  { id: 'billing', title: 'Billing', position: { x: 10, y: 20 } },
  { id: 'agent', title: 'Agent', projectId: 'billing', resourceId: 'session-1', position: { x: 80, y: 90 } },
  { id: 'brief', title: 'Brief', projectId: 'billing', position: { x: -50, y: 40 } },
  { id: 'docs', title: 'Docs', position: { x: 100, y: 200 } },
  { id: 'alias', title: 'Shared session', projectId: 'docs', resourceId: 'session-1', position: { x: 160, y: 90 } },
];
const links: GraphLink[] = [{ id: 'context', sourceId: 'brief', targetId: 'agent', kind: 'context', label: 'Context' }];

test('archive and restore preserve node identity, positions, session data and links', () => {
  const withHistory = nodes.map(n => ({ ...n, history: ['original context'], status: 'working' }));
  const archived = archiveNode(withHistory, 'agent', 't1');
  assert.equal(withHistory[1].archivedAt, undefined);
  assert.equal(visibleGraph(archived, links).links.length, 0);
  assert.deepEqual(restoreNode(archived, 'agent'), withHistory);
  assert.deepEqual(visibleGraph(restoreNode(archived, 'agent'), links).links, links);
});

test('restoring a project keeps previously archived items archived', () => {
  const archived = archiveNode(archiveNode(nodes, 'brief', 't1'), 'billing', 't2');
  assert.equal(isArchived(archived[1], archived), true);
  assert.equal(archived[1].archivedAt, undefined);
  assert.throws(() => restoreNode(archived, 'agent'), /project first/);
  const restored = restoreNode(archived, 'billing');
  assert.equal(isArchived(restored[1], restored), false);
  assert.equal(isArchived(restored[2], restored), true);
  assert.equal(restored[2].archivedAt, 't1');
});

test('archive view retains parent context and does not archive aliases in other projects', () => {
  const archived = archiveNode(nodes, 'agent', 't1');
  assert.deepEqual(visibleGraph(archived, links, true).nodes.map(n => n.id), ['billing', 'agent']);
  assert.equal(isArchived(archived[4], archived), false);
  assert.deepEqual(visibleGraph(archiveNode(nodes, 'billing', 't2'), links).nodes.map(n => n.id), ['docs', 'alias']);
});

test('archive retries keep the original timestamp and reject unknown nodes', () => {
  const archived = archiveNode(nodes, 'agent', 't1');
  assert.equal(archiveNode(archived, 'agent', 't2')[1].archivedAt, 't1');
  assert.throws(() => archiveNode(nodes, 'missing', 't1'), /does not exist/);
  assert.throws(() => restoreNode(nodes, 'missing'), /does not exist/);
  assert.throws(() => archiveNode(nodes, 'agent', ''), /timestamp/);
});

test('NEEDS-ME-AGENT-REQUEST: the item that stands for a node is drawn and in a project that is not muted, or a drawn alias of it', () => {
  const at = '2026-12-07T10:00:00.000Z', place = { position: { x: 0, y: 0 } };
  const nodes: GraphNode[] = [
    { id: 'loud', title: 'Loud', ...place }, { id: 'quiet', title: 'Quiet', ...place, mutedAt: at },
    { id: 'rollout', title: 'Deploy', ...place, resourceId: 'r', projectId: 'loud' },
    { id: 'agent', title: 'Validator', ...place, resourceId: 'a', projectId: 'loud', hiddenAt: at, hiddenFor: 'rollout' },
  ];
  const changed = (changes: Record<string, Partial<GraphNode>>, extra: GraphNode[] = []) => [...nodes.map(node => ({ ...node, ...changes[node.id] })), ...extra];
  assert.equal(shownFor(nodes, 'agent')?.id, 'rollout');
  assert.equal(shownFor(changed({ rollout: { projectId: 'quiet' } }), 'agent'), undefined, 'a muted project shows nothing');
  assert.equal(shownFor(changed({ agent: { hiddenAt: undefined, projectId: 'quiet' } }), 'agent'), undefined, 'nor the agent itself there');
  const alias = { id: 'rollout-2', title: 'Deploy', ...place, resourceId: 'r', projectId: 'loud' };
  assert.equal(shownFor(changed({ rollout: { belowAt: at } }, [alias]), 'agent')?.id, 'rollout-2', 'a drawn alias of the item hidden for stands in');
  assert.equal(shownFor(changed({ rollout: { projectId: 'quiet' } }, [alias]), 'agent')?.id, 'rollout-2', 'as does an alias in a project that is not muted');
  assert.equal(shownFor(changed({ rollout: { belowAt: at } }), 'agent'), undefined);
});
