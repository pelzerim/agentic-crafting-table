import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteStore } from './sqlite-store.ts';
import { Reminders } from './reminders.ts';
import type { ReminderLaunch } from './reminders.ts';
import { REMINDER_RUNS_KEPT } from '../core/reminders.ts';
import type { Reminder, ReminderDue } from '../core/reminders.ts';

// 7 October 2026 is a Wednesday; every time below is machine-local (MAP-REMINDERS-AGENT).
const at = (hours: number, minutes = 0, day = 7) => new Date(2026, 9, day, hours, minutes).getTime();
const agent = { kind: 'agent', provider: 'claude', model: 'opus', cwd: '/Users/example/notes', prompt: 'Prepare my standup notes.', projectId: 'project-1', catchUpHours: 2 } as const;
const standup: Reminder = { id: 'standup', label: 'Standup prep', enabled: true, rules: [{ days: ['mon', 'tue', 'wed', 'thu', 'fri'], time: '08:30' }], action: { ...agent } };
const review: Reminder = { id: 'review', label: 'Weekly review', enabled: true, rules: [{ days: ['wed'], time: '06:00' }], action: { ...agent, prompt: 'Write the weekly review.' } };

type Fixture = { store: SqliteStore; clock: { now: number }; open(): Reminders; launches: ReminderLaunch[]; due: ReminderDue[]; working: Set<string>; fail: { message?: string } };
async function fixture(run: (value: Fixture) => Promise<void>, launcher = true) {
  const directory = await mkdtemp(join(tmpdir(), 'craft-reminder-agents-'));
  const store = new SqliteStore(join(directory, 'workspace.sqlite')), clock = { now: at(7) }, launches: ReminderLaunch[] = [], due: ReminderDue[] = [], working = new Set<string>(), fail: { message?: string } = {}, opened: Reminders[] = [];
  const open = () => {
    const reminders = new Reminders(store, { now: () => clock.now, schedule: () => () => {}, ...(launcher ? {
      launch: async (launch: ReminderLaunch) => { launches.push(launch); if (fail.message) throw new Error(fail.message); return `node-${launches.length}`; },
      running: async (nodeId: string) => working.has(nodeId),
    } : {}) });
    reminders.on('due', event => due.push(event)); opened.push(reminders); return reminders;
  };
  try { await run({ store, clock, open, launches, due, working, fail }); }
  finally { for (const reminders of opened) await reminders.close(); store.close(); await rm(directory, { recursive: true, force: true }); }
}
const runs = (store: SqliteStore) => store.reminderRuns().map(({ reminderId, slotAt, at: time, outcome, nodeId, detail }) => ({ reminderId, slotAt, at: time, outcome, ...(nodeId ? { nodeId } : {}), ...(detail ? { detail } : {}) }));

test('the store keeps an agent action with its reminder', () => fixture(async ({ store }) => {
  store.saveReminders([standup]);
  assert.deepEqual(store.reminders(), [standup]);
}));

test('at its time an agent reminder starts one session, with no notice, and never again that day', () => fixture(async ({ store, clock, open, launches, due }) => {
  store.saveReminders([standup]);
  const reminders = open();
  clock.now = at(8, 30);
  assert.deepEqual(reminders.tick(), [], 'no notice fires');
  await reminders.settled();
  assert.deepEqual(launches, [{ reminder: standup, slotAt: at(8, 30) }]);
  assert.deepEqual(due, []);
  assert.deepEqual(runs(store), [{ reminderId: 'standup', slotAt: at(8, 30), at: at(8, 30), outcome: 'started', nodeId: 'node-1' }]);
  assert.equal(reminders.snapshot().today[0].state, 'done');
  assert.deepEqual(reminders.snapshot().runs, store.reminderRuns());
  clock.now = at(8, 31); reminders.tick();
  const restarted = open(); restarted.tick();
  await reminders.settled(); await restarted.settled();
  assert.equal(launches.length, 1, 'a later tick or a restart does not start it again');
}));

test('a slot missed while ACT was closed runs on start inside its catch-up hours; an older one is recorded as missed', () => fixture(async ({ store, clock, open, launches }) => {
  store.saveReminders([standup, review]);
  clock.now = at(8, 30) + 100 * 60_000;
  const reminders = open(); reminders.start();
  await reminders.settled();
  assert.deepEqual(launches.map(launch => launch.reminder.id), ['standup']);
  assert.deepEqual(runs(store).map(run => [run.reminderId, run.outcome]), [['standup', 'started'], ['review', 'missed']]);
  assert.deepEqual(reminders.snapshot().today.map(today => today.state), ['done', 'missed']);
}));

test('a slot whose last run still works is skipped; the next one starts beside the last run', () => fixture(async ({ store, clock, open, launches, working }) => {
  store.saveReminders([standup]);
  clock.now = at(8, 30, 6);
  const reminders = open(); reminders.tick(); await reminders.settled();
  working.add('node-1');
  clock.now = at(8, 30); reminders.tick(); await reminders.settled();
  assert.equal(launches.length, 1);
  assert.deepEqual(runs(store)[0], { reminderId: 'standup', slotAt: at(8, 30), at: at(8, 30), outcome: 'skipped', nodeId: 'node-1', detail: 'The last run is still working.' });
  working.clear();
  clock.now = at(8, 30, 8); reminders.tick(); await reminders.settled();
  assert.deepEqual(launches.at(-1), { reminder: standup, slotAt: at(8, 30, 8), lastNodeId: 'node-1' });
}));

test('a launch that fails is recorded with its reason, and a workspace without agents fails every run', async () => {
  await fixture(async ({ store, clock, open, fail }) => {
    store.saveReminders([standup]);
    fail.message = 'Claude is turned off.';
    clock.now = at(8, 30);
    const reminders = open(); reminders.tick(); await reminders.settled();
    assert.deepEqual(runs(store), [{ reminderId: 'standup', slotAt: at(8, 30), at: at(8, 30), outcome: 'failed', detail: 'Claude is turned off.' }]);
  });
  await fixture(async ({ store, clock, open }) => {
    store.saveReminders([standup]);
    clock.now = at(8, 30);
    const reminders = open(); reminders.tick(); await reminders.settled();
    assert.equal(runs(store)[0].outcome, 'failed');
    assert.match(runs(store)[0].detail ?? '', /Agents are not available/);
  }, false);
});

test(`history keeps the newest ${REMINDER_RUNS_KEPT} runs per reminder and goes with a deleted reminder`, () => fixture(async ({ store, clock }) => {
  store.saveReminders([standup, review]);
  for (let index = 0; index < REMINDER_RUNS_KEPT + 3; index++) store.writeReminderRun({ id: `run-${index}`, reminderId: 'standup', slotAt: clock.now + index, at: clock.now + index, outcome: 'missed' });
  store.writeReminderRun({ id: 'review-run', reminderId: 'review', slotAt: clock.now, at: clock.now, outcome: 'missed' });
  assert.equal(store.reminderRuns().filter(run => run.reminderId === 'standup').length, REMINDER_RUNS_KEPT);
  assert.equal(store.reminderRuns()[0].id, `run-${REMINDER_RUNS_KEPT + 2}`, 'newest first');
  store.saveReminders([review]);
  assert.deepEqual(store.reminderRuns().map(run => run.id), ['review-run']);
}));

test('0 catch-up hours starts the run on the first tick after the slot', () => fixture(async ({ store, clock, open, launches }) => {
  store.saveReminders([{ ...standup, action: { ...agent, catchUpHours: 0 } }]);
  const reminders = open();
  clock.now = at(8, 30) + 30_000; reminders.tick();
  await reminders.settled();
  assert.equal(launches.length, 1);
  assert.deepEqual(runs(store).map(run => run.outcome), ['started']);
}));

test('a notice that fired today and then gains an action is done, never snoozed into a notice or a run', () => fixture(async ({ store, clock, open, launches, due }) => {
  const { action: _action, ...plain } = standup;
  store.saveReminders([plain]);
  const reminders = open();
  clock.now = at(8, 30); reminders.tick();
  reminders.snooze('standup', 10);
  assert.equal(due.length, 1);
  reminders.save([standup]);
  assert.equal(reminders.snapshot().today[0].state, 'done');
  clock.now = at(8, 45); reminders.tick();
  await reminders.settled();
  assert.equal(due.length, 1, 'no second notice');
  assert.equal(launches.length, 0, 'the agent starts at the next slot');
}));

test('pausing the clock waits for a run that is starting, so a shutdown records it', () => fixture(async ({ store, clock, open }) => {
  store.saveReminders([standup]);
  const reminders = open();
  clock.now = at(8, 30); reminders.tick();
  await reminders.pause();
  assert.deepEqual(runs(store).map(run => run.outcome), ['started']);
}));
