import { timingSafeEqual } from 'node:crypto';
import { chmodSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import type { Server, Socket } from 'node:net';

/** A bridge process speaking MCP on its standard input and output, started for one agent item. */
export interface BridgeProcess {
  stdin: NodeJS.WritableStream | null;
  stdout: NodeJS.ReadableStream | null;
  stderr?: NodeJS.ReadableStream | null;
  kill(signal?: NodeJS.Signals): unknown;
  on(event: 'exit', listener: (code: number | null, signal: NodeJS.Signals | null) => void): unknown;
  on(event: 'error', listener: (error: Error) => void): unknown;
}
export interface McpEndpointOptions {
  /** Whether `nodeId` is an agent item the person placed on `boxId`. */
  authorize(boxId: string, nodeId: string): Promise<boolean>;
  /** Starts the app's MCP bridge for `nodeId` on `boxId`, held by the service to the box allowlist. */
  bridge(boxId: string, nodeId: string): BridgeProcess | Promise<BridgeProcess>;
  greetingTimeoutMs?: number;
  /** One line to the service log per bridge started or ended, per refusal and per line a bridge says. */
  log?(line: string): void;
}
/** The first line a pipe on the box sends: the box's token and the item it runs for. */
const GREETING = /^([a-f0-9]{64}) ([\w.-]{1,200})$/;
const GREETING_BYTES = 300;
/** Bridges a box may hold at once: one MCP server per agent process on the box (its agent and its setup agent), and one
 * more for a process that starts again while its old bridge is closing. */
export const MAX_BRIDGES_PER_BOX = 3;
/** Connections that have not said their greeting yet, per box. */
const MAX_WAITING_PER_BOX = 4;
const GREETING_TIMEOUT_MS = 5000;

/**
 * The app's tool endpoint for each connected box (BOX-MCP-03): a local socket the link forwards to the box. A connection
 * that presents the box's token and an item the person placed on that box gets the app's MCP bridge for that item;
 * anything else is closed unanswered. The box is hostile: what it can make here is bounded in processes, waiting
 * connections, bytes and time, and a broken pipe ends only that connection.
 */
export class BoxMcpEndpoints {
  private options: McpEndpointOptions;
  private servers = new Map<string, { server: Server; path: string; connections: Set<Socket>; bridges: number; waiting: number }>();
  /** Connections refused per box, for the record of what a box tried. */
  refused = new Map<string, number>();
  constructor(options: McpEndpointOptions) { this.options = options; }

  async open(boxId: string, path: string, token: string) {
    await this.close(boxId);
    rmSync(path, { force: true });
    const expected = Buffer.from(token);
    const open = { server: undefined as unknown as Server, path, connections: new Set<Socket>(), bridges: 0, waiting: 0 };
    open.server = createServer(socket => {
      open.connections.add(socket);
      let waiting = true, first = '';
      const stopWaiting = () => { if (waiting) { waiting = false; open.waiting--; socket.setTimeout(0); } };
      const say = (line: string) => this.options.log?.(`box ${boxId.slice(0, 8)} ${line}`);
      const refuse = (why = 'refused') => { stopWaiting(); this.refused.set(boxId, (this.refused.get(boxId) ?? 0) + 1); say(`tools connection refused: ${why}`); socket.destroy(); };
      socket.once('close', () => { stopWaiting(); open.connections.delete(socket); });
      socket.on('error', () => socket.destroy());
      if (open.waiting >= MAX_WAITING_PER_BOX) { waiting = false; refuse('too many connections waiting'); return; }
      open.waiting++;
      socket.setTimeout(this.options.greetingTimeoutMs ?? GREETING_TIMEOUT_MS, () => refuse('no greeting in time'));
      const onData = (chunk: Buffer) => {
        first += chunk.toString('latin1');
        const end = first.indexOf('\n');
        if (end < 0) { if (first.length > GREETING_BYTES) refuse('greeting too long'); return; }
        socket.off('data', onData); socket.pause();
        const [, presented, nodeId] = GREETING.exec(first.slice(0, end)) ?? [];
        const rest = Buffer.from(first.slice(end + 1), 'latin1');
        if (!presented || !timingSafeEqual(Buffer.from(presented), expected)) { refuse('not this connect\'s token'); return; }
        void this.options.authorize(boxId, nodeId).then(async allowed => {
          if (!allowed) { refuse(`${nodeId} is not placed on this box`); return; }
          if (socket.destroyed) { refuse('closed before it was answered'); return; }
          if (open.bridges >= MAX_BRIDGES_PER_BOX) { refuse(`already ${MAX_BRIDGES_PER_BOX} bridges`); return; }
          stopWaiting(); open.bridges++;
          let ended = false;
          const release = () => { if (!ended) { ended = true; open.bridges--; } };
          const bridge = await this.options.bridge(boxId, nodeId);
          say(`bridge started for ${nodeId}`);
          let told = '';
          bridge.stderr?.on('data', (chunk: Buffer) => {
            told = (told + chunk.toString()).slice(-4000);
            let end: number;
            while ((end = told.indexOf('\n')) >= 0) { const line = told.slice(0, end).trim().slice(0, 300); told = told.slice(end + 1); if (line) say(`bridge for ${nodeId} says: ${line}`); }
          });
          bridge.on('error', error => { release(); say(`bridge for ${nodeId} failed: ${error.message}`); socket.destroy(); });
          bridge.stdin?.on('error', () => socket.destroy());
          bridge.stdout?.on('error', () => socket.destroy());
          bridge.on('exit', (code, signal) => { release(); say(`bridge for ${nodeId} ended (${signal ?? code})`); socket.end(); });
          socket.once('close', () => { release(); bridge.kill('SIGTERM'); });
          if (socket.destroyed) { bridge.kill('SIGTERM'); return; }
          if (rest.length) bridge.stdin?.write(rest);
          socket.pipe(bridge.stdin!); bridge.stdout!.pipe(socket);
          socket.resume();
        }).catch(error => refuse((error as Error).message));
      };
      socket.on('data', onData);
    });
    await new Promise<void>((resolve, reject) => { open.server.once('error', reject); open.server.listen(path, () => { open.server.off('error', reject); resolve(); }); });
    chmodSync(path, 0o600);
    this.servers.set(boxId, open);
  }
  async close(boxId: string) {
    const open = this.servers.get(boxId);
    if (!open) return;
    this.servers.delete(boxId);
    for (const connection of open.connections) connection.destroy();
    await new Promise<void>(resolve => open.server.close(() => resolve()));
    rmSync(open.path, { force: true });
  }
  async closeAll() { for (const boxId of [...this.servers.keys()]) await this.close(boxId); }
}
