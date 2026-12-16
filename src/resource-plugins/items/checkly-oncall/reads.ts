import type { OncallAlertGroup, OncallClient, OncallIncident, OncallMe, OncallScheduleNow } from '../../../../packages/provider-runtime/checkly-oncall.ts';

export type OncallList = 'me' | 'onCalls' | 'groups' | 'incidents' | 'incidentGroups';
/** A list whose last read failed: it holds its last good copy, read at `readAt`. */
export interface PausedList { list: OncallList; error: string; readAt: number }
/** The four lists of one connection, each taken only whole and each on its own (ONCALL-READ-01). `meError` is the sentence of
 * a shift read the key may not make; `featureOff` the sentence of an account without the feature, where nothing else can be
 * read; `paused` the lists that kept their last good copy. */
export interface OncallLists {
  readAt: number;
  me?: OncallMe; meError?: string; featureOff?: string;
  onCalls: OncallScheduleNow[]; groups: OncallAlertGroup[]; incidents: OncallIncident[];
  /** Alert group ids of each open incident. */
  incidentGroups: Record<string, string[]>;
  paused?: PausedList[];
}
export const LIST_AGE_MS = 60_000;

/** One shared read per connection: every card of the connection takes its snapshot from it, and nobody repeats a list read
 * younger than a minute. Writes put their answer in, so the next card read shows it without a new read. */
export class OncallReads {
  private cache = new Map<string, OncallLists>();
  private reading = new Map<string, Promise<OncallLists>>();
  private nextShifts = new Map<string, string>();
  private shiftReadAt = new Map<string, number>();
  private client: (connectionId: string, signal: AbortSignal) => Promise<OncallClient>;
  private now: () => number;
  constructor(client: (connectionId: string, signal: AbortSignal) => Promise<OncallClient>, now = Date.now) { this.client = client; this.now = now; }

  /** The lists, read again only when the saved ones are older than `maxAgeMs`. */
  async lists(connectionId: string, signal: AbortSignal, maxAgeMs = LIST_AGE_MS): Promise<OncallLists> {
    const saved = this.cache.get(connectionId);
    if (saved && this.now() - saved.readAt < maxAgeMs) return saved;
    const running = this.reading.get(connectionId);
    if (running) return running;
    const read = this.read(connectionId, signal).then(lists => { this.cache.set(connectionId, lists); return lists; }).finally(() => this.reading.delete(connectionId));
    this.reading.set(connectionId, read);
    return read;
  }
  /** The On-call item of the connection read its lists; while it keeps doing so, its cards take theirs from the same read. */
  readForShift(connectionId: string, signal: AbortSignal) { this.shiftReadAt.set(connectionId, this.now()); return this.lists(connectionId, signal); }
  /** Whether an On-call item of the connection read in the last two minutes; without one, a card reads only itself (ONCALL-SHIFT-01). */
  followsShift(connectionId: string) { return this.now() - (this.shiftReadAt.get(connectionId) ?? Number.NEGATIVE_INFINITY) < 2 * LIST_AGE_MS; }
  /** The last whole read, without reading. */
  peek(connectionId: string) { return this.cache.get(connectionId); }
  private async read(connectionId: string, signal: AbortSignal): Promise<OncallLists> {
    const client = await this.client(connectionId, signal), readAt = this.now(), last = this.cache.get(connectionId);
    const paused: PausedList[] = [], failures: unknown[] = [];
    /** One list on its own: a failure keeps the last good copy, or fails the read when there is none. A rate limit fails the read. */
    const keep = async <T>(list: OncallList, read: () => Promise<T>, copy: T | undefined): Promise<T> => {
      try { return await read(); }
      catch (error) {
        if ((error as { retryAt?: number }).retryAt !== undefined || copy === undefined) throw error;
        failures.push(error);
        paused.push({ list, error: (error as Error).message, readAt: last?.paused?.find(entry => entry.list === list)?.readAt ?? last!.readAt });
        return copy;
      }
    };
    let me: OncallMe | undefined, meError: string | undefined;
    try { me = await keep('me', () => client.me(signal), last?.me); }
    catch (error) {
      const code = (error as { code?: string }).code;
      if (code === 'ONCALL_FEATURE_OFF') return { readAt, featureOff: (error as Error).message, onCalls: [], groups: [], incidents: [], incidentGroups: {} };
      if (code !== 'ONCALL_NO_PERSON') throw error;
      meError = (error as Error).message;
    }
    const [onCalls, groups, incidents] = await Promise.all([
      keep('onCalls', () => client.onCalls(signal), last?.onCalls), keep('groups', () => client.openAlertGroups(signal), last?.groups), keep('incidents', () => client.openIncidents(signal), last?.incidents)]);
    const groupsOf = await Promise.all(incidents.map(async incident => {
      const ids = await keep('incidentGroups', async () => (await client.incidentAlertGroups(incident.id, signal)).map(entry => entry.alertGroupId), last?.incidentGroups[incident.id]);
      return [incident.id, ids] as const;
    }));
    // Nothing read at all is a failed read, not a minute of old copies.
    const failed = new Set(paused.map(entry => entry.list));
    if ((failed.has('me') || meError !== undefined) && failed.has('onCalls') && failed.has('groups') && failed.has('incidents')) throw failures[0];
    const pausedOnce = paused.filter((entry, index) => paused.findIndex(other => other.list === entry.list) === index);
    return { readAt, ...(me ? { me } : {}), ...(meError ? { meError } : {}), onCalls, groups, incidents, incidentGroups: Object.fromEntries(groupsOf), ...(pausedOnce.length ? { paused: pausedOnce } : {}) };
  }
  /** A write's answer replaces the group in the saved lists, or leaves them when it is no longer open. */
  putGroup(connectionId: string, group: OncallAlertGroup) {
    const saved = this.cache.get(connectionId);
    if (!saved) return;
    const groups = saved.groups.filter(entry => entry.id !== group.id);
    this.cache.set(connectionId, { ...saved, groups: group.state === 'FIRING' || group.state === 'ACKNOWLEDGED' ? [...groups, group] : groups });
  }
  /** After a refused write the next card read asks the provider again. */
  forget(connectionId: string) { this.cache.delete(connectionId); }
  /** The start of my next shift, once the shift view read it (ONCALL-SHIFT-04). */
  rememberNextShift(connectionId: string, startsAt: string | undefined) { if (startsAt) this.nextShifts.set(connectionId, startsAt); else this.nextShifts.delete(connectionId); }
  nextShift(connectionId: string) { return this.nextShifts.get(connectionId); }
}

/** ONCALL-SHIFT-04: my user is the one on-call entry whose schedule and rotation equal one of my current assignments. */
export function whoIsMe(me: OncallMe | undefined, onCalls: readonly OncallScheduleNow[]): string | undefined {
  if (!me?.onCall) return undefined;
  const entries = me.currentAssignments.flatMap(assignment => onCalls.filter(entry => entry.schedule.id === assignment.schedule.id)
    .flatMap(entry => entry.onCall.filter(person => person.rotation.id === assignment.rotation.id)));
  const users = new Set(entries.map(entry => entry.user.id));
  return users.size === 1 ? entries[0].user.id : undefined;
}
