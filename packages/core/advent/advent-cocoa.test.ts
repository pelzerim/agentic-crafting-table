import test from 'node:test';
import assert from 'node:assert/strict';
import { COCOA_REMINDER_ID, cocoaKeeperWrite, cocoaOptions, cocoaPlan, cocoaReminder } from './advent-cocoa.ts';
import { changeReminder, reminderListSchema } from '../reminders.ts';
import type { Reminder } from '../reminders.ts';

const other: Reminder = { id: 'water', label: 'Water the plant', enabled: true, rules: [{ days: ['mon'], time: '16:00' }] };

test('the cocoa break is an ordinary reminder every day at 12:00 that the reminder rules accept', () => {
  assert.deepEqual(cocoaReminder(), { id: COCOA_REMINDER_ID, label: 'Cocoa break', enabled: true, rules: [{ days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], time: '12:00' }] });
  assert.equal(reminderListSchema.safeParse([other, cocoaReminder()]).success, true);
});

test('in effect for the first time this season, it is added after the others and the season is noted', () => {
  assert.deepEqual(cocoaPlan({ list: [other], options: {}, inEffect: true, season: '2026' }), { reminder: { add: cocoaReminder() }, options: { added: '2026' } });
  const kept = { ...cocoaReminder(), label: 'Hot chocolate' };
  assert.deepEqual(cocoaPlan({ list: [kept], options: {}, inEffect: true, season: '2026' }), { options: { added: '2026' } }, 'one already there is kept as it is');
});

test('deleted or switched off by the person, it stays so while the gift is in effect', () => {
  assert.deepEqual(cocoaPlan({ list: [other], options: { added: '2026' }, inEffect: true, season: '2026' }), {});
  const off = { ...cocoaReminder(), enabled: false };
  assert.deepEqual(cocoaPlan({ list: [off], options: { added: '2026' }, inEffect: true, season: '2026' }), {});
  assert.deepEqual(cocoaPlan({ list: [other], options: { added: '2025' }, inEffect: true, season: '2026' }), { reminder: { add: cocoaReminder() }, options: { added: '2026' } }, 'a new season adds it again');
});

test('out of effect it is paused, not deleted, and in effect again it comes back as it was, each a change of one reminder', () => {
  const edited = { ...cocoaReminder(), rules: [{ days: ['mon', 'tue', 'wed', 'thu', 'fri'] as Reminder['rules'][number]['days'], time: '15:30' }] };
  const paused = cocoaPlan({ list: [other, edited], options: { added: '2026' }, inEffect: false, season: undefined });
  assert.deepEqual(paused, { reminder: { id: COCOA_REMINDER_ID, enabled: false }, options: { added: '2026', paused: true } });
  const list = changeReminder([other, edited], paused.reminder!);
  assert.deepEqual(list, [other, { ...edited, enabled: false }], 'only its switch changes');
  assert.deepEqual(cocoaPlan({ list, options: paused.options!, inEffect: false, season: undefined }), {}, 'once paused nothing more happens');
  assert.deepEqual(cocoaPlan({ list, options: paused.options!, inEffect: true, season: '2026' }), { reminder: { id: COCOA_REMINDER_ID, enabled: true }, options: { added: '2026' } });
  assert.deepEqual(changeReminder(list, { id: COCOA_REMINDER_ID, enabled: true }), [other, edited]);
  assert.deepEqual(cocoaPlan({ list: [other], options: {}, inEffect: false, season: '2026' }), {}, 'nothing to pause before it was added');
  assert.deepEqual(cocoaPlan({ list: [other], options: { added: '2026', paused: true }, inEffect: true, season: '2026' }), { options: { added: '2026' } }, 'deleted while paused: it stays deleted');
});

test('the saved link to the gift is read back safely', () => {
  assert.deepEqual(cocoaOptions({ added: '2026', paused: true }), { added: '2026', paused: true });
  assert.deepEqual(cocoaOptions({ added: 2026, paused: 'yes' }), {});
  assert.deepEqual(cocoaOptions(undefined), {});
});

test('while Settings is open the keeper writes nothing, so the dialog’s save never meets a revision it did not read; once it closes the same change is made', () => {
  const due = { list: [other], options: {}, inEffect: true, season: '2026' };
  assert.deepEqual(cocoaKeeperWrite({ ...due, settingsOpen: true }), undefined);
  assert.deepEqual(cocoaKeeperWrite({ ...due, settingsOpen: false }), cocoaPlan(due));
  assert.deepEqual(cocoaKeeperWrite({ list: [other, { ...cocoaReminder(), enabled: true }], options: { added: '2026' }, inEffect: false, season: undefined, settingsOpen: true }), undefined, 'not even a pause');
  assert.equal(cocoaKeeperWrite({ list: [other], options: { added: '2026' }, inEffect: true, season: '2026', settingsOpen: false }), undefined, 'nothing to change');
});

test('out of effect the plan follows the reminder’s real state: one still on is switched off, even when its pause was noted before a failed change', () => {
  const on = { ...cocoaReminder(), enabled: true };
  assert.deepEqual(cocoaPlan({ list: [other, on], options: { added: '2026', paused: true }, inEffect: false, season: undefined }), { reminder: { id: COCOA_REMINDER_ID, enabled: false } }, 'the note stays; the switch is made again');
  assert.deepEqual(cocoaPlan({ list: [other, { ...on, enabled: false }], options: { added: '2026', paused: true }, inEffect: false, season: undefined }), {}, 'already off: nothing');
  assert.deepEqual(cocoaPlan({ list: [other], options: { added: '2026', paused: true }, inEffect: false, season: undefined }), {}, 'deleted: nothing');
});
