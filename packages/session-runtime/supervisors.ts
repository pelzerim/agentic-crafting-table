import { setTimeout as delay } from 'node:timers/promises';
import type { SupervisorConnection } from './client.ts';

/** The supervisor on this computer; every session that names no other supervisor belongs to it. */
export const LOCAL_SUPERVISOR = 'local';
/** Methods whose answer is a list of sessions; each supervisor answers for its own. */
const SESSION_LISTS = new Set(['sessions.list', 'sessions.managed']);
type Notification = { event: string; data: unknown };
/** Finds the supervisor of a session the router has not seen, from wherever its launch was saved; undefined when it
 * cannot say and the session may be taken as local, a thrown error when the call must fail instead. */
export type SavedSupervisorOf = (sessionId: string) => string | undefined | Promise<string | undefined>;

/**
 * One connection per supervisor, keyed by supervisor id, with `local` always present. A call that names a session
 * goes to the supervisor that session belongs to; a list of sessions is every connected supervisor's list, the local
 * one first; any other call goes to the local supervisor. It answers the same calls as one `SupervisorConnection`.
 */
export class SupervisorRouter {
  readonly local: SupervisorConnection;
  private connections = new Map<string, SupervisorConnection>();
  private sessionSupervisors = new Map<string, string>();
  private lookups = new Map<string, Promise<string>>();
  private savedSupervisorOf?: SavedSupervisorOf;
  private notified = new Set<(notification: Notification) => void>();
  private connected = new Set<(supervisorId: string) => void>();
  private detachListeners = new Map<string, (() => void)[]>();
  /** How long a session list waits for each other supervisor before leaving its sessions out. */
  private remoteListMs: number;
  constructor(local: SupervisorConnection, savedSupervisorOf?: SavedSupervisorOf, options: { remoteListMs?: number } = {}) {
    this.local = local; this.savedSupervisorOf = savedSupervisorOf; this.remoteListMs = options.remoteListMs ?? 3000;
    this.listen(LOCAL_SUPERVISOR, local);
  }
  add(supervisorId: string, connection: SupervisorConnection) {
    if (this.connections.has(supervisorId)) throw new Error(`Supervisor ${supervisorId} is already registered`);
    this.listen(supervisorId, connection);
  }
  /** Closes the connection of a supervisor other than the local one. Its sessions stay bound to it. */
  remove(supervisorId: string) {
    if (supervisorId === LOCAL_SUPERVISOR) throw new Error('The local supervisor cannot be removed');
    const connection = this.connections.get(supervisorId);
    if (!connection) return;
    for (const detach of this.detachListeners.get(supervisorId) ?? []) detach();
    this.detachListeners.delete(supervisorId); this.connections.delete(supervisorId);
    connection.close();
  }
  supervisorIds() { return [...this.connections.keys()]; }
  connection(supervisorId: string) { return this.connections.get(supervisorId); }
  bind(sessionId: string, supervisorId: string) { this.sessionSupervisors.set(sessionId, supervisorId); }
  async supervisorOf(sessionId: string): Promise<string> {
    const bound = this.sessionSupervisors.get(sessionId);
    if (bound) return bound;
    // With only the local supervisor there is nowhere else a session could be.
    if (this.connections.size === 1 && !this.savedSupervisorOf) return LOCAL_SUPERVISOR;
    // Calls made while a session is looked up share the lookup, so they reach its supervisor in the order they were made.
    let lookup = this.lookups.get(sessionId);
    if (!lookup) {
      lookup = (async () => {
        // An answer is kept; without one the session is local for this call and is asked about again on the next.
        const supervisorId = await this.savedSupervisorOf?.(sessionId);
        if (!supervisorId) return LOCAL_SUPERVISOR;
        this.sessionSupervisors.set(sessionId, supervisorId);
        return supervisorId;
      })().finally(() => { this.lookups.delete(sessionId); });
      this.lookups.set(sessionId, lookup);
    }
    return lookup;
  }
  async call<T = unknown>(method: string, input?: unknown): Promise<T> {
    if (SESSION_LISTS.has(method)) return this.listSessions(method, input) as Promise<T>;
    const sessionId = (input as { sessionId?: unknown } | undefined)?.sessionId;
    if (typeof sessionId !== 'string') return this.local.call<T>(method, input);
    const supervisorId = await this.supervisorOf(sessionId), connection = this.connections.get(supervisorId);
    if (!connection) {
      // The binding is dropped with the connection, so the next call asks where the session runs again.
      if (this.savedSupervisorOf) this.sessionSupervisors.delete(sessionId);
      throw Object.assign(new Error(`The machine this session runs on is not connected (${supervisorId})`), { code: 'SUPERVISOR_NOT_CONNECTED' });
    }
    return connection.call<T>(method, input);
  }
  /** Events (`{ event, data }`) from every supervisor's live connection. */
  onNotification(listener: (notification: Notification) => void) { this.notified.add(listener); return () => { this.notified.delete(listener); }; }
  /** Fires with the supervisor's id after its connection is (re)established; its subscriptions do not survive a reconnect. */
  onConnect(listener: (supervisorId: string) => void) { this.connected.add(listener); return () => { this.connected.delete(listener); }; }
  close() {
    for (const supervisorId of this.connections.keys()) for (const detach of this.detachListeners.get(supervisorId) ?? []) detach();
    for (const connection of this.connections.values()) connection.close();
    this.detachListeners.clear(); this.connections.clear();
  }
  private listen(supervisorId: string, connection: SupervisorConnection) {
    this.connections.set(supervisorId, connection);
    this.detachListeners.set(supervisorId, [
      connection.onNotification(notification => { for (const listener of this.notified) listener(notification); }),
      connection.onConnect(() => { for (const listener of this.connected) listener(supervisorId); }),
    ]);
  }
  private async listSessions(method: string, input: unknown) {
    // Every supervisor is asked at once; an unreachable or silent other one leaves its sessions out after a short wait.
    const remotes = [...this.connections].filter(([supervisorId]) => supervisorId !== LOCAL_SUPERVISOR);
    // One supervisor failing never fails the others' sessions: the local one fails the list only when it is the only one.
    const [mine, ...answers] = await Promise.all([this.local.call<{ id: string }[]>(method, input).then(value => ({ value }), (error: unknown) => ({ error })),
      ...remotes.map(([, connection]) => Promise.race([connection.call<{ id: string }[]>(method, input), delay(this.remoteListMs, [], { ref: false })]).catch(() => []))]);
    if ('error' in mine) {
      if (!remotes.length) throw mine.error;
      process.stderr.write(`The local supervisor did not answer ${method}; its sessions are left out: ${(mine.error as Error).message}\n`);
    }
    const sessions = 'value' in mine ? [...mine.value] : [], listed = new Set(sessions.map(session => session.id));
    remotes.forEach(([supervisorId], index) => {
      for (const session of answers[index]) {
        // A session id another supervisor already answered for, or one bound elsewhere, is not this supervisor's to claim.
        const bound = this.sessionSupervisors.get(session.id);
        if (listed.has(session.id) || (bound && bound !== supervisorId)) continue;
        listed.add(session.id); this.bind(session.id, supervisorId); sessions.push(session);
      }
    });
    return sessions;
  }
}
