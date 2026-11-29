import { WEEKDAYS } from '../reminders.ts';
import type { Reminder, ReminderChange } from '../reminders.ts';

/** Day 14, Cocoa break: an ordinary reminder every day at 12:00. Its id ties it to the gift; `advent.giftOptions['cocoa-break']`
 * keeps `added`, the season (year of its December) it was added in, and `paused` while the gift has paused it. */
export const COCOA_REMINDER_ID = 'advent:cocoa-break';
export type CocoaOptions = { added?: string; paused?: true };

export const cocoaReminder = (): Reminder => ({ id: COCOA_REMINDER_ID, label: 'Cocoa break', enabled: true, rules: [{ days: [...WEEKDAYS], time: '12:00' }] });
export function cocoaOptions(raw: unknown): CocoaOptions {
  const saved = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  return { ...(typeof saved.added === 'string' && /^\d{4}$/.test(saved.added) ? { added: saved.added } : {}), ...(saved.paused === true ? { paused: true as const } : {}) };
}

/** What to change so the reminder follows the gift (ADVENT-G4), as one reminder change made at the newest list: in effect,
 * it is added once a season and a paused one is switched on again; out of effect, one that is on is paused (switched off),
 * never deleted, read from the reminder itself each time, so a pause whose change failed is made again. What the person
 * deleted, edited or switched off while the gift is in effect stays as they left it. */
export function cocoaPlan({ list, options, inEffect, season }: { list: readonly Reminder[]; options: CocoaOptions; inEffect: boolean; season: string | undefined }): { reminder?: ReminderChange; options?: CocoaOptions } {
  const existing = list.find(reminder => reminder.id === COCOA_REMINDER_ID);
  if (inEffect && season) {
    const add = options.added !== season && !existing, wake = options.paused && existing && !existing.enabled;
    const reminder: ReminderChange | undefined = add ? { add: cocoaReminder() } : wake ? { id: COCOA_REMINDER_ID, enabled: true } : undefined;
    return { ...(reminder ? { reminder } : {}), ...(options.added !== season || options.paused ? { options: { added: season } } : {}) };
  }
  if (existing?.enabled) return { reminder: { id: COCOA_REMINDER_ID, enabled: false }, ...(options.paused ? {} : { options: { ...options, paused: true } }) };
  return {};
}
/** What the keeper writes now: nothing while Settings is open (ADVENT-G9), otherwise the plan, when it changes anything. */
export function cocoaKeeperWrite({ settingsOpen, ...state }: Parameters<typeof cocoaPlan>[0] & { settingsOpen: boolean }): ReturnType<typeof cocoaPlan> | undefined {
  if (settingsOpen) return undefined;
  const plan = cocoaPlan(state);
  return plan.reminder || plan.options ? plan : undefined;
}
