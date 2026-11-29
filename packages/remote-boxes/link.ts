import { spawn as spawnProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { connect } from 'node:net';
import { posix } from 'node:path';
import { BOX_USER, boxName } from './lifecycle.ts';
import { cliEnvironment } from './cli-machines.ts';

/** Where the box's supervisor keeps its data, its token and its journal. */
export const BOX_SUPERVISOR_DIRECTORY = `/home/${BOX_USER}/.act-box/supervisor`;
/** Where the app's tool endpoint is forwarded to on the box, and the token a box agent's tool pipe presents (BOX-MCP-03). */
export const BOX_MCP_DIRECTORY = `/home/${BOX_USER}/.act-box/mcp`;
export const BOX_MCP_SOCKET = `${BOX_MCP_DIRECTORY}/app.sock`, BOX_MCP_TOKEN = `${BOX_MCP_DIRECTORY}/token`;
/** The supervisor's socket on the box: the place `workspacePaths` gives a Linux user `uid` for that folder. */
export function supervisorSocketOnBox(dataDirectory: string, uid: number) {
  const key = createHash('sha256').update(posix.resolve(dataDirectory)).digest('hex').slice(0, 24);
  return `/tmp/agent-crafting-table-${uid}/${key}.sock`;
}

/** Files on this computer a link uses: the installation's private key, and short paths for the forwarded socket, the
 * control socket and the known-hosts file written from the pinned host key at each connect. */
export interface LinkPaths { keyFile: string; knownHostsFile: string; controlPath: string; localSocket: string }
export interface LinkTarget { boxId: string; machineId: string; remoteSocket: string; proxyCommand: readonly string[] }

const MACHINE_ID = /^[A-Za-z0-9-]{1,64}$/;
const SAFE_PATH = /^\/[A-Za-z0-9._\/-]+$/;
const quote = (value: string) => /^[A-Za-z0-9_./:=@+,%-]+$/.test(value) ? value : `'${value.replace(/'/g, `'\\''`)}'`;
/** The name the pinned host key is stored under: the box, not the machine, so a moved disk keeps its pin. */
export const hostKeyAlias = (boxId: string) => boxName(boxId);
export const knownHostsLine = (boxId: string, hostKey: string) => `${hostKeyAlias(boxId)} ${hostKey}\n`;

/** The proxy command as one string for ssh, which runs it through the person's shell: every argument quoted, `%` only in
 * ssh's own `%p` token. */
export function proxyCommandText(argv: readonly string[]) {
  for (const argument of argv) if (argument.replace(/%p/g, '').includes('%') || /[\n\r\0]/.test(argument)) throw new Error('A proxy command argument may not contain % or line breaks.');
  return argv.map(quote).join(' ');
}

function commonOptions(paths: LinkPaths, target: LinkTarget) {
  if (!MACHINE_ID.test(target.machineId)) throw new Error('Not a machine id.');
  for (const path of [paths.knownHostsFile, paths.controlPath, paths.localSocket, target.remoteSocket]) if (!SAFE_PATH.test(path)) throw new Error(`Not a plain absolute path: ${path}`);
  return ['-F', 'none', '-i', paths.keyFile, '-o', 'IdentitiesOnly=yes', '-o', 'IdentityAgent=none', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes',
    '-o', `UserKnownHostsFile=${paths.knownHostsFile}`, '-o', 'GlobalKnownHostsFile=/dev/null', '-o', `HostKeyAlias=${hostKeyAlias(target.boxId)}`, '-o', 'UpdateHostKeys=no',
    '-o', 'CheckHostIP=no', '-o', `ProxyCommand=${proxyCommandText(target.proxyCommand)}`, '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=3', '-o', 'ConnectTimeout=60',
    '-S', paths.controlPath];
}
/** The one long-lived connection to a box (BOX-LINK-03): no command, the control master for later commands, and the
 * supervisor's socket forwarded to a local one that is replaced when stale. */
export function linkArguments(paths: LinkPaths, target: LinkTarget) {
  return [...commonOptions(paths, target), '-N', '-M', '-o', 'ControlPersist=no', '-o', 'ExitOnForwardFailure=yes', '-o', 'StreamLocalBindUnlink=yes',
    '-L', `${paths.localSocket}:${target.remoteSocket}`, `${BOX_USER}@${target.machineId}`];
}
/** A command on the box over the open connection. The command is read by the box user's shell from standard input, so
 * nothing of it is on a command line. */
export function commandArguments(paths: LinkPaths, target: LinkTarget) {
  return [...commonOptions(paths, target), '-o', 'ControlMaster=no', '-T', `${BOX_USER}@${target.machineId}`, 'sh', '-s'];
}

/** Asks the open connection's control master to forward a socket on the box to one on this computer. */
export function forwardArguments(paths: LinkPaths, target: LinkTarget, remoteSocket: string, localSocket: string) {
  for (const path of [remoteSocket, localSocket]) if (!SAFE_PATH.test(path)) throw new Error(`Not a plain absolute path: ${path}`);
  return [...commonOptions(paths, target), '-O', 'forward', '-R', `${remoteSocket}:${localSocket}`, `${BOX_USER}@${target.machineId}`];
}

export type LinkState = 'connected' | 'not connected' | 'host key refused';
export interface LinkProcess {
  stderr: { on(event: 'data', listener: (chunk: Buffer | string) => void): unknown } | null;
  stdin?: { end(data?: string | Buffer): unknown } | null;
  stdout?: { on(event: 'data', listener: (chunk: Buffer | string) => void): unknown } | null;
  on(event: 'exit', listener: (code: number | null, signal: NodeJS.Signals | null) => void): unknown;
  on(event: 'error', listener: (error: Error) => void): unknown;
  kill(signal?: NodeJS.Signals): unknown;
}
export type LinkSpawn = (command: string, args: string[]) => LinkProcess;
export interface BoxLinkOptions {
  ssh?: string;
  spawn?: LinkSpawn;
  /** Whether the forwarded socket accepts a connection. */
  ready?: (socket: string) => Promise<boolean>;
  /** Waits between attempts, the last repeated. */
  backoffMs?: readonly number[];
  readyPollMs?: number;
  readyTimeoutMs?: number;
  commandTimeoutMs?: number;
}
/** The most a command on the box may print before it is ended and refused: a box cannot flood this computer. */
export const COMMAND_OUTPUT_LIMIT = 256 * 1024;
export const LINK_BACKOFF_MS = [1000, 2000, 5000, 10_000, 30_000, 60_000];
/** ssh's own lines when the proxy command ended the connection; they never say why. */
const SSH_CLOSING = /^(?:kex_exchange_identification|ssh_exchange_identification|banner exchange|Connection closed by|Connection timed out during banner|Connection reset by)/;
/** The line that says why a link ended: the proxy command's own last error line when it printed one, else ssh's last
 * line. These are the provider's and ssh's error lines; the link carries no secret on its error output. */
export function linkReason(stderr: string) {
  const lines = stderr.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  return (lines.filter(line => !SSH_CLOSING.test(line)).at(-1) ?? lines.at(-1))?.slice(0, 500);
}
/** Failures that waiting does not heal: the proxy program cannot run here, is not found, or the caller may not open a
 * session. A machine that is not reachable yet right after its start is not one of them. */
const PERMANENT_FAILURE = /Bad CPU type|cannot execute|Exec format error|command not found|No such file or directory|AccessDenied|not authorized to perform/i;
export const permanentLinkFailure = (reason: string | undefined) => Boolean(reason && PERMANENT_FAILURE.test(reason));
/** How often the same failure in a row makes a connect stop waiting. */
export const PERMANENT_AFTER = 5;
const HOST_KEY_REFUSED = /REMOTE HOST IDENTIFICATION HAS CHANGED|Host key verification failed/;

export function socketAccepts(socket: string) {
  return new Promise<boolean>(resolve => {
    const client = connect(socket);
    const done = (value: boolean) => { client.destroy(); resolve(value); };
    client.once('connect', () => done(true)); client.once('error', () => done(false));
  });
}

/**
 * Holds the connection to one box (BOX-LINK-02, -03): starts ssh, says `connected` once the forwarded socket answers,
 * and starts it again with backoff when it ends. A changed host key refuses the connection for good. Commands and file
 * copies go over the same connection.
 */
export class BoxLink {
  readonly paths: LinkPaths;
  target: LinkTarget;
  private ssh: string;
  private spawn: LinkSpawn;
  private ready: (socket: string) => Promise<boolean>;
  private backoffMs: readonly number[];
  private readyPollMs: number;
  private readyTimeoutMs: number;
  private commandTimeoutMs: number;
  private process?: LinkProcess;
  private attempt = 0;
  private stopped = true;
  private retry?: ReturnType<typeof setTimeout>;
  private current: LinkState = 'not connected';
  private listeners = new Set<(state: LinkState, reason?: string) => void>();
  /** The last thing ssh said before it ended, for the box's state, and how many ends in a row said the same. */
  lastError?: string;
  failuresInRow = 0;
  constructor(paths: LinkPaths, target: LinkTarget, options: BoxLinkOptions = {}) {
    this.paths = paths; this.target = target; this.ssh = options.ssh ?? 'ssh';
    // ssh runs the provider's command as its proxy, so it gets the same variables as that command.
    this.spawn = options.spawn ?? ((command, args) => spawnProcess(command, args, { stdio: ['pipe', 'pipe', 'pipe'], env: cliEnvironment(process.env) }));
    this.ready = options.ready ?? socketAccepts; this.backoffMs = options.backoffMs ?? LINK_BACKOFF_MS;
    this.readyPollMs = options.readyPollMs ?? 200; this.readyTimeoutMs = options.readyTimeoutMs ?? 90_000; this.commandTimeoutMs = options.commandTimeoutMs ?? 120_000;
  }
  get state() { return this.current; }
  onState(listener: (state: LinkState, reason?: string) => void) { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }
  start() {
    if (!this.stopped) return;
    this.stopped = false; this.attempt = 0; this.open();
  }
  stop() {
    this.stopped = true; clearTimeout(this.retry); this.retry = undefined;
    this.process?.kill('SIGTERM'); this.process = undefined;
    if (this.current === 'connected') this.set('not connected');
  }
  /** Runs a shell script as the box user over the open connection and answers its standard output; a non-zero exit throws. */
  command(script: string): Promise<string> {
    if (this.current !== 'connected') return Promise.reject(new Error('The box is not connected.'));
    return new Promise((resolve, reject) => {
      const child = this.spawn(this.ssh, commandArguments(this.paths, this.target));
      let stdout = '', stderr = '', settled = false;
      const timer = setTimeout(() => { child.kill('SIGKILL'); finish(new Error('A command on the box timed out.')); }, this.commandTimeoutMs);
      const finish = (error?: Error) => { if (settled) return; settled = true; clearTimeout(timer); if (error) reject(error); else resolve(stdout); };
      child.stdout?.on('data', chunk => {
        stdout += chunk.toString();
        if (stdout.length > COMMAND_OUTPUT_LIMIT) { child.kill('SIGKILL'); stdout = ''; finish(new Error(`A command on the box printed more output than ${COMMAND_OUTPUT_LIMIT / 1024} KB; it was ended.`)); }
      });
      child.stderr?.on('data', chunk => { stderr = (stderr + chunk.toString()).slice(-8192); });
      child.on('error', error => finish(error));
      child.on('exit', code => finish(code === 0 ? undefined : new Error(`A command on the box failed (${code}): ${stderr.trim().split('\n').slice(-3).join(' ')}`)));
      child.stdin?.end(script);
    });
  }
  /** Copies `content` to `path` on the box with `mode`, through a fresh file renamed into place. */
  copy(path: string, content: Buffer, mode = 0o644) {
    if (!SAFE_PATH.test(path)) return Promise.reject(new Error(`Not a plain absolute path: ${path}`));
    const temporary = `${path}.copy-${process.pid}`, encoded = content.toString('base64').replace(/(.{76})/g, '$1\n');
    return this.command(`set -eu\nmkdir -p ${posix.dirname(path)}\nbase64 -d > ${temporary} <<'ACT_COPY_END'\n${encoded}\nACT_COPY_END\nchmod ${mode.toString(8)} ${temporary}\nmv -f ${temporary} ${path}\n`);
  }

  /** Forwards `remoteSocket` on the box to `localSocket` here over the open connection, in a folder only the box user
   * reads, after removing a socket a previous connection left behind. */
  async forwardToBox(remoteSocket: string, localSocket: string) {
    const args = forwardArguments(this.paths, this.target, remoteSocket, localSocket), folder = posix.dirname(remoteSocket);
    // sshd removes no stale socket itself (its StreamLocalBindUnlink is off by default), so the folder is prepared and the
    // old socket removed by a command first.
    await this.command(`set -eu\nmkdir -p ${folder}\nchmod 700 ${folder}\nrm -f ${remoteSocket}\n`).catch(error => { throw new Error(`Preparing ${folder} on the box failed: ${(error as Error).message}`); });
    await new Promise<void>((resolve, reject) => {
      const child = this.spawn(this.ssh, args);
      let stderr = '';
      child.stderr?.on('data', chunk => { stderr = (stderr + chunk.toString()).slice(-4000); });
      child.on('error', reject);
      child.on('exit', code => code === 0 ? resolve() : reject(new Error(`The forward to the box failed (${code}): ${stderr.trim().split('\n').slice(-3).join(' ')}`)));
    });
  }
  private open() {
    if (this.stopped) return;
    const child = this.spawn(this.ssh, linkArguments(this.paths, this.target));
    this.process = child;
    let said = '';
    child.stderr?.on('data', chunk => { said = (said + chunk.toString()).slice(-4000); });
    let ended = false;
    const ended$ = (reason: string) => {
      if (ended) return; ended = true;
      if (this.process === child) this.process = undefined;
      const said$ = linkReason(said) ?? reason;
      this.failuresInRow = said$ === this.lastError ? this.failuresInRow + 1 : 1;
      this.lastError = said$;
      if (HOST_KEY_REFUSED.test(said)) { this.stopped = true; this.set('host key refused', 'The box answered with another host key than the one pinned; the connection is refused.'); return; }
      if (this.current !== 'not connected') this.set('not connected', this.lastError);
      if (this.stopped) return;
      const wait = this.backoffMs[Math.min(this.attempt, this.backoffMs.length - 1)];
      this.attempt++;
      this.retry = setTimeout(() => { this.retry = undefined; this.open(); }, wait);
      this.retry.unref?.();
    };
    child.on('exit', (code, signal) => ended$(`ssh ended (${code ?? signal})`));
    child.on('error', error => ended$(error.message));
    void this.waitReady(child, () => ended);
  }
  private async waitReady(child: LinkProcess, ended: () => boolean) {
    const deadline = Date.now() + this.readyTimeoutMs;
    while (!ended() && !this.stopped && this.process === child) {
      if (await this.ready(this.paths.localSocket)) {
        if (ended() || this.process !== child) return;
        this.attempt = 0; this.failuresInRow = 0; this.set('connected'); return;
      }
      if (Date.now() > deadline) { child.kill('SIGTERM'); return; }
      await new Promise(resolve => setTimeout(resolve, this.readyPollMs));
    }
  }
  private set(state: LinkState, reason?: string) {
    if (state === this.current) return;
    this.current = state;
    for (const listener of this.listeners) listener(state, reason);
  }
}

/** The smallest, middle and 95th-percentile round-trip time of samples in milliseconds (BOX-LINK-05). */
export function roundTripStats(samples: readonly number[]) {
  if (!samples.length) throw new Error('No round trips measured.');
  const sorted = [...samples].sort((a, b) => a - b), at = (fraction: number) => sorted[Math.min(sorted.length - 1, Math.ceil(fraction * sorted.length) - 1)];
  const middle = sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
  return { min: sorted[0], median: middle, p95: at(0.95), samples: sorted.length };
}
/** Times `count` calls one after another on an open connection. */
export async function measureRoundTrip(call: () => Promise<unknown>, count: number, now: () => number = () => performance.now()) {
  const samples: number[] = [];
  for (let index = 0; index < count; index++) { const start = now(); await call(); samples.push(now() - start); }
  return roundTripStats(samples);
}
