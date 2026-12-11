import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { REMINDER_DAYS_KEPT, REMINDER_TICK_MS, catchUpMs, changeReminder, localDate, reminderChangeSchema, reminderListSchema, reminderSlot, reminderToday } from '../core/reminders.ts';
import type { Reminder, ReminderDay, ReminderDue, ReminderRun, RemindersSnapshot } from '../core/reminders.ts';
import type { SqliteStore } from './sqlite-store.ts';

/** One run of a reminder that starts an agent: the slot it is for and the session its last run started, to sit beside. */
export interface ReminderLaunch { reminder: Reminder; slotAt: number; lastNodeId?: string }
export interface ReminderClockOptions {
  now?: () => number; schedule?: (tick: () => void, ms: number) => () => void; changed?: () => unknown;
  /** Starts the session of an agent reminder and answers its node id (MAP-REMINDERS-AGENT). */
  launch?: (launch: ReminderLaunch) => Promise<string>;
  /** Whether the session a run started still works, so the next slot waits for it. */
  running?: (nodeId: string) => Promise<boolean>;
}
const DETAIL_MAX = 300;
const interval = (tick: () => void, ms: number) => { const timer = setInterval(tick, ms); return () => clearInterval(timer); };

/** The reminders clock (MAP-REMINDERS). Day rows make firing idempotent per reminder and local
 * date across ticks and restarts; it emits `due` with a {@link ReminderDue} for each firing. */
export class Reminders extends EventEmitter<{ due: [ReminderDue] }> {
  private store: SqliteStore;
  private now: () => number;
  private schedule: (tick: () => void, ms: number) => () => void;
  private changed: () => unknown;
  private launch?: ReminderClockOptions['launch'];
  private running: (nodeId: string) => Promise<boolean>;
  private launches = new Set<Promise<void>>();
  private cancel?: () => void;
  private closed = false;
  private date?: string;
  private revision = 0;
  constructor(store: SqliteStore, options: ReminderClockOptions = {}) {
    super(); this.store = store; this.now = options.now ?? Date.now; this.schedule = options.schedule ?? interval; this.changed = options.changed ?? (() => {});
    this.launch = options.launch; this.running = options.running ?? (async () => false);
  }
  snapshot(): RemindersSnapshot {
    const now = this.now(), list = this.store.reminders(), days = new Map(this.store.reminderDays(localDate(now)).map(day => [day.reminderId, day]));
    return { list, today: list.map(reminder => reminderToday(reminder, now, days.get(reminder.id))), revision: this.revision, runs: this.store.reminderRuns() };
  }
  /** Saves the whole list. A reminder new, re-enabled or re-timed after its time today is missed, never fired late. */
  save(input: unknown) {
    const list = reminderListSchema.parse(input), now = this.now(), date = localDate(now);
    const before = new Map(this.store.reminders().map(reminder => [reminder.id, reminder])), days = new Map(this.store.reminderDays(date).map(day => [day.reminderId, day]));
    this.store.saveReminders(list);
    for (const reminder of list) {
      const slot = reminderSlot(reminder, now), old = before.get(reminder.id), day = days.get(reminder.id);
      // A notice that fired today and then gains an action is done: the agent starts at the next slot, never from a notice.
      if (reminder.action && !old?.action && day?.firedAt !== undefined && day.doneAt === undefined) { this.store.writeReminderDay({ ...day, doneAt: now, snoozedUntil: undefined }); continue; }
      if (old?.enabled && reminder.enabled && reminderSlot(old, now)?.time === slot?.time) continue;
      if (day?.firedAt !== undefined || day?.doneAt !== undefined) continue;
      if (day) this.store.deleteReminderDay(reminder.id, date);
      if (reminder.enabled && slot && slot.dueAt <= now) this.store.writeReminderDay({ reminderId: reminder.id, date, dueAt: slot.dueAt });
    }
    this.revision++;
    return this.snapshot();
  }
  /** Adds or switches one reminder at the newest list, so an edit saved meanwhile is kept. */
  change(input: unknown) {
    return this.save(changeReminder(this.store.reminders(), reminderChangeSchema.parse(input).change));
  }
  done(id: string) {
    const { day, now } = this.today(id);
    this.store.writeReminderDay({ ...day, doneAt: now, snoozedUntil: undefined });
    this.revision++;
    return this.snapshot();
  }
  snooze(id: string, minutes: number) {
    const { reminder, day, now } = this.today(id), state = reminderToday(reminder, now, this.store.reminderDays(day.date).find(row => row.reminderId === id)).state;
    if (state !== 'due' && state !== 'snoozed') throw new Error('This reminder is not due.');
    this.store.writeReminderDay({ ...day, firedAt: day.firedAt ?? now, snoozedUntil: now + minutes * 60_000 });
    this.revision++;
    return this.snapshot();
  }
  private today(id: string) {
    const now = this.now(), reminder = this.store.reminders().find(reminder => reminder.id === id);
    if (!reminder) throw new Error('This reminder no longer exists.');
    const slot = reminderSlot(reminder, now), date = localDate(now);
    if (!slot) throw new Error('This reminder is not set for today.');
    const day: ReminderDay = this.store.reminderDays(date).find(day => day.reminderId === id) ?? { reminderId: id, date, dueAt: slot.dueAt };
    return { reminder, day, now };
  }
  /** Fires every enabled reminder whose time (or snooze) has passed today and records a missed one. */
  tick(): ReminderDue[] {
    const now = this.now(), date = localDate(now), fired: ReminderDue[] = [];
    let changed = this.date !== undefined && this.date !== date;
    if (this.date !== date) { this.date = date; this.store.pruneReminderDays(localDate(now - REMINDER_DAYS_KEPT * 86_400_000)); }
    const days = new Map(this.store.reminderDays(date).map(day => [day.reminderId, day]));
    for (const reminder of this.store.reminders()) {
      const slot = reminder.enabled ? reminderSlot(reminder, now) : undefined, day = days.get(reminder.id);
      if (!slot) continue;
      let next: ReminderDay | undefined;
      if (!day) {
        if (now < slot.dueAt) continue;
        if (now - slot.dueAt >= catchUpMs(reminder)) {
          this.store.writeReminderDay({ reminderId: reminder.id, date, dueAt: slot.dueAt }); changed = true;
          if (reminder.action) this.record(reminder.id, slot.dueAt, 'missed');
          continue;
        }
        // An agent reminder is done once its run starts: the session on the map is what asks for attention, not a notice.
        if (reminder.action) { this.store.writeReminderDay({ reminderId: reminder.id, date, dueAt: slot.dueAt, firedAt: now, doneAt: now }); changed = true; this.run(reminder, slot.dueAt); continue; }
        next = { reminderId: reminder.id, date, dueAt: slot.dueAt, firedAt: now };
      } else if (!reminder.action && day.firedAt !== undefined && day.doneAt === undefined && day.snoozedUntil !== undefined && now >= day.snoozedUntil) next = { ...day, firedAt: now, snoozedUntil: undefined };
      if (!next) continue;
      this.store.writeReminderDay(next); fired.push({ reminder, day: next });
    }
    if (!changed && !fired.length) return fired;
    this.revision++;
    for (const event of fired) this.emit('due', event);
    void Promise.resolve(this.changed()).catch(() => {});
    return fired;
  }
  /** Starts the run of one slot in the background and records how it went. */
  private run(reminder: Reminder, slotAt: number) {
    const pending = (async () => {
      const last = this.store.reminderRuns().find(run => run.reminderId === reminder.id && run.outcome === 'started' && run.nodeId);
      if (last?.nodeId && await this.running(last.nodeId).catch(() => false)) { this.record(reminder.id, slotAt, 'skipped', last.nodeId, 'The last run is still working.'); return; }
      try {
        if (!this.launch) throw new Error('Agents are not available in this workspace.');
        this.record(reminder.id, slotAt, 'started', await this.launch({ reminder, slotAt, ...(last?.nodeId ? { lastNodeId: last.nodeId } : {}) }));
      } catch (error) { this.record(reminder.id, slotAt, 'failed', undefined, String((error as Error)?.message ?? error)); }
    })().catch(() => { /* A closing store; the day row keeps the slot from running twice. */ }).finally(() => {
      this.launches.delete(pending);
      this.revision++; void Promise.resolve(this.changed()).catch(() => {});
    });
    this.launches.add(pending);
  }
  private record(reminderId: string, slotAt: number, outcome: ReminderRun['outcome'], nodeId?: string, detail?: string) {
    const text = detail?.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, DETAIL_MAX);
    this.store.writeReminderRun({ id: randomUUID(), reminderId, slotAt, at: this.now(), outcome, ...(nodeId ? { nodeId } : {}), ...(text ? { detail: text } : {}) });
  }
  /** Resolves once every run started so far is recorded. */
  async settled() { while (this.launches.size) await Promise.all([...this.launches]); }
  start() {
    if (this.closed || this.cancel) return;
    this.cancel = this.schedule(() => this.safeTick(), REMINDER_TICK_MS);
    this.safeTick();
  }
  private safeTick() { try { this.tick(); } catch { /* A closing store; the next tick tries again. */ } }
  /** Stops the clock and waits for runs already starting, so a shutdown never cuts one off half-started. */
  async pause() { this.cancel?.(); this.cancel = undefined; await this.settled(); }
  async close() { this.closed = true; await this.pause(); await this.settled(); }
}
