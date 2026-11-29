import type { MachineActivity } from '../session-runtime/protocol.ts';

/** A supervisor that does not answer this long counts as idle (BOX-COST-01). */
export const NOT_ANSWERING_MS = 15 * 60_000;
export const DEFAULT_IDLE_MINUTES = 60;

export interface IdleInput {
  now: number;
  idleMinutes: number;
  /** The supervisor's answer, or undefined when it did not answer. */
  activity?: MachineActivity;
  /** Since when the supervisor has not answered, as the previous check saw it, and when that check ran. */
  unansweredSince?: number;
  previousCheckAt?: number;
  /** When the machine last booted: a silence noted before it belongs to its last run. */
  bootedAt?: number;
}
/** A previous check older than this does not continue a silence. */
const CONTINUE_WITHIN_MS = 10 * 60_000;
export interface IdleDecision { shutdown: boolean; reason: string; unansweredSince?: number }

/** Whether the box shuts down now: idle when no session had input or output for the idle time, no goal runs and no client
 * is attached, or when its supervisor has not answered for fifteen minutes. */
export function idleDecision(input: IdleInput): IdleDecision {
  if (!input.activity) {
    const continues = input.unansweredSince !== undefined && (input.previousCheckAt === undefined || (input.now - input.previousCheckAt <= CONTINUE_WITHIN_MS && (input.bootedAt === undefined || input.previousCheckAt >= input.bootedAt)));
    const since = continues ? input.unansweredSince! : input.now, silent = input.now - since;
    return silent >= NOT_ANSWERING_MS ? { shutdown: true, reason: `the supervisor has not answered for ${Math.round(silent / 60_000)} minutes`, unansweredSince: since }
      : { shutdown: false, reason: 'the supervisor does not answer yet', unansweredSince: since };
  }
  const { activity } = input;
  if (activity.goalRunning) return { shutdown: false, reason: 'a goal is running' };
  if (activity.clientsAttached) return { shutdown: false, reason: 'a client is attached' };
  const quiet = input.now - Date.parse(activity.lastActivityAt), limit = input.idleMinutes * 60_000;
  return quiet >= limit ? { shutdown: true, reason: `no input or output for ${Math.round(quiet / 60_000)} minutes` }
    : { shutdown: false, reason: `idle for ${Math.round(quiet / 60_000)} of ${input.idleMinutes} minutes` };
}

/** The idle time in the box's file: whole minutes from 1 to a week; anything else is the default. */
export function idleMinutesFrom(text: string | undefined) {
  const value = Number(text?.trim());
  return Number.isInteger(value) && value >= 1 && value <= 7 * 24 * 60 ? value : DEFAULT_IDLE_MINUTES;
}
