import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyState } from '../core/control.ts';
import type { WorkspaceState } from '../core/control.ts';
import { reminderLaunchRequest } from './reminder-launch.ts';
import type { Reminder } from '../core/reminders.ts';

const standup: Reminder = { id: 'standup', label: 'Standup prep', enabled: true, rules: [{ days: ['mon'], time: '08:30' }],
  action: { kind: 'agent', provider: 'claude', model: 'opus', cwd: '/Users/example/notes', prompt: 'Prepare my standup notes.', projectId: 'project-1', catchUpHours: 2 } };
const ids = () => { let next = 0; return () => `00000000-0000-4000-8000-00000000000${next++}`; };
type Node = WorkspaceState['nodes'][number];
const node = (fields: Partial<Node> & Pick<Node, 'id'>): Node => ({ title: 'Run', position: { x: 0, y: 0 }, summary: '', activity: 'idle', attention: 'none', ...fields });
const state = (extra: (Partial<Node> & Pick<Node, 'id'>)[] = []): WorkspaceState => ({ ...emptyState(), nodes: [node({ id: 'project-1', title: 'Notes', position: { x: 100, y: 200 } }), ...extra.map(node)] });

test('a reminder starts the same agent session the start form does, in its project, with its prompt and no box', () => {
  assert.deepEqual(reminderLaunchRequest(state(), { reminder: standup, slotAt: 0 }, ids()), {
    requestId: '00000000-0000-4000-8000-000000000000', nodeId: '00000000-0000-4000-8000-000000000001', resourceId: '00000000-0000-4000-8000-000000000002',
    pluginId: 'agent.session', title: 'Standup prep', projectId: 'project-1', position: { x: 140, y: 240 },
    data: { provider: 'claude', model: 'opus', cwd: '/Users/example/notes', task: 'Prepare my standup notes.' },
  });
});

test('a run lands beside the last run of its reminder while that is on the map in the same project', () => {
  const lastRun = { id: 'run-1', resourceId: 'r', projectId: 'project-1', position: { x: 500, y: 600 } };
  assert.deepEqual(reminderLaunchRequest(state([lastRun]), { reminder: standup, slotAt: 0, lastNodeId: 'run-1' }).position, { x: 540, y: 640 });
  assert.deepEqual(reminderLaunchRequest(state([{ ...lastRun, archivedAt: '2026-10-07T08:00:00.000Z' }]), { reminder: standup, slotAt: 0, lastNodeId: 'run-1' }).position, { x: 140, y: 240 }, 'an archived run is passed over');
  assert.deepEqual(reminderLaunchRequest(state([{ ...lastRun, projectId: 'other' }]), { reminder: standup, slotAt: 0, lastNodeId: 'run-1' }).position, { x: 140, y: 240 }, 'so is one in another project');
});

test('a reminder whose project is gone or archived does not start; one without a project starts outside projects', () => {
  assert.throws(() => reminderLaunchRequest({ ...emptyState() }, { reminder: standup, slotAt: 0 }), /no longer on the map/);
  const archived = { ...emptyState(), nodes: [node({ id: 'project-1', archivedAt: '2026-10-07T08:00:00.000Z' })] };
  assert.throws(() => reminderLaunchRequest(archived, { reminder: standup, slotAt: 0 }), /no longer on the map/);
  const { projectId: _, ...noProject } = standup.action!;
  const request = reminderLaunchRequest(emptyState(), { reminder: { ...standup, action: noProject }, slotAt: 0 });
  assert.equal(request.projectId, undefined);
  assert.throws(() => reminderLaunchRequest(emptyState(), { reminder: { ...standup, action: undefined }, slotAt: 0 }), /does not start an agent/);
});
