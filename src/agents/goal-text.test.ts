import test from 'node:test';
import assert from 'node:assert/strict';
import { goalStatusText, goalStopNote } from './goal-text.ts';
import type { AgentGoalView } from '../resource-plugins/types.ts';

const goal: AgentGoalView = { state: 'running', text: 'Make the tests pass', check: ['npm', 'test'], iterations: 2, limits: { iterations: 30, hours: 12, repeats: 3 } };

test('a goal\'s line says where it stands and what its last check said', () => {
  assert.equal(goalStatusText(goal), 'Goal · instruction 2 of 30 · not checked yet');
  const checked = { ...goal, lastCheck: { exitCode: 1, timedOut: false, at: '2026-11-25T08:00:00.000Z', line: '3 failing' } };
  assert.equal(goalStatusText(checked), 'Goal · instruction 2 of 30 · last check exited 1: 3 failing');
  assert.equal(goalStatusText({ ...checked, state: 'paused' }), 'Goal paused while the agent asks you · last check exited 1: 3 failing');
  assert.equal(goalStatusText({ ...checked, state: 'stopped', stopReason: 'repeats', lastCheck: { ...checked.lastCheck, timedOut: true, exitCode: null } }), 'Goal stopped: no progress: the agent did no work and the check did not change · last check timed out');
  assert.equal(goalStatusText({ ...checked, state: 'met' }), 'Goal met');
  assert.equal(goalStatusText({ ...goal, state: 'paused', agentStopped: true }), 'Goal paused: the agent was stopped · resume it in Goal…');
  assert.equal(goalStopNote('hours'), 'Goal stopped: hours limit reached');
  assert.equal(goalStatusText({ ...goal, state: 'proposed' }), 'Goal proposed by the agent · accept or decline it in Goal…');
});

test('BOX-GOAL-06: a running goal on a box says it continues while the app is closed', async () => {
  const { goalStatusText } = await import('./goal-text.ts');
  const goal = { state: 'running', text: 'Tests pass', check: ['npm', 'test'], limits: { iterations: 30, hours: 12, repeats: 3 }, iterations: 2 } as never;
  assert.equal(goalStatusText(goal, { onBox: true }), 'Goal · instruction 2 of 30 · not checked yet · continues while the app is closed');
  assert.equal(goalStatusText(goal), 'Goal · instruction 2 of 30 · not checked yet');
});

test('the Goal form takes hours in quarter hours, from a quarter hour up, and says a short limit in minutes', async () => {
  const { GOAL_HOURS_INPUT, goalHoursText } = await import('./goal-text.ts');
  assert.deepEqual(GOAL_HOURS_INPUT, { min: 0.25, max: 720, step: 0.25 });
  for (const hours of [0.25, 0.5, 0.75, 1, 12]) assert.equal(Math.abs(hours / GOAL_HOURS_INPUT.step - Math.round(hours / GOAL_HOURS_INPUT.step)) < 1e-9, true, `${hours} is a valid value`);
  assert.equal(goalHoursText(0.25), '15 minutes'); assert.equal(goalHoursText(0.5), '30 minutes'); assert.equal(goalHoursText(1), '1 hour'); assert.equal(goalHoursText(12), '12 hours');
  const { readFileSync } = await import('node:fs');
  assert.match(readFileSync(new URL('../../apps/desktop/renderer/agent-goal.tsx', import.meta.url), 'utf8'), /min=\{GOAL_HOURS_INPUT\.min\} max=\{GOAL_HOURS_INPUT\.max\} step=\{GOAL_HOURS_INPUT\.step\}/);
});

test('a running goal held for the agent\'s background work says what it waits for', () => {
  const held = { state: 'running', text: 'Tests pass', check: ['npm', 'test'], limits: { iterations: 30, hours: 12, repeats: 3 }, iterations: 1, waitingFor: { since: '2026-11-26T16:37:10Z', tasks: [{ type: 'shell', label: 'sleep 60' }] } } as never;
  assert.equal(goalStatusText(held), 'Goal · instruction 1 of 30 · waiting for 1 background task of the agent: sleep 60');
  const two = { ...(held as object), waitingFor: { since: '2026-11-26T16:37:10Z', tasks: [{ type: 'shell' }, { type: 'subagent' }] } } as never;
  assert.equal(goalStatusText(two), 'Goal · instruction 1 of 30 · waiting for 2 background tasks of the agent');
});
