import { prepareNativeDriver } from './native-driver.ts';
import type { NativeDriver } from './native-driver.ts';
import { killPty } from '../platform/process-tree.ts';
import { sessionEnvironment } from './session-environment.ts';
import { withoutProviderVariables } from '../remote-boxes/setup-agent-environment.ts';
import { logPolicySchema, publishLogPolicy } from '../core/log-policy.ts';
import { spawn } from 'node-pty';
import type { IPty } from 'node-pty';
import { EventEmitter } from 'node:events';
import { homedir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { randomUUID, createHash } from 'node:crypto';
import { accessSync, chmodSync, closeSync, lstatSync, constants, existsSync, fchmodSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, dirname, extname } from 'node:path';
import { prepareWorkspace } from '../workspace-service/paths.ts';
import { isOwnedByCurrentUser } from '../platform/private-files.ts';
import { serveLocal } from '../workspace-service/local-rpc.ts';
import type { RpcPeer } from '../workspace-service/local-rpc.ts';
import { RuntimeJournal } from './journal.ts';
import { managedSessionsSchema, sessionPageSchema, manageSessionSchema, launchSchema, inputSchema, renameSchema, resizeSchema, sessionIdSchema, readSessionSchema, stopSessionSchema, recordingsSchema, deleteRecordingSchema, injectSchema, SUPERVISOR_PROTOCOL, hookReportSchema, hookReadSchema, hookAcknowledgeSchema, hookReplySchema, REPLIED_HOOKS, goalSetSchema, goalSessionSchema, goalSignalSchema, goalListSchema, secretsProvideSchema, machineStoppingSchema, conversationFollowSchema, FOLDER_SESSION_ID, secretsRunSchema } from './protocol.ts';
import { secretEnvironmentSchema } from '../core/secret-names.ts';
import type { SecretEnvironment } from '../core/secret-names.ts';
import * as z from 'zod/v4';
import type { BackgroundWork, GoalSignal, LaunchRequest, MachineActivity, OutputChunk, SessionSnapshot, SessionEvent, SessionRecord } from './protocol.ts';
import { GoalLoop, continuationLaunch, hookGoalSignal, nativeGoalSignals, nextTurn, runCheck, runningBackgroundWork } from './goals.ts';
import { SUBMIT_DELAY_MS, promptInput } from './prompt-input.ts';
import { stopProcessTree } from '../platform/process-tree.ts';
import type { ProcessTreeStop } from '../platform/process-tree.ts';
import { outputSuffix } from './output-tail.ts';
import { isDecisiveInput } from './decisive-input.ts';
import { ctrlCQuit } from './ctrl-c-quit.ts';
import { HeadlessTerminal } from './terminal-identity.ts';
import { followConversation } from './agent-hook-event.ts';

/** Makes each folder of `parts` under `root` that is missing, owner-only, and refuses one that is a link or no folder. */
function ownFolder(root: string, parts: string[]) {
  let path = root;
  for (const part of parts) {
    path = join(path, part);
    const stat = (() => { try { return lstatSync(path); } catch { return undefined; } })();
    if (!stat) mkdirSync(path, { mode: 0o700 });
    else if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error(`${path} is a link or not a folder; nothing is written through it`);
  }
  return path;
}
/** Writes a launch's files in its folder, each a fresh private file; whatever stood at that path, a link too, is replaced,
 * and no folder on the way may be a link. */
function writeLaunchFiles(directory: string, sessionId: string, files: Record<string, string>) {
  for (const [name, content] of Object.entries(files)) {
    const parts = name.split('/'), folder = ownFolder(directory, ['agent-launches', sessionId, ...parts.slice(0, -1)]), path = join(folder, parts.at(-1)!);
    rmSync(path, { force: true });
    writeFileSync(path, content, { mode: 0o600, flag: 'wx' });
  }
}

export const OUTPUT_BYTES = 256 * 1024;
/** The commands that end an agent CLI when the person enters them. */
const EXIT_COMMAND = /^\/(exit|quit)$/;
/** Per session, the line the person is typing and whether the last one they entered was an exit command. */
function exitCommands() {
  const lines = new Map<string, string>(), entered = new Set<string>();
  return {
    typed(sessionId: string, data: string) {
      let line = lines.get(sessionId) ?? '';
      for (const character of data) {
        if (character === '\r' || character === '\n') { if (EXIT_COMMAND.test(line.trim())) entered.add(sessionId); else entered.delete(sessionId); line = ''; }
        else if (character === '\u007f') line = line.slice(0, -1);
        else if (character >= ' ') line = (line + character).slice(-64);
      }
      lines.set(sessionId, line);
    },
    exited(sessionId: string) { return entered.has(sessionId); },
    forget(sessionId: string) { lines.delete(sessionId); entered.delete(sessionId); },
  };
}
export interface SupervisorOptions {
  /** The goal loop's clock. */
  now?: () => number;
  /** How often goals are checked against their hours. */
  goalTickMs?: number;
  /** How long an agent that said it is ready gets to start a turn by itself before a goal gives it one. */
  goalReadyDelayMs?: number;
  /** How long a goal waits after an error end or a dead process, per failure in a row; FAILURE_BACKOFF_MS by default. */
  goalFailureBackoffMs?: number[];
  /** The shortest time from a goal's instruction to the check before its next; INSTRUCTION_INTERVAL_MS by default. */
  goalInstructionIntervalMs?: number;
  /** Keep the secrets clients provide in one file readable only by this user, so a session started again after a restart
   * has them with no client connected (SECRET-05). Off for the supervisor on the person's computer, which holds them in
   * memory only: after its restart a session that needs them waits until a client provides them again. */
  keepSecretsInFile?: boolean;
  /** Goal checks and the doctor's programs see a fixed environment (the box's tool folders, the home), not the one the
   * supervisor was started with; set on a box. */
  fixedCheckEnvironment?: boolean;
  /** How long a provided set waits for its session's launch before it is forgotten. */
  unclaimedSecretsMs?: number;
}
const SECRETS_FILE = 'secrets.json';
/** How long a provided set waits for its session's launch. */
export const UNCLAIMED_SECRETS_MS = 10 * 60_000;
/** The secret environments kept in `file`; with the file option off any old file is removed and nothing is read. */
function readSecretsFile(file: string, keep: boolean) {
  if (!keep) { rmSync(file, { force: true }); return new Map<string, SecretEnvironment>(); }
  try { return new Map(Object.entries(z.record(z.string(), secretEnvironmentSchema).parse(JSON.parse(readFileSync(file, 'utf8'))))); }
  catch { return new Map<string, SecretEnvironment>(); }
}
type Live = { pty: IPty; ended: Promise<void>; stopping?: ProcessTreeStop };
type BufferState = { chunks: OutputChunk[]; bytes: number; sequence: number; timer?: ReturnType<typeof setTimeout>; truncated: boolean; pending: OutputChunk[]; pendingBytes: number };

export async function startSupervisor(directory: string, options: SupervisorOptions = {}) {
  const paths = prepareWorkspace(directory), instanceId = randomUUID();
  const journal = new RuntimeJournal(join(directory, 'supervisor.sqlite'), instanceId);
  const secretsFile = join(directory, SECRETS_FILE), keepSecretsInFile = options.keepSecretsInFile === true;
  /** Each session's secrets as clients provided them, by session id; values exist nowhere else on this machine but in the
   * processes started with them, and in the secrets file when it is kept. */
  const secretEnvironments = readSecretsFile(secretsFile, keepSecretsInFile);
  /** Sessions a goal starts again once a client provides their secrets. */
  const waitingForSecrets = new Set<string>();
  const saveSecrets = () => {
    if (!keepSecretsInFile) return;
    if (!secretEnvironments.size) { rmSync(secretsFile, { force: true }); return; }
    // Only in a folder of this user's that nobody else can enter.
    const folder = statSync(directory);
    if (!isOwnedByCurrentUser(folder)) throw new Error('The supervisor folder belongs to another user; secrets are not written to it.');
    if (process.platform !== 'win32' && (folder.mode & 0o077) !== 0) chmodSync(directory, 0o700);
    // A new file of its own (O_EXCL, so no link or older file is followed), private from its creation, on disk before the rename.
    const temporary = `${secretsFile}.${randomUUID()}.tmp`, descriptor = openSync(temporary, 'wx', 0o600);
    try { fchmodSync(descriptor, 0o600); writeFileSync(descriptor, JSON.stringify(Object.fromEntries(secretEnvironments))); fsyncSync(descriptor); }
    finally { closeSync(descriptor); }
    renameSync(temporary, secretsFile);
  };
  const forgetSecrets = (id: string) => { if (secretEnvironments.delete(id)) saveSecrets(); };
  const sessionKnown = (id: string) => { try { journal.get(id); return true; } catch { return false; } };
  const unclaimedSecretsMs = options.unclaimedSecretsMs ?? UNCLAIMED_SECRETS_MS, providedAt = new Map<string, number>();
  /** Keeps exactly the sets a live session can use: one starting or running, one whose running goal will start it again,
   * and one provided for a launch that has not come yet, for as long as it may still come. True when it dropped any. */
  const pruneSecrets = () => {
    let dropped = false;
    for (const id of [...secretEnvironments.keys()]) {
      let live: boolean;
      try { live = ['starting', 'running'].includes(journal.get(id).state) || goals.status(id)?.state === 'running'; }
      catch { live = Date.now() - (providedAt.get(id) ?? -Infinity) < unclaimedSecretsMs; }
      if (!live) { secretEnvironments.delete(id); providedAt.delete(id); dropped = true; }
    }
    return dropped;
  };
  const spoolDirectory = join(directory, 'scrollback');
  let cacheWarning = false;
  const warnCache = (error: unknown) => {
    if (cacheWarning) return; cacheWarning = true;
    const code = (error as NodeJS.ErrnoException).code ?? '';
    const safeCode = ['EACCES', 'EPERM', 'EISDIR', 'ENOSPC', 'EROFS', 'ENOTDIR', 'EIO', 'EMFILE', 'ENFILE'].includes(code) ? code : 'IO_ERROR';
    process.stderr.write(`Terminal tail cache unavailable (${safeCode}); using SQLite recordings.\n`);
  };
  try { mkdirSync(spoolDirectory, { recursive: true, mode: 0o700 }); } catch (error) { warnCache(error); }
  const launches = new Set<Promise<void>>();
  const preparing = new Map<string, { abort: AbortController; done: Promise<void> }>();
  const drivers = new Map<string, NativeDriver>();
  const live = new Map<string, Live>(), buffers = new Map<string, BufferState>(), events = new EventEmitter();
  events.setMaxListeners(100);
  let closing = false;
  const spoolPath = (id: string) => join(spoolDirectory, createHash('sha256').update(id).digest('hex') + '.json');
  const deletedRecordings = new Set(journal.list().filter(session => session.recordingDeletedAt).map(session => session.id));
  const cleanRecordingCache = (id: string) => {
    let pending = false;
    for (const file of [spoolPath(id), spoolPath(id) + '.tmp']) try { rmSync(file, { force: true }); } catch { pending = true; }
    return pending;
  };
  // A durable tombstone wins even if a crash interrupted cache removal.
  for (const id of deletedRecordings) cleanRecordingCache(id);
  const bufferFor = (id: string): BufferState => {
    let buffer = buffers.get(id);
    if (!buffer) {
      buffer = { chunks: [], bytes: 0, sequence: 0, truncated: false, pending: [], pendingBytes: 0 };
      if (deletedRecordings.has(id)) { buffers.set(id, buffer); return buffer; }
      // Only old sessions need a file import. Current recordings are authoritative
      // in SQLite even if the cache is stale, corrupt, absent or unwritable.
      if (journal.get(id).recordingComplete === undefined) {
        try {
          const file = spoolPath(id);
          if (statSync(file).size < OUTPUT_BYTES * 8) {
            const saved = JSON.parse(readFileSync(file, 'utf8'));
            if (Array.isArray(saved.chunks) && saved.chunks.every((chunk: OutputChunk) => Number.isSafeInteger(chunk.sequence) && typeof chunk.data === 'string')) {
              buffer.chunks = saved.chunks; buffer.sequence = saved.sequence; buffer.truncated = Boolean(saved.truncated);
              buffer.bytes = buffer.chunks.reduce((count, chunk) => count + Buffer.byteLength(chunk.data), 0);
              while (buffer.bytes > OUTPUT_BYTES && buffer.chunks.length) { buffer.bytes -= Buffer.byteLength(buffer.chunks.shift()!.data); buffer.truncated = true; }
            }
          }
        } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') buffer.truncated = true; }
        // Import the old retained tail once. Missing earlier bytes stay explicitly marked.
        journal.append(id, buffer.chunks);
        journal.update(id, { recordingComplete: !buffer.truncated && buffer.chunks.length > 0 });
      }
      Object.assign(buffer, journal.tail(id, OUTPUT_BYTES, 4096));
      buffers.set(id, buffer);
    }
    return buffer;
  };
  const flush = (id: string) => {
    const buffer = bufferFor(id); clearTimeout(buffer.timer); buffer.timer = undefined;
    if (!buffer.pending.length) return;
    // SQLite holds the recording. Older versions also rewrote the whole retained tail to a file
    // on every flush, five times a second while a CLI animated; that file is only imported once now.
    journal.append(id, buffer.pending); buffer.pending = []; buffer.pendingBytes = 0;
  };
  const emitState = (session: SessionRecord) => events.emit('session', { kind: 'state', session } satisfies SessionEvent);
  const output = (id: string, data: string) => {
    if (deletedRecordings.has(id)) return;
    const buffer = bufferFor(id), chunk = { sequence: ++buffer.sequence, data };
    buffer.pending.push(chunk); buffer.pendingBytes += Buffer.byteLength(data);
    const retained = { ...chunk }; buffer.chunks.push(retained); buffer.bytes += Buffer.byteLength(data);
    while ((buffer.bytes > OUTPUT_BYTES || buffer.chunks.length > 4096) && buffer.chunks.length > 1) { buffer.bytes -= Buffer.byteLength(buffer.chunks.shift()!.data); buffer.truncated = true; }
    if (buffer.bytes > OUTPUT_BYTES) { retained.data = outputSuffix(data, OUTPUT_BYTES); buffer.bytes = Buffer.byteLength(retained.data); buffer.truncated = true; }
    if (buffer.pendingBytes >= OUTPUT_BYTES) flush(id);
    else if (!buffer.timer) buffer.timer = setTimeout(() => flush(id), 200);
    events.emit('session', { kind: 'output', sessionId: id, chunk } satisfies SessionEvent);
  };
  const decisive = new Map<string, { at: number; sequence: number }>();
  const typedKeys = new Map<string, ReturnType<typeof ctrlCQuit>>();
  /** Which session's person entered an exit command (`/exit`, `/quit`) in its terminal. */
  const personLines = exitCommands();
  /** When the person last typed in each session's terminal. */
  const personInput = new Map<string, number>();
  /** A journaled session with what is kept in memory about the person's input to it. */
  const withInput = (saved: SessionRecord): SessionRecord => {
    const session = personInput.has(saved.id) ? { ...saved, personInputAt: personInput.get(saved.id) } : saved, input = decisive.get(saved.id);
    return input ? { ...session, decisiveInputAt: input.at, decisiveInputSequence: input.sequence } : session;
  };
  const record = (id: string): SessionRecord => withInput(journal.get(id));
  const snapshot = (id: string): SessionSnapshot => {
    const buffer = bufferFor(id), session = record(id);
    return { session, chunks: [...buffer.chunks], firstSequence: buffer.chunks[0]?.sequence ?? buffer.sequence + 1, lastSequence: buffer.sequence, truncated: buffer.truncated };
  };
  const stop = async (id: string, preservePids: number[] = []) => {
    const current = journal.get(id), pending = preparing.get(id);
    if (['starting', 'running'].includes(current.state) && !current.stopRequestedAt) emitState(journal.update(id, { stopRequestedAt: new Date().toISOString() }));
    if (waitingForSecrets.delete(id)) { forgetSecrets(id); emitState(journal.update(id, { state: 'exited' })); return journal.get(id); }
    if (pending && !live.has(id)) {
      pending.abort.abort(new Error('Session stopped before launch'));
      await pending.done; // Cleanup must finish before announcing a stopped session.
      return journal.get(id);
    }
    const running = live.get(id);
    if (running && !running.stopping) {
      // Freeze the readable screen before native CLI teardown clears its alternate buffer.
      emitState(journal.update(id, { displayThroughSequence: bufferFor(id).sequence }));
      flush(id);
      running.stopping = stopProcessTree({ pid: running.pty.pid, kill: signal => { if (live.has(id)) killPty(running.pty, signal); } }, [process.pid, ...preservePids]);
    }
    return journal.get(id);
  };
  /** Starts a reserved session's process: a fresh launch, or a goal continuing it on its conversation. */
  const start = async (request: LaunchRequest) => {
    const abort = new AbortController(), { signal } = abort;
    let prepared!: () => void;
    preparing.set(request.sessionId, { abort, done: new Promise<void>(resolve => { prepared = resolve; }) });
    const launch = async () => {
    let native: NativeDriver | undefined;
    try {
      if (live.size + launches.size >= 32) throw new Error('The local supervisor supports up to 32 simultaneous sessions');
      if (request.files) writeLaunchFiles(directory, request.sessionId, request.files);
      accessSync(request.executable, constants.X_OK);
      if (!statSync(request.cwd).isDirectory()) throw new Error('Working directory is not a directory');
      // Listing/replaying recordings and serving the idle table need no shell
      // profile. Resolve its potentially slow PATH only for a fresh launch.
      const environment = request.providerVariablesFromBindingsOnly ? withoutProviderVariables(await sessionEnvironment()) : await sessionEnvironment();
      signal.throwIfAborted();
      Object.assign(environment, secretEnvironments.get(request.sessionId), request.bindings, { TERM: 'xterm-256color', COLORTERM: 'truecolor' });
      native = await prepareNativeDriver(request, environment,
        state => {
          if (signal.aborted) return;
          const previous = journal.get(request.sessionId).native;
          emitState(journal.update(request.sessionId, { native: state }));
          for (const turn of nativeGoalSignals(previous, state)) turnSignal(request.sessionId, turn);
        },
        error => {
          emitState(journal.update(request.sessionId, { error: error.message, native: { ...journal.get(request.sessionId).native!, status: 'error', observedAt: new Date().toISOString() } }));
          output(request.sessionId, '\r\nCodex disconnected. Stop and resume this conversation to reconnect.\r\n'); void stop(request.sessionId);
        }, { executable: process.execPath, entrypoint: join(dirname(process.argv[1]), `native-process-owner${extname(process.argv[1])}`), electron: Boolean(process.versions.electron) }, signal);
      if (native) drivers.set(request.sessionId, native);
      signal.throwIfAborted();
      if (journal.get(request.sessionId).error) throw new Error(journal.get(request.sessionId).error);
      // Launch the user's shell unchanged. Legacy capture/replay fields are
      // accepted for durable request compatibility but never executed.
      const pty = spawn(request.executable, native?.args ?? request.args, { name: 'xterm-256color', cwd: request.cwd, cols: request.cols, rows: request.rows, env: environment });
      let end!: () => void;
      const running: Live = { pty, ended: new Promise<void>(resolve => { end = resolve; }) }; live.set(request.sessionId, running);
      // A view's emulator answers the CLI's startup probes; while none watches, answer for it.
      const headless = new HeadlessTerminal();
      pty.onData(data => {
        // Output that differs from the session's last only in its numbers (a clock, a counter redrawn) is not activity.
        if (request.watchActivity) {
          const shape = data.replace(/\d+(?:[.,:]\d+)*/g, '#');
          if (shape !== outputShapes.get(request.sessionId)) { outputShapes.set(request.sessionId, shape); lastActivityAt = Date.now(); }
        }
        output(request.sessionId, data);
        const replies = headless.feed(data);
        if (replies && !watched(request.sessionId)) pty.write(replies);
      });
      pty.onExit(({ exitCode, signal }) => {
        outputShapes.delete(request.sessionId);
        const stopRequested = Boolean(journal.get(request.sessionId).stopRequestedAt);
        const quitOnCtrlC = Boolean(typedKeys.get(request.sessionId)?.quit(Date.now())) && !stopRequested;
        // A goal starts the agent again on its conversation; until then the session shows as starting, not ended. Only an
        // end the person asked for in its terminal is theirs: the interrupt keys the CLI quits on (Ctrl+C), or an exit
        // command they entered; text they typed just before is not.
        const byPerson = quitOnCtrlC || personLines.exited(request.sessionId);
        const continues = !stopRequested && !closing && goals.processEnded(request.sessionId, { byPerson });
        void (async () => {
          running.stopping?.settle();
          try { drivers.delete(request.sessionId); await native?.close(); }
          finally { live.delete(request.sessionId); decisive.delete(request.sessionId); personInput.delete(request.sessionId); typedKeys.delete(request.sessionId); personLines.forget(request.sessionId); emitState(journal.update(request.sessionId, { state: continues ? 'starting' : 'exited', exitCode, signal, ...(quitOnCtrlC ? { quitOnCtrlC } : {}) })); flush(request.sessionId); end();
              // A supervisor that shuts down keeps them for the sessions its goals start again after the restart.
              if (!continues && !closing) forgetSecrets(request.sessionId);
            }
        })().catch(error => { process.stderr.write(`Native session cleanup failed: ${(error as Error).message}\n`); });
      });
      emitState(journal.update(request.sessionId, { state: 'running', pid: pty.pid }));
    } catch (error) { drivers.delete(request.sessionId); await native?.close(); if (!closing) forgetSecrets(request.sessionId); emitState(journal.update(request.sessionId, signal.aborted ? { state: 'exited', error: undefined } : { state: 'failed', error: (error as Error).message })); }
    };
    const pending = launch(); launches.add(pending);
    try { await pending; } finally { launches.delete(pending); preparing.delete(request.sessionId); prepared(); }
  };
  /** Starts an ended session's process again on its conversation, under the same session id. */
  const relaunch = (id: string) => {
    if (closing || live.has(id) || preparing.has(id)) return false;
    let next: LaunchRequest | undefined;
    try { next = continuationLaunch(journal.request(id), journal.get(id), goals.status(id)?.conversationId); } catch { return false; }
    if (!next) return false;
    // The new process has said nothing about its turn yet; the old process's last signal is not its.
    emitState(journal.update(id, { state: 'starting', error: undefined, pid: undefined, exitCode: undefined, signal: undefined, stopRequestedAt: undefined, quitOnCtrlC: undefined, displayThroughSequence: undefined, native: undefined, turn: undefined }));
    // A session launched with secrets starts again only with them.
    if (journal.get(id).launchedWithSecrets && !secretEnvironments.has(id)) { waitingForSecrets.add(id); return true; }
    void start(next).then(() => { if (journal.get(id).state === 'failed') { forgetSecrets(id); goals.continuationFailed(id); } });
    return true;
  };
  /** A session waiting for its secrets starts once they are provided, on its conversation as it is then. */
  const continueWithSecrets = (id: string) => {
    if (!waitingForSecrets.delete(id)) return;
    let next: LaunchRequest | undefined;
    try { next = continuationLaunch(journal.request(id), journal.get(id), goals.status(id)?.conversationId); } catch { next = undefined; }
    if (closing) return;
    if (!next) { forgetSecrets(id); emitState(journal.update(id, { state: 'exited' })); goals.continuationFailed(id); return; }
    void start(next).then(() => { if (journal.get(id).state === 'failed') { forgetSecrets(id); goals.continuationFailed(id); } });
  };
  const goalReaders = new Set<RpcPeer>();
  const checkEnvironment = async (): Promise<NodeJS.ProcessEnv> => options.fixedCheckEnvironment ? { PATH: '/usr/local/bin:/usr/bin:/bin', HOME: homedir(), LANG: 'C.UTF-8' } : sessionEnvironment();
  const goals = new GoalLoop(journal, {
    now: options.now ?? Date.now,
    monotonic: () => performance.now(),
    session: id => { try { const session = journal.get(id); return { nodeId: session.nodeId, cwd: session.cwd, state: session.state }; } catch { return undefined; } },
    runCheck: async (check, cwd, signal, sessionId) => runCheck(check, cwd, { ...await checkEnvironment(), ACT_SESSION_ID: sessionId }, signal),
    prompt: async (id, request, details) => {
      const running = live.get(id);
      if (!running) throw new Error('Session has no live process');
      for (const data of promptInput(request, details)) running.pty.write(data);
      await delay(SUBMIT_DELAY_MS);
      if (live.get(id) !== running) throw new Error('Session has no live process');
      running.pty.write('\r');
    },
    asksPermission: id => { try { return !journal.request(id).withoutPermissionPrompts; } catch { return true; } },
    reportsToolUse: id => { try { return !journal.request(id).native; } catch { return false; } },
    canContinue: id => { try { return Boolean(continuationLaunch(journal.request(id), journal.get(id))); } catch { return false; } },
    continueSession: relaunch,
    changed: goal => { for (const reader of goalReaders) reader.notify('goal', { revision: goal.revision }); },
  }, { readyDelayMs: options.goalReadyDelayMs, instructionIntervalMs: options.goalInstructionIntervalMs, failureBackoffMs: options.goalFailureBackoffMs });
  /** The one place a session's turn signals arrive: its goal loop hears each, and its record keeps the last, for the
   * workspace service's queued messages. */
  const turnSignal = (sessionId: string, signal: GoalSignal, conversationId?: string, background: BackgroundWork[] = []) => {
    goals.signal(sessionId, signal, conversationId, background);
    let session: SessionRecord;
    try { session = journal.get(sessionId); } catch { return; }
    const turn = nextTurn(session.turn, signal, background, new Date().toISOString());
    if (turn) emitState(journal.update(sessionId, { turn }));
  };
  const goalTimer = setInterval(() => goals.tick(), options.goalTickMs ?? 60_000);
  goalTimer.unref();
  const subscriptions = new Map<RpcPeer, Map<string, (event: SessionEvent) => void>>();
  /** The last input to or output from any session; a supervisor that just started counts as active. */
  let lastActivityAt = Date.now();
  const outputShapes = new Map<string, string>();
  const hookReaders = new Set<RpcPeer>();
  const watched = (sessionId: string) => { for (const attached of subscriptions.values()) if (attached.has(sessionId)) return true; return false; };
  const server = await serveLocal(paths.socket, paths.secret, async (method, input, peer) => {
    if (closing) throw new Error('Session supervisor is shutting down');
    switch (method) {
      case 'hello': return { protocol: SUPERVISOR_PROTOCOL, service: 'sessions', instanceId, pid: process.pid };
      case 'diagnostics.configure': { const policy = logPolicySchema.parse(input); publishLogPolicy(policy); return policy; }
      case 'recordings.list': {
        const page = journal.recordings(recordingsSchema.parse(input).before);
        for (const entry of page.recordings) {
          const cached = existsSync(spoolPath(entry.id)) || existsSync(spoolPath(entry.id) + '.tmp');
          if (entry.deletedAt) entry.cleanupPending = cached;
          else entry.hasOutput ||= cached;
        }
        return page;
      }
      case 'recordings.delete': {
        const { sessionId } = deleteRecordingSchema.parse(input);
        if (live.has(sessionId)) throw Object.assign(new Error('Stop the session before deleting its recording'), { code: 'SESSION_RUNNING' });
        const session = journal.deleteRecording(sessionId);
        deletedRecordings.add(sessionId); clearTimeout(buffers.get(sessionId)?.timer); buffers.delete(sessionId);
        const cleanupPending = cleanRecordingCache(sessionId); emitState(session);
        return { session, cleanupPending };
      }
      case 'sessions.list': return journal.list().map(session => personInput.has(session.id) ? { ...session, personInputAt: personInput.get(session.id) } : session);
      case 'sessions.managed': return journal.managed(managedSessionsSchema.parse(input).view);
      case 'sessions.page': return journal.page(sessionPageSchema.parse(input));
      case 'sessions.manage': {
        const { sessionId, action, preservePids } = manageSessionSchema.parse(input), session = journal.manage(sessionId, action);
        emitState(session);
        if (action === 'archive' && session.stopOnArchive) { goals.sessionStopped(sessionId); return stop(sessionId, preservePids); }
        return session;
      }
      case 'sessions.read': {
        const { sessionId, after, history, through, tail } = readSessionSchema.parse(input);
        if (history) {
          const buffer = bufferFor(sessionId);
          const session = record(sessionId), end = Math.min(buffer.sequence, session.displayThroughSequence ?? Infinity, through ?? Infinity);
          // A tail read skips older output beyond its byte budget; later pages continue by sequence.
          const start = tail ? journal.replayStart(sessionId, after ?? 0, end, tail, buffer.pending) : undefined;
          const chunks = journal.history(sessionId, start ? start.sequence - 1 : after ?? 0, end, buffer.pending), last = chunks.at(-1)?.sequence ?? Math.min(after ?? 0, end);
          if (start && chunks[0]?.sequence === start.sequence) chunks[0] = { sequence: start.sequence, data: start.prefix + chunks[0].data.slice(start.offset) };
          return { session, chunks, firstSequence: chunks[0]?.sequence ?? last + 1, lastSequence: last, recordingEnd: Math.min(buffer.sequence, session.displayThroughSequence ?? Infinity), hasMore: last < end, truncated: !session.recordingComplete && !session.recordingDeletedAt, ...(start ? { replayFrom: start.sequence } : {}) } satisfies SessionSnapshot;
        }
        const current = snapshot(sessionId);
        if (after !== undefined) current.chunks = current.chunks.filter(chunk => chunk.sequence > after);
        return current;
      }
      case 'sessions.launch': {
        const request = launchSchema.parse(input);
        if (!isAbsolute(request.executable) || !isAbsolute(request.cwd)) throw new Error('Executable and working directory must be absolute paths');
        if (request.files && !FOLDER_SESSION_ID.test(request.sessionId)) throw new Error('A launch with files needs a session id that can name a folder');
        // Deduplicate before any external action. Lost/failed IDs never relaunch silently.
        const reservation = journal.reserve(request);
        if (!reservation.fresh) return snapshot(reservation.session.id);
        if (secretEnvironments.has(request.sessionId)) journal.update(request.sessionId, { launchedWithSecrets: true });
        goals.sessionLaunched(request.sessionId, request.nodeId);
        await start(request);
        return snapshot(request.sessionId);
      }
      case 'sessions.attach': {
        const { sessionId } = sessionIdSchema.parse(input); const current = snapshot(sessionId);
        let attached = subscriptions.get(peer);
        if (!attached) {
          attached = new Map(); subscriptions.set(peer, attached);
          peer.onClose(() => { for (const handler of subscriptions.get(peer)?.values() ?? []) events.off('session', handler); subscriptions.delete(peer); });
        }
        if (!attached.has(sessionId)) {
          const handler = (event: SessionEvent) => { if ((event.kind === 'output' ? event.sessionId : event.session.id) === sessionId) peer.notify('session', event); };
          attached.set(sessionId, handler); events.on('session', handler);
        }
        return current;
      }
      case 'sessions.detach': {
        const { sessionId } = sessionIdSchema.parse(input); const handler = subscriptions.get(peer)?.get(sessionId);
        if (handler) events.off('session', handler); subscriptions.get(peer)?.delete(sessionId); return {};
      }
      case 'sessions.input': { const request = inputSchema.parse(input), running = live.get(request.sessionId); if (!running) throw new Error('Session has no live process'); if (journal.get(request.sessionId).readOnly) throw new Error('One-off analysis sessions do not accept terminal input');
        if (request.source === 'user' && request.encoding !== 'binary' && isDecisiveInput(request.data)) { decisive.set(request.sessionId, { at: Date.now(), sequence: bufferFor(request.sessionId).sequence }); goals.personTyped(request.sessionId); }
        if (request.source === 'user') personInput.set(request.sessionId, Date.now());
        if (request.source === 'user' && request.encoding !== 'binary') personLines.typed(request.sessionId, request.data);
        if (request.source === 'user' && request.encoding !== 'binary') {
          const keys = typedKeys.get(request.sessionId) ?? ctrlCQuit(); typedKeys.set(request.sessionId, keys);
          keys.typed(request.data, Date.now());
        }
        lastActivityAt = Date.now();
        running.pty.write(request.encoding === 'binary' ? Buffer.from(request.data, 'latin1') : request.data); return {}; }
      case 'sessions.inject': {
        const request = injectSchema.parse(input), driver = drivers.get(request.sessionId);
        if (!driver || !live.has(request.sessionId)) throw Object.assign(new Error('This session has no live Codex conversation'), { code: 'SESSION_NOT_NATIVE' });
        await driver.inject(request.instructions, request.context); return {};
      }
      case 'sessions.rename': {
        const request = renameSchema.parse(input), driver = drivers.get(request.sessionId);
        if (!driver || !live.has(request.sessionId)) throw Object.assign(new Error('This session has no live Codex conversation'), { code: 'SESSION_NOT_NATIVE' });
        await driver.rename(request.name); return {};
      }
      case 'sessions.resize': { const request = resizeSchema.parse(input), running = live.get(request.sessionId); if (!running) throw new Error('Session has no live process'); running.pty.resize(request.cols, request.rows); return journal.update(request.sessionId, { cols: request.cols, rows: request.rows }); }
      case 'sessions.stop': { const request = stopSessionSchema.parse(input); goals.sessionStopped(request.sessionId); return stop(request.sessionId, request.preservePids); }
      case 'hooks.report': {
        const { sessionId, event } = hookReportSchema.parse(input), sequence = journal.journalHook(sessionId, event);
        for (const reader of hookReaders) reader.notify('hook', { sequence });
        const turn = hookGoalSignal(event), conversation = goalSignalSchema.shape.conversationId.safeParse(event.nativeSessionId);
        if (turn) turnSignal(sessionId, turn, conversation.success ? conversation.data : undefined, runningBackgroundWork(event));
        return REPLIED_HOOKS.includes(String(event.event)) ? journal.takeHookReply(sessionId) : {};
      }
      case 'hooks.subscribe': if (!hookReaders.has(peer)) { hookReaders.add(peer); peer.onClose(() => { hookReaders.delete(peer); }); } return {};
      case 'hooks.read': { const { after, limit } = hookReadSchema.parse(input ?? {}); return { journalId: journal.hookJournalId(), droppedThrough: journal.hookDroppedThrough(), events: journal.hookEvents(after, limit), acknowledgedThrough: journal.hookAcknowledgedThrough() }; }
      case 'hooks.acknowledge': journal.acknowledgeHooks(hookAcknowledgeSchema.parse(input).through); return {};
      case 'hooks.reply': { const { sessionId, reply } = hookReplySchema.parse(input); journal.holdHookReply(sessionId, reply); return {}; }
      case 'goals.set': return goals.set(goalSetSchema.parse(input));
      case 'goals.resume': return goals.resumeGoal(goalSessionSchema.parse(input).sessionId);
      case 'goals.confirm': return goals.confirm(goalSessionSchema.parse(input).sessionId);
      case 'goals.stop': return goals.stop(goalSessionSchema.parse(input).sessionId) ?? null;
      case 'goals.status': return goals.status(goalSessionSchema.parse(input).sessionId) ?? null;
      case 'goals.signal': { const { sessionId, signal, conversationId, background } = goalSignalSchema.parse(input); turnSignal(sessionId, signal, conversationId, background); return {}; }
      case 'goals.list': return { journalId: journal.goalJournalId(), goals: goals.list(goalListSchema.parse(input ?? {}).after) };
      case 'goals.subscribe': if (!goalReaders.has(peer)) { goalReaders.add(peer); peer.onClose(() => { goalReaders.delete(peer); }); } return {};
      case 'conversations.follow': { const { sessionId, nativeSessionId } = conversationFollowSchema.parse(input); ownFolder(directory, ['agent-launches', sessionId]); followConversation(directory, sessionId, nativeSessionId); return {}; }
      case 'secrets.provide': {
        // The whole set replaces the one held: a changed value is used from the next start, a withdrawn one is gone.
        const { sessionId, environment } = secretsProvideSchema.parse(input);
        secretEnvironments.set(sessionId, environment); providedAt.set(sessionId, Date.now());
        pruneSecrets(); saveSecrets();
        continueWithSecrets(sessionId);
        // A set whose launch never comes is not kept.
        if (!sessionKnown(sessionId)) setTimeout(() => { if (pruneSecrets()) saveSecrets(); }, unclaimedSecretsMs + 10).unref();
        return {};
      }
      case 'secrets.names': return { names: Object.keys(secretEnvironments.get(sessionIdSchema.parse(input).sessionId) ?? {}).sort() };
      case 'secrets.run': {
        const request = secretsRunSchema.parse(input);
        if (!isAbsolute(request.argv[0]) || !isAbsolute(request.cwd)) throw new Error('The program and its folder must be absolute paths');
        const result = await runCheck({ argv: request.argv, timeoutSeconds: request.timeoutSeconds }, request.cwd, { ...await checkEnvironment(), ...secretEnvironments.get(request.sessionId) });
        return { exitCode: result.exitCode };
      }
      case 'machine.activity': {
        const stopping = journal.machineStopping();
        return { lastActivityAt: new Date(lastActivityAt).toISOString(), goalRunning: goals.list().some(goal => goal.state === 'running'),
          clientsAttached: [...subscriptions.values()].some(attached => attached.size > 0), ...(stopping ? { stopping } : {}) } satisfies MachineActivity;
      }
      case 'machine.stopping': {
        const notice = machineStoppingSchema.parse(input);
        if (journal.machineStopping()?.stopsAt !== notice.stopsAt) journal.noteMachineStopping({ ...notice, notedAt: new Date().toISOString() });
        goals.machineStopping(notice.stopsAt);
        return {};
      }
      case 'admin.shutdown': setTimeout(() => { void close(); }, 50); return {};
      default: throw new Error('Unknown supervisor method');
    }
  }).catch(error => { clearInterval(goalTimer); goals.close(); journal.close(); throw error; });
  if (pruneSecrets()) saveSecrets();
  goals.resume();
  async function close() {
    if (closing) return; closing = true;
    clearInterval(goalTimer); goals.close();
    await Promise.allSettled([...launches]);
    await Promise.all([...live.keys()].map(id => stop(id)));
    await Promise.all([...live.values()].map(session => session.ended));
    for (const id of buffers.keys()) flush(id);
    await server.close(); journal.close();
  }
  return { close, instanceId };
}
