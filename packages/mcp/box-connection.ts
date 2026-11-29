import { WorkspaceClient } from '../workspace-service/client.ts';
import { connectSocket } from '../workspace-service/local-rpc.ts';
/** What the bridge needs of a service client. */
interface ServiceClientLike {
  call<T = unknown>(method: string, input?: unknown): Promise<T>;
  close(): void;
  once(event: 'disconnected', listener: (error?: Error) => void): unknown;
}

/**
 * A box agent's bridge to the service (BOX-MCP-04). A lost connection is made again for the next call, within a few tries,
 * instead of leaving the agent's tools dead for the rest of its process; the call that was cut off fails, since whether it
 * ran is not known. Each loss and its reason is said on standard error, which the endpoint keeps in the service log.
 */
export class BoxServiceConnection {
  private client?: ServiceClientLike;
  private connecting?: Promise<ServiceClientLike>;
  private closed = false;
  private connect: () => Promise<ServiceClientLike>;
  private say: (line: string) => void;
  private options: { waitMs: number; attempts: number };
  constructor(connect: () => Promise<ServiceClientLike>, say: (line: string) => void, options: { waitMs?: number; attempts?: number } = {}) {
    this.connect = connect; this.say = say; this.options = { waitMs: options.waitMs ?? 1000, attempts: options.attempts ?? 5 };
  }
  private open(): Promise<ServiceClientLike> {
    if (this.client) return Promise.resolve(this.client);
    this.connecting ??= (async () => {
      let reason = '';
      for (let attempt = 1; attempt <= this.options.attempts && !this.closed; attempt++) {
        try {
          const client = await this.connect();
          client.once('disconnected', error => { if (this.client === client) { this.client = undefined; this.say(`the bridge lost its connection to the app: ${error?.message ?? 'closed'}`); } });
          this.client = client;
          return client;
        } catch (error) { reason = (error as Error).message; await new Promise(resolve => setTimeout(resolve, this.options.waitMs * attempt)); }
      }
      throw new Error(`The bridge could not reach the app again after ${this.options.attempts} tries: ${reason}`);
    })().finally(() => { this.connecting = undefined; });
    return this.connecting;
  }
  async call<T>(method: string, input?: unknown): Promise<T> {
    const client = await this.open();
    try { return await client.call<T>(method, input); }
    catch (error) {
      if ((error as { code?: string }).code === 'CONNECTION_LOST' && this.client === client) { this.client = undefined; this.say(`the bridge lost its connection to the app: ${(error as Error).message}`); }
      if ((error as { code?: string }).code !== 'CONNECTION_LOST') throw error;
      // The call that was cut off is not repeated: it may have run. The next one connects again.
      if (method === 'hello' || method === 'plugins.loaded' || method === 'read') return (await this.open()).call<T>(method, input);
      throw new Error('The connection to the app was lost during this call; it may or may not have been applied. Read again before you retry.');
    }
  }
  close() { this.closed = true; this.client?.close(); }
}

/** Connects a box agent's bridge to the service with its credential. `deadlineMs` bounds only the connect and its hello:
 * `connectSocket` keeps a signal attached for the socket's lifetime, so a timeout signal passed to it would cut off a
 * working connection once it fires. */
export async function connectBoxService(socketPath: string, token: string, deadlineMs = 15_000) {
  const deadline = new AbortController(), timer = setTimeout(() => deadline.abort(new Error('The bridge did not reach the app in time')), deadlineMs);
  try {
    const client = new WorkspaceClient(await connectSocket(socketPath, deadline.signal), token);
    await client.call('hello');
    return client;
  } finally { clearTimeout(timer); }
}
