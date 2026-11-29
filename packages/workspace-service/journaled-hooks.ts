import type { SupervisorConnection } from '../session-runtime/client.ts';
import type { HookReply, JournaledHook } from '../session-runtime/journal.ts';
import { REPLIED_HOOKS } from '../session-runtime/protocol.ts';

type Connection = Pick<SupervisorConnection, 'call' | 'onNotification' | 'onConnect' | 'close'>;
export interface JournaledHookReaderOptions {
  /** How often the reader reads even without being told, which also reconnects a dropped connection. */
  pollMs?: number;
  /** Told when the handler fails on an event; the reader goes on with the next one. */
  failed?: (error: unknown) => void;
  /** Told once per range of events the supervisor dropped unread to stay bounded: sequences `after` (exclusive) to `through`. */
  gap?: (range: { after: number; through: number }) => void;
}

/**
 * Feeds the hook events a supervisor journaled to the handler local hooks reach directly. Events are read from the
 * supervisor's acknowledged sequence and acknowledged one by one after they are handled, so they are handled in order
 * and at least once across dropped connections: once, unless the workspace service stops, or holding the event's reply
 * fails, between handling and acknowledging it. What the handler answers a prompt hook is held on the supervisor for the
 * session's next prompt hook, because the hook that caused it has already returned to its CLI.
 */
export class JournaledHookReader {
  private connection: Connection;
  private handle: (event: Record<string, unknown>, entry: JournaledHook) => Promise<unknown>;
  private pollMs: number;
  private failed?: (error: unknown) => void;
  private gap?: (range: { after: number; through: number }) => void;
  /** The highest dropped sequence already reported. */
  private gapReportedThrough = 0;
  /** Every event up to this sequence was handled by this reader, even if its acknowledgement was lost. */
  private handledThrough = 0;
  /** The journal those sequences belong to; a recreated journal numbers its events from the start again. */
  private journalId?: string;
  private draining?: Promise<void>;
  private readAgain = false;
  private stopped = false;
  private timer?: ReturnType<typeof setInterval>;
  private detachListeners: (() => void)[] = [];
  constructor(connection: Connection, handle: (event: Record<string, unknown>, entry: JournaledHook) => Promise<unknown>, options: JournaledHookReaderOptions = {}) {
    this.connection = connection; this.handle = handle; this.pollMs = options.pollMs ?? 2000; this.failed = options.failed; this.gap = options.gap;
  }
  start() {
    this.detachListeners.push(
      this.connection.onConnect(() => { void this.connection.call('hooks.subscribe').catch(() => {}); }),
      this.connection.onNotification(notification => { if (notification.event === 'hook') void this.drain(); }),
    );
    this.timer = setInterval(() => { void this.drain(); }, this.pollMs);
    this.timer.unref?.();
    void this.drain();
  }
  stop() {
    this.stopped = true; clearInterval(this.timer);
    for (const detach of this.detachListeners) detach();
    this.detachListeners = []; this.connection.close();
  }
  /** Reads until nothing is left; a read asked for meanwhile runs once more after it. */
  drain(): Promise<void> {
    if (this.stopped) return Promise.resolve();
    if (this.draining) { this.readAgain = true; return this.draining; }
    this.draining = (async () => {
      do { this.readAgain = false; await this.readAll(); } while (this.readAgain && !this.stopped);
    })().catch(() => { /* The connection is down; the next poll reconnects and reads again. */ }).finally(() => { this.draining = undefined; });
    return this.draining;
  }
  private async readAll() {
    while (!this.stopped) {
      const { events, journalId, droppedThrough } = await this.connection.call<{ events: JournaledHook[]; journalId: string; droppedThrough: number }>('hooks.read', {});
      if (journalId !== this.journalId) { this.journalId = journalId; this.handledThrough = 0; this.gapReportedThrough = 0; }
      if (droppedThrough > Math.max(this.handledThrough, this.gapReportedThrough)) {
        this.gap?.({ after: Math.max(this.handledThrough, this.gapReportedThrough), through: droppedThrough });
        this.gapReportedThrough = droppedThrough;
      }
      if (!events.length) return;
      for (const entry of events) {
        if (this.stopped) return;
        if (entry.sequence > this.handledThrough) {
          let reply: unknown;
          try { reply = await this.handle(entry.event, entry); } catch (error) { this.failed?.(error); }
          const held = heldReply(entry, reply);
          // Until the reply is held the event counts as unhandled: handling it again beats losing what its CLI is told.
          if (held) await this.connection.call('hooks.reply', { sessionId: entry.sessionId, reply: held });
          this.handledThrough = entry.sequence;
        }
        await this.connection.call('hooks.acknowledge', { through: entry.sequence });
      }
    }
  }
}

function heldReply(entry: JournaledHook, reply: unknown): HookReply | undefined {
  if (!REPLIED_HOOKS.includes(String(entry.event.event)) || !reply || typeof reply !== 'object') return undefined;
  const { context, sessionTitle } = reply as HookReply;
  const held = { ...(context ? { context } : {}), ...(typeof sessionTitle === 'string' && sessionTitle ? { sessionTitle } : {}) };
  return Object.keys(held).length ? held : undefined;
}
