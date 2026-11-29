import { execFile, spawn } from 'node:child_process';
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { accessSync, constants, statSync } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';
import { homedir } from 'node:os';
import * as z from 'zod/v4';
import { credentialStore, secretCredentialService } from '../provider-runtime/keychain.ts';
import type { CredentialStore } from '../provider-runtime/keychain.ts';
import { secretNameRefusal, secretNameSchema, secretValueSchema } from '../core/secret-names.ts';
import type { SecretEnvironment } from '../core/secret-names.ts';
import type { PluginStorage } from '../plugin-sdk/host.ts';
import { sessionEnvironment } from '../session-runtime/session-environment.ts';
import type { WorkspaceCommand, WorkspaceControl, WorkspaceState } from '../core/control.ts';
import { findById } from '../../src/graph/lookup.ts';
import { isArchived } from '../../src/graph/archive.ts';
import type { GraphNode } from '../../src/graph/graph.ts';

/** The workspace store's rows for secrets: names, sources, notes and grants. Values are never among them. */
export const SECRETS_STORAGE = 'host.secrets';
const SECRETS = 'secrets', LAUNCHES = 'launches', REQUESTS = 'requests', PLACEMENTS = 'placements';
/** The keychain item that holds this installation's key for marking reviewed commands. */
const CONFIRMATION_SERVICE = 'dev.agentcraftingtable.secret-confirmation';
/** How many requests one item may have open. */
const MAX_OPEN_REQUESTS = 5;
/** How long a command source may run, and how much it may print. */
export const SECRET_COMMAND_TIMEOUT_MS = 10_000;
export const SECRET_COMMAND_OUTPUT_BYTES = 64 * 1024;
/** The fixed reasons a secret did not resolve. Nothing a command printed, and no error text, is ever given. */
/** `not accepted for this box` is no longer given; launch records written before keep it. */
export const SECRET_MISSING_REASONS = ['not in keychain', 'keychain unavailable', 'command not confirmed', 'command failed', 'timed out', 'output too long', 'printed nothing', 'not a single line', 'not a usable value', 'not delivered', 'not accepted for this box'] as const;
export type SecretMissingReason = typeof SECRET_MISSING_REASONS[number];

const id = z.string().min(1).max(200);
const argvSchema = z.array(z.string().min(1).max(4096)).min(1).max(100);
const grantSchema = z.object({ kind: z.enum(['project', 'agent']), nodeId: id }).strict();
export type SecretGrant = z.infer<typeof grantSchema>;
const sourceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('keychain') }).strict(),
  /** `confirmation` marks the exact argument list the person reviewed, its program a full path, signed with this
   * installation's key, kept in the keychain; without a valid one the command never runs. `confirmed` is an older
   * plain mark and counts for nothing. */
  z.object({ kind: z.literal('command'), argv: argvSchema, confirmation: z.string().max(128).optional(), confirmed: z.boolean().optional() }).strict(),
]);
const secretRecordSchema = z.object({ id: z.string().uuid(), name: secretNameSchema, note: z.string().max(500), source: sourceSchema, grants: z.array(grantSchema).max(500), createdAt: z.number() }).strict();
export type SecretRecord = z.infer<typeof secretRecordSchema>;
const launchRecordSchema = z.object({ at: z.number(), resolved: z.array(z.string()), missing: z.array(z.object({ name: z.string(), reason: z.enum(SECRET_MISSING_REASONS) })) });
export type SecretLaunchRecord = z.infer<typeof launchRecordSchema>;
const requestRecordSchema = z.object({ id: z.string().uuid(), nodeId: id, name: secretNameSchema, reason: z.string().max(500), at: z.number() });
export type SecretRequestRecord = z.infer<typeof requestRecordSchema>;

/** The largest value the app keeps in the keychain itself. */
export const KEYCHAIN_VALUE_BYTES = 4096;
/** A value kept in the keychain comes back exactly as typed only when it is one line without control characters: the
 * store's read command prints other bytes in another form. */
const keychainValueSchema = secretValueSchema.refine(value => !/\p{Cc}/u.test(value) && Buffer.byteLength(value) <= KEYCHAIN_VALUE_BYTES,
  'A keychain value is one line without line breaks or control characters, at most 4 KB. For a multi-line value such as a key file, use a command source that prints it.');
/** Output as a value: one trailing line break is the printer's, the rest is the value, which must be one line. */
export function singleLine(output: string): { value: string } | { reason: SecretMissingReason } {
  const value = output.replace(/\r?\n$/, '');
  if (!value) return { reason: 'printed nothing' };
  if (/[\r\n\0]/.test(value)) return { reason: 'not a single line' };
  return secretValueSchema.safeParse(value).success ? { value } : { reason: 'not a usable value' };
}
/** What a secret's source is changed to: a value to keep in the keychain, or a command. */
export const secretSourceInputSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('keychain'), value: keychainValueSchema }).strict(),
  z.object({ kind: z.literal('command'), argv: argvSchema }).strict(),
]);
export type SecretSourceInput = z.infer<typeof secretSourceInputSchema>;

/** The keychain as secrets use it: one item per secret, written with the value on standard input, never as an argument. */
export interface SecretKeychain {
  /** The value, or undefined when there is no such item. Throws when the keychain cannot be asked. */
  read(service: string, signal: AbortSignal): Promise<string | undefined>;
  write(service: string, value: string): Promise<void>;
  delete(service: string): Promise<void>;
}
export function osSecretKeychain(store: CredentialStore = credentialStore()): SecretKeychain {
  const run = (args: string[], input?: string) => new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
    const child = spawn(store.executable, args, { shell: false, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout!.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
    child.stderr!.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', code => resolve({ code, stdout, stderr }));
    if (input !== undefined) child.stdin!.end(input);
  });
  return {
    read: (service, signal) => new Promise((resolve, reject) => {
      execFile(store.executable, store.readArguments(service), { signal, timeout: SECRET_COMMAND_TIMEOUT_MS, maxBuffer: SECRET_COMMAND_OUTPUT_BYTES, encoding: 'utf8' }, (error, stdout) => {
        if (!error) { resolve(stdout); return; }
        if (typeof (error as { code?: unknown }).code === 'number') { resolve(undefined); return; }
        reject(new Error('keychain unavailable'));
      });
    }),
    async write(service, value) {
      if (!store.writeCommand) throw new Error(`The app cannot keep a value in ${store.name} on this system. Use a command source instead.`);
      const { arguments: args, input } = store.writeCommand(service, value), result = await run(args, input);
      if (result.code !== 0 || result.stderr.trim()) throw new Error(`The value could not be kept in ${store.name}.`);
    },
    async delete(service) {
      if (!store.deleteArguments) return;
      const result = await run(store.deleteArguments(service));
      // An item that is not there is deleted already (macOS says so with exit code 44).
      if (result.code !== 0 && result.code !== 44) throw new Error(`The value could not be deleted from ${store.name}.`);
    },
  };
}

/** Runs a command source's argument list without a shell, with a timeout and an output cap. Its trimmed standard output is
 * the value; anything else it does is reported only as one of the fixed reasons. */
export function runSecretCommand(argv: readonly string[], options: { env: NodeJS.ProcessEnv; cwd: string; timeoutMs?: number; maxBytes?: number }): Promise<{ value: string } | { reason: SecretMissingReason }> {
  const timeoutMs = options.timeoutMs ?? SECRET_COMMAND_TIMEOUT_MS, maxBytes = options.maxBytes ?? SECRET_COMMAND_OUTPUT_BYTES;
  return new Promise(resolve => {
    let settled = false, bytes = 0;
    const chunks: Buffer[] = [];
    const finish = (result: { value: string } | { reason: SecretMissingReason }) => { if (settled) return; settled = true; clearTimeout(timer); resolve(result); };
    let child: ReturnType<typeof spawn>;
    try { child = spawn(argv[0], argv.slice(1), { cwd: options.cwd, env: options.env, shell: false, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'ignore'] }); }
    catch { finish({ reason: 'command failed' }); return; }
    const end = () => { try { if (child.pid) process.kill(process.platform === 'win32' ? child.pid : -child.pid, 'SIGKILL'); } catch { /* Already ended. */ } };
    const timer = setTimeout(() => { end(); finish({ reason: 'timed out' }); }, timeoutMs);
    child.stdout!.on('data', (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > maxBytes) { end(); finish({ reason: 'output too long' }); return; }
      chunks.push(chunk);
    });
    child.on('error', () => finish({ reason: 'command failed' }));
    child.on('close', code => {
      // Whatever the command left running ends with it.
      end();
      if (code !== 0) { finish({ reason: 'command failed' }); return; }
      finish(singleLine(Buffer.concat(chunks).toString('utf8')));
    });
  });
}

/** A secret as Settings and the agent's tools see it: never its value. */
export interface SecretView { id: string; name: string; note: string; source: { kind: 'keychain' } | { kind: 'command'; argv: string[]; confirmed: boolean }; grants: SecretGrant[] }
export interface SecretResolution { environment: SecretEnvironment; resolved: string[]; missing: { name: string; reason: SecretMissingReason }[] }
export interface SecretStoreOptions {
  keychain: SecretKeychain;
  /** Runs a confirmed command source. */
  runCommand?: (argv: string[]) => Promise<{ value: string } | { reason: SecretMissingReason }>;
  now?: () => number;

  /** The PATH a bare program name of a command is looked up on; by default the one agents get. */
  commandSearchPath?: () => Promise<string | undefined>;
}
const executable = (path: string) => { try { accessSync(path, constants.X_OK); return statSync(path).isFile(); } catch { return false; } };

/** The one store of secrets (SECRET-01, -02): records in the workspace store, values in the keychain or behind a command. */
export class SecretStore {
  private storage: PluginStorage;
  private keychain: SecretKeychain;
  private runCommand: (argv: string[]) => Promise<{ value: string } | { reason: SecretMissingReason }>;
  private now: () => number;
  private confirmationKey?: Promise<Buffer>;
  private commandSearchPath: () => Promise<string | undefined>;
  constructor(storage: PluginStorage, options: SecretStoreOptions) {
    this.commandSearchPath = options.commandSearchPath ?? (async () => (await sessionEnvironment()).PATH);
    this.storage = storage; this.keychain = options.keychain; this.now = options.now ?? Date.now;
    this.runCommand = options.runCommand ?? (async argv => runSecretCommand(argv, { env: await sessionEnvironment(), cwd: homedir() }));
  }
  records(): SecretRecord[] {
    return this.storage.list(SECRETS).flatMap(row => { const parsed = secretRecordSchema.safeParse(row.value); return parsed.success ? [parsed.data] : []; })
      .sort((a, b) => a.name.localeCompare(b.name));
  }
  async list(): Promise<SecretView[]> { return Promise.all(this.records().map(async record => view(record, await this.reviewed(record)))); }
  /** This installation's key for marking reviewed commands, read from the keychain or made there on first use. */
  private key(create: boolean) {
    const made = this.confirmationKey ?? (async () => {
      const kept = await this.keychain.read(CONFIRMATION_SERVICE, AbortSignal.timeout(SECRET_COMMAND_TIMEOUT_MS)).catch(() => undefined);
      if (kept && /^[0-9a-f]{64}$/.test(kept.trim())) return Buffer.from(kept.trim(), 'hex');
      if (!create) throw new Error('No review key yet.');
      const key = randomBytes(32);
      await this.keychain.write(CONFIRMATION_SERVICE, key.toString('hex'));
      return key;
    })();
    this.confirmationKey = made.catch(error => { this.confirmationKey = undefined; throw error; });
    return this.confirmationKey;
  }
  private async mark(secretId: string, argv: readonly string[], create = false) {
    return createHmac('sha256', await this.key(create)).update(JSON.stringify([secretId, argv])).digest('hex');
  }
  /** Whether the person reviewed this record's command as it is now, on this installation. */
  private async reviewed(record: SecretRecord) {
    if (record.source.kind !== 'command' || !record.source.confirmation || !isAbsolute(record.source.argv[0])) return false;
    let expected: Buffer;
    try { expected = Buffer.from(await this.mark(record.id, record.source.argv)); } catch { return false; }
    const actual = Buffer.from(record.source.confirmation);
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  }
  private get(secretId: string) {
    const parsed = secretRecordSchema.safeParse(this.storage.get(SECRETS, secretId)?.value);
    if (!parsed.success) throw new Error('No such secret.');
    return parsed.data;
  }
  /** The argument list with its program as a full path, found now, so the review names the program that will run. */
  private async boundCommand(argv: string[]) {
    const [program, ...rest] = argv;
    if (isAbsolute(program)) { if (!executable(program)) throw new Error(`${program} is not found or cannot be run.`); return argv; }
    if (program.includes('/') || program.includes('\\')) throw new Error(`Give ${program} as a full path, or a program name found on the PATH agents get.`);
    const found = ((await this.commandSearchPath()) ?? '').split(delimiter).filter(isAbsolute).map(folder => join(folder, program)).find(executable);
    if (!found) throw new Error(`${program} is not found on the PATH agents get. Give its full path.`);
    return [found, ...rest];
  }
  private async put(record: SecretRecord) { this.storage.put(SECRETS, record.id, secretRecordSchema.parse(record)); return view(record, await this.reviewed(record)); }
  async add(input: { name: string; note?: string; source: SecretSourceInput }) {
    const refusal = secretNameRefusal(input.name);
    if (refusal) throw new Error(refusal);
    const existing = this.records().find(record => record.name.toUpperCase() === input.name.toUpperCase());
    if (existing) throw new Error(`A secret named ${existing.name} already exists.`);
    const parsed = secretSourceInputSchema.parse(input.source), secretId = randomUUID();
    const source = parsed.kind === 'command' ? { ...parsed, argv: await this.boundCommand(parsed.argv) } : parsed;
    if (source.kind === 'keychain') await this.keychain.write(secretCredentialService(secretId), source.value);
    return this.put({ id: secretId, name: input.name, note: (input.note ?? '').slice(0, 500), source: source.kind === 'keychain' ? { kind: 'keychain' } : { kind: 'command', argv: source.argv }, grants: [], createdAt: this.now() });
  }
  /** Changes a note or a source. A command source that changes is unconfirmed again; one that stays the same keeps its confirmation. */
  async update(secretId: string, input: { note?: string; source?: SecretSourceInput }) {
    const record = this.get(secretId);
    let source = record.source;
    if (input.source) {
      const parsed = secretSourceInputSchema.parse(input.source), next = parsed.kind === 'command' ? { ...parsed, argv: await this.boundCommand(parsed.argv) } : parsed;
      if (next.kind === 'keychain') { await this.keychain.write(secretCredentialService(secretId), next.value); source = { kind: 'keychain' }; }
      else source = record.source.kind === 'command' && sameArguments(record.source.argv, next.argv) ? record.source : { kind: 'command', argv: next.argv };
      if (record.source.kind === 'keychain' && next.kind === 'command') await this.keychain.delete(secretCredentialService(secretId)).catch(() => {});
    }
    return this.put({ ...record, source, ...(input.note === undefined ? {} : { note: input.note.slice(0, 500) }) });
  }
  /** The person has read `argv` and lets it run. It must be the argument list the secret holds now. */
  async confirm(secretId: string, argv: string[]) {
    const record = this.get(secretId);
    if (record.source.kind !== 'command' || !sameArguments(record.source.argv, argv)) throw new Error('This command changed since it was shown. Review it again.');
    let confirmation: string;
    try { confirmation = await this.mark(record.id, record.source.argv, true); }
    catch { throw new Error('The review cannot be kept: the app needs its key in the keychain, which is not available here.'); }
    return this.put({ ...record, source: { kind: 'command', argv: record.source.argv, confirmation } });
  }
  /** Deletes a keychain value first: a value that cannot be deleted keeps its secret, and the failure is said. */
  async remove(secretId: string) {
    const record = this.get(secretId);
    if (record.source.kind === 'keychain') await this.keychain.delete(secretCredentialService(secretId));
    this.storage.delete(SECRETS, secretId);
  }
  async grant(secretId: string, grant: SecretGrant) {
    const record = this.get(secretId), parsed = grantSchema.parse(grant);
    if (record.grants.some(existing => existing.kind === parsed.kind && existing.nodeId === parsed.nodeId)) return view(record, await this.reviewed(record));
    return this.put({ ...record, grants: [...record.grants, parsed] });
  }
  async withdraw(secretId: string, grant: SecretGrant) {
    const record = this.get(secretId);
    return this.put({ ...record, grants: record.grants.filter(existing => !(existing.kind === grant.kind && existing.nodeId === grant.nodeId)) });
  }
  /** The secrets granted to an agent item: its own grants and its project's. */
  grantedTo(nodeId: string, projectId?: string) {
    return this.records().filter(record => record.grants.some(grant => grant.kind === 'agent' ? grant.nodeId === nodeId : grant.nodeId === projectId));
  }
  /** One secret's value now, or the fixed reason it has none. */
  async resolveOne(record: SecretRecord, signal: AbortSignal = AbortSignal.timeout(SECRET_COMMAND_TIMEOUT_MS * 2)): Promise<{ value: string } | { reason: SecretMissingReason }> {
    if (record.source.kind === 'command') return await this.reviewed(record) ? this.runCommand(record.source.argv) : { reason: 'command not confirmed' };
    let output: string | undefined;
    try { output = await this.keychain.read(secretCredentialService(record.id), signal); } catch { return { reason: 'keychain unavailable' }; }
    if (output === undefined) return { reason: 'not in keychain' };
    const result = singleLine(output);
    return 'reason' in result && result.reason === 'printed nothing' ? { reason: 'not in keychain' } : result;
  }
  /** Re-read in Settings: resolved, or the short reason, never the value. */
  async check(secretId: string) {
    const result = await this.resolveOne(this.get(secretId));
    return 'value' in result ? { resolved: true as const } : { resolved: false as const, reason: result.reason };
  }
  /** Every secret granted to the item, resolved now; undefined when nothing is granted to it. */
  async resolve(nodeId: string, projectId?: string): Promise<SecretResolution | undefined> {
    const granted = this.grantedTo(nodeId, projectId);
    if (!granted.length) return undefined;
    const results = await Promise.all(granted.map(record => this.resolveOne(record)));
    const resolution: SecretResolution = { environment: {}, resolved: [], missing: [] };
    granted.forEach((record, index) => {
      const result = results[index];
      if ('value' in result) { resolution.environment[record.name] = result.value; resolution.resolved.push(record.name); }
      else resolution.missing.push({ name: record.name, reason: result.reason });
    });
    return resolution;
  }
  /** What the item's last launch got: the names that resolved and those that did not, with their reasons. */
  recordLaunch(nodeId: string, resolution: SecretResolution | undefined) {
    if (!resolution) { this.storage.delete(LAUNCHES, nodeId); return; }
    this.storage.put(LAUNCHES, nodeId, { at: this.now(), resolved: resolution.resolved, missing: resolution.missing });
  }
  lastLaunch(nodeId: string): SecretLaunchRecord | undefined {
    const parsed = launchRecordSchema.safeParse(this.storage.get(LAUNCHES, nodeId)?.value);
    return parsed.success ? parsed.data : undefined;
  }
  request(nodeId: string, name: string, reason: string) {
    const record: SecretRequestRecord = { id: randomUUID(), nodeId, name: secretNameSchema.parse(name), reason: reason.replace(/[\p{Cc}\p{Cf}]/gu, '').slice(0, 500), at: this.now() };
    const open = this.requests().filter(existing => existing.nodeId === nodeId), pending = open.find(existing => existing.name === record.name);
    if (pending) { this.storage.put(REQUESTS, pending.id, { ...pending, reason: record.reason, at: record.at }); return { ...pending, reason: record.reason, at: record.at }; }
    if (open.length >= MAX_OPEN_REQUESTS) throw new Error('This item already has five requests the person has not answered. Wait for an answer.');
    this.storage.put(REQUESTS, record.id, record); return record;
  }
  /** The project the person last put an agent item in (null: in none); undefined for an item nobody has moved since
   * this record began, which counts as placed where it is. */
  placement(nodeId: string): string | null | undefined {
    const value = this.storage.get(PLACEMENTS, nodeId)?.value as { projectId?: unknown } | undefined;
    return value === undefined ? undefined : typeof value.projectId === 'string' ? value.projectId : null;
  }
  place(nodeId: string, projectId: string | null) { this.storage.put(PLACEMENTS, nodeId, { projectId }); }
  /** Drops the requests of items that are gone or archived. */
  forgetRequests(keep: (nodeId: string) => boolean) { for (const request of this.requests()) if (!keep(request.nodeId)) this.storage.delete(REQUESTS, request.id); }
  requests(): SecretRequestRecord[] {
    return this.storage.list(REQUESTS).flatMap(row => { const parsed = requestRecordSchema.safeParse(row.value); return parsed.success ? [parsed.data] : []; }).sort((a, b) => a.at - b.at);
  }
  /** Answers a request: a grant of `secretId` to the asking item, or a refusal without one. */
  async answer(requestId: string, secretId?: string) {
    const request = this.requests().find(entry => entry.id === requestId);
    if (!request) throw new Error('This request was already answered.');
    if (secretId) await this.grant(secretId, { kind: 'agent', nodeId: request.nodeId });
    this.storage.delete(REQUESTS, requestId);
    return request;
  }
}

const sameArguments = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((argument, index) => argument === b[index]);
const view = (record: SecretRecord, reviewed: boolean): SecretView => ({ id: record.id, name: record.name, note: record.note, source: record.source.kind === 'keychain' ? { kind: 'keychain' } : { kind: 'command', argv: [...record.source.argv], confirmed: reviewed }, grants: record.grants.map(grant => ({ ...grant })) });

const secretId = z.string().uuid();
const settingsOperationSchema = z.discriminatedUnion('operation', [
  z.object({ operation: z.literal('list') }).strict(),
  z.object({ operation: z.literal('add'), name: z.string().max(200), note: z.string().max(500).optional(), source: secretSourceInputSchema }).strict(),
  z.object({ operation: z.literal('update'), secretId, note: z.string().max(500).optional(), source: secretSourceInputSchema.optional() }).strict(),
  z.object({ operation: z.literal('confirm'), secretId, argv: argvSchema }).strict(),
  z.object({ operation: z.enum(['check', 'remove']), secretId }).strict(),
  z.object({ operation: z.enum(['grant', 'withdraw']), secretId, kind: grantSchema.shape.kind, nodeId: id }).strict(),
  z.object({ operation: z.literal('answer'), requestId: z.string().uuid(), secretId: secretId.optional() }).strict(),
  /** The person lets an item have the secrets of the project it is in now. */
  z.object({ operation: z.literal('place'), nodeId: id }).strict(),
]);
const agentOperationSchema = z.discriminatedUnion('operation', [
  z.object({ operation: z.literal('list'), agentNodeId: id }).strict(),
  z.object({ operation: z.literal('request'), agentNodeId: id, name: z.string().max(200), reason: z.string().trim().min(1).max(500) }).strict(),
]);
/** What an agent's secrets_request is answered: never a value. */
export const SECRET_REQUEST_ANSWER = 'The person was asked in the app. If they grant it, the secret is an environment variable of your sessions from the next launch on; this tool never returns a value.';

/**
 * Secrets on the map: what a launch of an agent item gets and how the item shows what it missed (SECRET-04, -08), the
 * Settings page's operations (SECRET-03) and the agent's own list and requests (SECRET-06).
 */
export class AgentSecrets {
  readonly store: SecretStore;
  private control: WorkspaceControl;
  private changed: () => Promise<void>;
  /** Told which agent items' running sessions need their current set again, after secrets, grants or placements changed. */
  private updated: (nodeIds: string[]) => void;
  constructor(store: SecretStore, control: WorkspaceControl, changed: () => Promise<void>, updated: (nodeIds: string[]) => void = () => {}) {
    this.store = store; this.control = control; this.changed = changed; this.updated = updated;
    control.guard((before, after, actor) => { this.recordPlacements(before, after, actor); return undefined; });
  }
  /** Agent items an agent asked the service to create: the person did not put them where they land. */
  private agentPlaced = new Set<string>();
  placedByAgent(nodeId: string, placing = true) { if (placing) this.agentPlaced.add(nodeId); else this.agentPlaced.delete(nodeId); }
  /** Project grants follow the project the person put an item in (SECRET-09). A change of an agent item's project by the
   * person records it; one by an agent or automation leaves the person's choice recorded, so the new project's grants
   * wait and the old one's no longer apply. */
  private recordPlacements(before: WorkspaceState, after: WorkspaceState, actor: { kind: string }) {
    for (const node of after.nodes) {
      if (findById(after.resources, node.resourceId)?.pluginId !== 'agent.session') continue;
      const previous = findById(before.nodes, node.id);
      if (previous && previous.projectId === node.projectId) continue;
      if (actor.kind === 'user' && !this.agentPlaced.has(node.id)) this.store.place(node.id, node.projectId ?? null);
      else if (this.store.placement(node.id) === undefined) this.store.place(node.id, previous ? previous.projectId ?? null : null);
    }
  }
  /** The project whose grants an item gets: its own while the person put it there, none otherwise. */
  private grantedProject(state: WorkspaceState, node: GraphNode) {
    const placed = this.store.placement(node.id);
    return placed === undefined || placed === (node.projectId ?? null) ? node.projectId : undefined;
  }
  /** Items whose current project differs from where the person put them, where either project gives secrets. */
  private waiting(state: WorkspaceState) {
    const giving = new Set(this.store.records().flatMap(record => record.grants.filter(grant => grant.kind === 'project').map(grant => grant.nodeId)));
    return state.nodes.filter(node => findById(state.resources, node.resourceId)?.pluginId === 'agent.session' && !isArchived(node, state.nodes)).filter(node => {
      const placed = this.store.placement(node.id);
      return placed !== undefined && placed !== (node.projectId ?? null) && (giving.has(node.projectId ?? '') || giving.has(placed ?? ''));
    });
  }
  private marking: Promise<void> = Promise.resolve();
  /** Resolves once the Needs me the last look raised or cleared is written. */
  settled() { return this.marking; }
  /** Needs me, once, on an item whose project secrets wait for the person; cleared once they do not. */
  private markWaiting(state: WorkspaceState) {
    const waiting = new Set(this.waiting(state).map(node => node.id));
    for (const node of state.nodes) {
      const eventId = `secrets-project:${node.id}:${node.projectId ?? ''}`;
      if (waiting.has(node.id) && node.attentionEvents?.['secrets-project'] !== eventId)
        this.marking = this.marking.then(() => this.update(node.id, current => current.attentionEvents?.['secrets-project'] === eventId ? [] : [{ type: 'attention.set', id: current.id, source: 'secrets-project', reason: 'input', note: 'Project secrets wait for you', eventId }])).catch(() => {});
      else if (!waiting.has(node.id) && node.attentionSources?.['secrets-project'])
        this.marking = this.marking.then(() => this.update(node.id, current => current.attentionSources?.['secrets-project'] ? [{ type: 'attention.set', id: current.id, source: 'secrets-project', reason: null }] : [])).catch(() => {});
    }
  }
  /** Each agent item's project and archive state as the last look saw them; undefined before the first look. */
  private placements?: Map<string, string>;
  /** Sends the running sessions of an agent item that changed project, was archived or was removed their current set. */
  observe(state: WorkspaceState) {
    const placements = new Map(state.nodes.filter(node => findById(state.resources, node.resourceId)?.pluginId === 'agent.session')
      .map(node => [node.id, `${node.projectId ?? ''}:${isArchived(node, state.nodes)}`]));
    this.markWaiting(state);
    this.store.forgetRequests(nodeId => { const node = findById(state.nodes, nodeId); return Boolean(node && !isArchived(node, state.nodes)); });
    const previous = this.placements;
    this.placements = placements;
    if (!previous) return;
    const changed = [...new Set([...previous.keys(), ...placements.keys()])].filter(id => previous.get(id) !== placements.get(id));
    if (changed.length) this.updated(changed);
  }
  /** The agent items a secret reaches through a grant: the agent ones, and the items whose granted project is a granted one. */
  private async reached(grants: readonly SecretGrant[]) {
    const state = await this.control.read();
    return [...new Set(grants.flatMap(grant => grant.kind === 'agent' ? [grant.nodeId] : state.nodes
      .filter(node => findById(state.resources, node.resourceId)?.pluginId === 'agent.session' && this.grantedProject(state, node) === grant.nodeId).map(node => node.id)))];
  }
  private grantsOf(secretId: string) { return this.store.records().find(record => record.id === secretId)?.grants ?? []; }
  /** The secrets granted to an agent item, resolved now; undefined when it has none. */
  async resolve(nodeId: string) {
    const state = await this.control.read(), node = findById(state.nodes, nodeId);
    if (!node || isArchived(node, state.nodes)) return undefined;
    return this.store.resolve(nodeId, this.grantedProject(state, node));
  }
  /** The names and source kinds of the secrets granted to an agent item, as its launches get them; never a value. */
  async granted(nodeId: string) {
    const state = await this.control.read(), node = findById(state.nodes, nodeId);
    if (!node || isArchived(node, state.nodes)) return [];
    return this.store.grantedTo(nodeId, this.grantedProject(state, node)).map(record => ({ name: record.name, source: record.source.kind }));
  }
  /** Records what a launch of the item got and says on the item which names it is missing, once per launch. */
  async launched(nodeId: string, sessionId: string, resolution: SecretResolution | undefined) {
    this.store.recordLaunch(nodeId, resolution);
    const missing = resolution?.missing.map(entry => entry.name) ?? [];
    await this.update(nodeId, node => missing.length
      ? [{ type: 'attention.set', id: node.id, source: 'secrets', reason: 'input', note: `Missing ${missing.length === 1 ? 'secret' : 'secrets'} ${missing.join(', ')}`, eventId: `secrets:${sessionId}` }]
      : node.attentionSources?.secrets ? [{ type: 'attention.set', id: node.id, source: 'secrets', reason: null }] : []);
  }
  /** The `secrets` operation of Settings → Secrets. Values go in once and never come back out. */
  async settings(input: unknown) {
    const args = settingsOperationSchema.parse(input);
    let affected: string[] = [];
    switch (args.operation) {
      case 'list': return this.listing();
      case 'check': return this.store.check(args.secretId);
      case 'add': { const added = await this.store.add({ name: args.name, note: args.note, source: args.source }); return { added, ...await this.listing() }; }
      case 'update': affected = await this.reached(this.grantsOf(args.secretId)); await this.store.update(args.secretId, { note: args.note, source: args.source }); break;
      case 'confirm': affected = await this.reached(this.grantsOf(args.secretId)); await this.store.confirm(args.secretId, args.argv); break;
      case 'remove': affected = await this.reached(this.grantsOf(args.secretId)); await this.store.remove(args.secretId); break;
      case 'grant': affected = await this.reached([{ kind: args.kind, nodeId: args.nodeId }]); await this.store.grant(args.secretId, { kind: args.kind, nodeId: args.nodeId }); break;
      case 'withdraw': affected = await this.reached([{ kind: args.kind, nodeId: args.nodeId }]); await this.store.withdraw(args.secretId, { kind: args.kind, nodeId: args.nodeId }); break;
      case 'answer': { const request = await this.store.answer(args.requestId, args.secretId); await this.showRequests(request.nodeId); if (args.secretId) affected = [request.nodeId]; break; }
      case 'place': {
        const state = await this.control.read(), node = findById(state.nodes, args.nodeId);
        if (!node) throw new Error('This item is gone.');
        this.store.place(node.id, node.projectId ?? null); this.markWaiting(await this.control.read()); await this.marking;
        affected = [node.id];
        break;
      }
    }
    if (affected.length) this.updated(affected);
    return this.listing();
  }
  /** The `agent.secrets` operation behind secrets_list and secrets_request: only for the calling agent's own item. */
  async agent(nodeId: string, input: unknown) {
    const args = agentOperationSchema.parse(input);
    if (args.agentNodeId !== nodeId) throw new Error('secrets_list and secrets_request answer only for the calling agent\u2019s own item.');
    const state = await this.control.read(), node = findById(state.nodes, nodeId), resource = findById(state.resources, node?.resourceId);
    if (!node || resource?.pluginId !== 'agent.session') throw new Error('Secrets are for agent items.');
    if (args.operation === 'request') {
      const refusal = secretNameRefusal(args.name);
      if (refusal) throw new Error(refusal);
      const request = this.store.request(nodeId, args.name, args.reason);
      await this.showRequests(nodeId);
      return { requested: request.name, answer: SECRET_REQUEST_ANSWER };
    }
    const last = this.store.lastLaunch(nodeId);
    return { secrets: this.store.grantedTo(nodeId, this.grantedProject(state, node)).map(record => {
      const missing = last?.missing.find(entry => entry.name === record.name);
      return { name: record.name, resolvedAtLastLaunch: missing ? false : last?.resolved.includes(record.name) ? true : null, ...(missing ? { reason: missing.reason } : {}) };
    }), note: 'Granted secrets are environment variables of your sessions; resolvedAtLastLaunch is null for one granted after your last launch. Never print a secret\u2019s value.' };
  }
  private async listing() {
    const state = await this.control.read();
    this.store.forgetRequests(nodeId => { const node = findById(state.nodes, nodeId); return Boolean(node && !isArchived(node, state.nodes)); });
    const live = state.nodes.filter(node => !isArchived(node, state.nodes));
    const targets = [
      ...live.filter(node => !node.resourceId && !node.projectId).map(node => ({ kind: 'project' as const, nodeId: node.id, title: node.title })),
      ...live.filter(node => findById(state.resources, node.resourceId)?.pluginId === 'agent.session').map(node => ({ kind: 'agent' as const, nodeId: node.id, title: node.title })),
    ];
    const title = (nodeId: string) => findById(state.nodes, nodeId)?.title;
    const waiting = this.waiting(state).map(node => ({ nodeId: node.id, title: node.title, projectTitle: node.projectId ? title(node.projectId) ?? 'a project' : 'no project' }));
    return { secrets: await this.store.list(), targets, requests: this.store.requests().map(request => ({ ...request, title: title(request.nodeId) ?? 'Removed item' })), waiting };
  }
  /** Needs me on an item while it has a request the person has not answered: the oldest one's name. */
  private async showRequests(nodeId: string) {
    const next = this.store.requests().find(request => request.nodeId === nodeId);
    await this.update(nodeId, node => next ? [{ type: 'attention.set', id: node.id, source: 'secret-request', reason: 'input', note: `Asks for secret ${next.name}`, eventId: `secret-request:${next.id}` }]
      : node.attentionSources?.['secret-request'] ? [{ type: 'attention.set', id: node.id, source: 'secret-request', reason: null }] : []);
  }
  private async update(nodeId: string, commandsFor: (node: GraphNode) => WorkspaceCommand[]) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const state = await this.control.read(), node = findById(state.nodes, nodeId);
      if (!node) return;
      const commands = commandsFor(node);
      if (!commands.length) return;
      try { await this.control.dispatch({ commandId: randomUUID(), expectedRevision: state.revision, actor: { kind: 'system', id: 'secrets' }, commands }); await this.changed(); return; }
      catch (error) { if ((error as { code?: string }).code !== 'REVISION_CONFLICT') throw error; }
    }
  }
}
