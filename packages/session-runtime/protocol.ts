import { MAX_SESSION_INPUT } from './input-chunks.ts';
import * as z from 'zod/v4';
/** An effort level as the CLIs name it: `low`, `high`, `xhigh`, `max`. */
export const EFFORT = /^[a-z]{1,20}$/;
import { secretEnvironmentSchema } from '../core/secret-names.ts';
import { SETUP_AGENT_VARIABLES } from '../remote-boxes/setup-agent-environment.ts';
const id = z.string().min(1).max(200);
/** A path inside a launch folder: up to four plain names, none of them `.` or `..`. */
const LAUNCH_FILE_PATH = /^\.?[A-Za-z0-9_][A-Za-z0-9._-]{0,63}(\/\.?[A-Za-z0-9_][A-Za-z0-9._-]{0,63}){0,3}$/;
/** A session id that can name a folder. */
export const FOLDER_SESSION_ID = /^[A-Za-z0-9-]{1,200}$/;
/** Answered by `hello`; a client refuses a supervisor that speaks another one. */
export const SUPERVISOR_PROTOCOL = 1;
/** The longest opening prompt a native launch carries; it goes to the CLI as one argument, as every argument does. */
export const MAXIMUM_OPENING_PROMPT = 200_000;
/** Linux takes one argument of at most 128 KiB, counted in bytes with its ending NUL (MAX_ARG_STRLEN). */
export const LINUX_ARGUMENT_BYTES = 131_072;
/** Windows takes a whole command line of at most 32,767 UTF-16 code units (CreateProcess). */
export const WINDOWS_COMMAND_LINE = 32_767;
const count = (value: number) => value.toLocaleString('en-US');
/** The most an argument adds to a Windows command line as node-pty quotes it: quotes around it, a space before it, and a
 * backslash before each quote and each backslash. */
const windowsArgumentLength = (argument: string) => argument.length + 3 + (argument.match(/["\\]/g)?.length ?? 0);
/** Why an opening prompt cannot reach the CLI as the last argument after `executable` and `args` on `platform`, in words that
 * name the limit; undefined when it can. `reserved` counts arguments added when the process starts. */
export function openingPromptRefusal(prompt: string, executable: string, args: readonly string[], platform: NodeJS.Platform, reserved = 0): string | undefined {
  if (platform === 'linux') {
    const bytes = Buffer.byteLength(prompt);
    return bytes >= LINUX_ARGUMENT_BYTES ? `The opening prompt has ${count(bytes)} bytes; on Linux an agent launch takes at most ${count(LINUX_ARGUMENT_BYTES - 1)} bytes.` : undefined;
  }
  if (platform === 'win32') {
    const length = [executable, ...args, prompt].reduce((sum, argument) => sum + windowsArgumentLength(argument), reserved);
    return length > WINDOWS_COMMAND_LINE ? `The opening prompt makes the command line ${count(length)} characters long; on Windows an agent launch takes at most ${count(WINDOWS_COMMAND_LINE)}.` : undefined;
  }
  return prompt.length > MAXIMUM_OPENING_PROMPT ? `The opening prompt has ${count(prompt.length)} characters; an agent launch takes at most ${count(MAXIMUM_OPENING_PROMPT)}.` : undefined;
}
export const launchSchema = z.object({
  sessionId: id, requestId: id, nodeId: id, workspaceId: id,
  predecessorId: id.optional(),
  // Retired startup-replay fields: accepted for old durable receipts, ignored.
  shellIntegration: z.boolean().optional(),
  startupCommand: z.object({ text: z.string().min(1).max(32_000), cwd: z.string().min(1).max(4096) }).optional(),
  readOnly: z.boolean().optional(),
  stopOnArchive: z.boolean().optional(),
  native: z.object({ provider: z.literal('codex'), nativeSessionId: z.string().uuid().optional(), model: z.string().max(100).optional(),
    instructions: z.string().max(32_000), context: z.string().max(32_000), config: z.record(z.string(), z.json()),
    initialPrompt: z.string().max(MAXIMUM_OPENING_PROMPT).optional(),
    /** The conversation already holds this guide; another copy would stay in its history for good. */
    contextDelivered: z.boolean().optional(),
    serverArguments: z.array(z.string().max(200_000)).max(100).default([]),
  }).optional(),
  executable: z.string().min(1).max(4096), args: z.array(z.string().max(200_000)).max(100),
  /** The arguments that start this executable again on the same conversation, with the same bindings and no opening prompt.
   * A goal (BOX-GOAL-05) uses them when the process ends; without them the goal cannot continue the agent. */
  continueArgs: z.array(z.string().max(200_000)).max(100).optional(),
  /** The CLI was launched so that it never asks the person before acting; an agent's own goal then starts without a
   * proposal (BOX-GOAL-10). An agent on a box is launched so (BOX-GOAL-08). */
  withoutPermissionPrompts: z.boolean().optional(),
  /** The session gets none of the provider's variables from the environment it starts from (credentials, role, another profile
   * or region), only where its profiles are and what its bindings set: a box setup agent's (BOX-SETUP-AGENT-02). */
  providerVariablesFromBindingsOnly: z.boolean().optional(),
  /** The session's output counts as the machine's activity, which a box's idle stop reads; a box launch asks for it, so no
   * other session's output is compared. */
  watchActivity: z.boolean().optional(),
  /** Files the launch needs on the supervisor's machine, by path inside the session's launch folder
   * (`agent-launches/<session id>` in the supervisor's folder), written before the process starts (BOX-RUNTIME-02). */
  files: z.record(z.string().regex(LAUNCH_FILE_PATH), z.string().max(256_000)).refine(files => Object.keys(files).length <= 20, 'At most 20 launch files').optional(),
  cwd: z.string().min(1).max(4096), cols: z.number().int().min(2).max(500).default(100), rows: z.number().int().min(2).max(300).default(30),
  // Explicit host-generated bindings, never credentials supplied by the renderer.
  bindings: z.partialRecord(z.enum(['ACT_DATA_DIR', 'ACT_NODE_ID', 'ACT_PROJECT_ID', 'ACT_SESSION_ID', 'CLAUDE_CODE_FORCE_SYNC_OUTPUT',
    // Per-launch config files of OpenCode and Gemini, which add the table's MCP server without touching user configuration.
    'OPENCODE_CONFIG', 'GEMINI_CLI_SYSTEM_DEFAULTS_PATH',
    // A box setup agent's profile and region for the provider's command (BOX-SETUP-AGENT-02).
    ...SETUP_AGENT_VARIABLES]), z.string()).optional(),
});
export type LaunchRequest = z.infer<typeof launchSchema>;
/** A native CLI left its conversation from inside its terminal: `/new` or `/clear`, a fork, or `/resume`. */
export interface ConversationSwitch { kind: 'new' | 'fork' | 'resume'; nativeSessionId: string }
export interface NativeAgentState { provider: 'codex'; nativeSessionId: string; status: 'idle' | 'working' | 'input' | 'error' | 'unknown'; input?: 'approval' | 'question'; observedAt: string; readyAt?: string; completionId?: string; switched?: ConversationSwitch;
  /** The thread's name as this process knows it: from its resume and from a `/rename` in its terminal. */
  name?: string;
  /** The model and effort the thread runs on now: from its resume and from reading it after a `/model` (AGENT-04b). */
  model?: string; effort?: string }
export interface SessionRecord {
  id: string; requestId: string; nodeId: string; workspaceId: string; cwd: string;
  state: 'starting' | 'running' | 'exited' | 'failed' | 'lost';
  pid?: number; exitCode?: number; signal?: number; error?: string; cols: number; rows: number;
  createdAt: string; updatedAt: string;
  archivedAt?: string; removedAt?: string; predecessorId?: string;
  native?: NativeAgentState;
  commandTracking?: 'ready' | 'starting' | 'unsupported';
  lastCommand?: { text: string; cwd: string };
  lastCommandError?: string;
  readOnly?: boolean;
  stopOnArchive?: boolean;
  recordingComplete?: boolean; displayThroughSequence?: number;
  recordingDeletedAt?: string;
  stopRequestedAt?: string;
  /** When the person last pressed Enter, a lone Escape or a single digit in this
   * session's terminal, and the output sequence at that moment. Input the table
   * sends itself never counts. Kept in memory for the life of the process. */
  decisiveInputAt?: number; decisiveInputSequence?: number;
  /** The process quit just after a Ctrl+C the person typed, with nothing typed since. Claude Code
   * and Codex quit on a second Ctrl+C; the table resumes such an agent in its item. */
  quitOnCtrlC?: boolean;
  /** A client provided secrets before this session's launch; a goal starts it again only once they are held again. */
  launchedWithSecrets?: boolean;
  /** The last thing this session's hooks or native status said about its turn: the signals its goal loop reads, each one
   * counted, so a reader can tell a new turn end from one it has seen. */
  turn?: SessionTurn;
  /** When the person last typed anything in this session's terminal, by this supervisor's clock. Input the table sends
   * itself never counts. Kept in memory for the life of the process. */
  personInputAt?: number;
}
/** `background`: how many pieces of the agent's own background work a turn end reported still running. */
export interface SessionTurn { signal: Exclude<GoalSignal, 'tool-used'>; sequence: number; at: string; background?: number }
export interface OutputChunk { sequence: number; data: string }
export interface SessionSnapshot { session: SessionRecord; chunks: OutputChunk[]; firstSequence: number; lastSequence: number; truncated: boolean; hasMore?: boolean; recordingEnd?: number; replayFrom?: number }
export type SessionEvent = { kind: 'output'; sessionId: string; chunk: OutputChunk } | { kind: 'state'; session: SessionRecord };
export const sessionIdSchema = z.object({ sessionId: id });
export const conversationFollowSchema = z.object({ sessionId: z.string().regex(FOLDER_SESSION_ID), nativeSessionId: z.string().uuid() }).strict();
export const recordingsSchema = z.object({ before: z.number().int().positive().optional() });
export const deleteRecordingSchema = sessionIdSchema.extend({ confirmation: z.literal('delete-recording') }).strict();
export interface RecordingPage {
  allocatedBytes: number; reusableBytes: number; nextBefore?: number;
  recordings: { id: string; nodeId: string; state: SessionRecord['state']; createdAt: string; deletedAt?: string; archivedAt?: string; removedAt?: string; hasOutput: boolean; cleanupPending?: boolean }[];
}
export const managedSessionsSchema = z.object({ view: z.enum(['active', 'archived', 'all']).default('active') });
export const manageSessionSchema = sessionIdSchema.extend({ action: z.enum(['archive', 'restore', 'remove']), preservePids: z.array(z.number().int().positive()).max(8).optional() });
export type SessionListView = z.infer<typeof managedSessionsSchema>['view'];
/** Settings → Sessions pages: Current is starting/running (including stopping), Ended is
 * exited/failed/lost, Archived is every archived state. Removed entries never appear. */
export const sessionPageSchema = z.object({ view: z.enum(['current', 'ended', 'archived']).default('current'),
  offset: z.number().int().min(0).max(1_000_000).default(0), limit: z.number().int().min(1).max(5000).default(50) }).strict();
export type SessionPageRequest = z.infer<typeof sessionPageSchema>;
export type SessionPageView = SessionPageRequest['view'];
export interface SessionPage { sessions: SessionRecord[]; total: number; counts: Record<SessionPageView, number> }
export type SessionManagementAction = z.infer<typeof manageSessionSchema>['action'];
export const stopSessionSchema = sessionIdSchema.extend({ preservePids: z.array(z.number().int().positive()).max(8).default([]) });
/** `source: 'user'` marks keys the person typed in the app's terminal; only the desktop main process sets it. */
export const inputSchema = sessionIdSchema.extend({ data: z.string().max(MAX_SESSION_INPUT), encoding: z.literal('binary').optional(), source: z.literal('user').optional() })
  .refine(input => input.encoding !== 'binary' || !/[^\u0000-\u00ff]/.test(input.data), 'Binary input must contain only byte values');
/** The workbench guide and reference data for a running Codex conversation; the launch's own limits. */
export const renameSchema = sessionIdSchema.extend({ name: z.string().trim().min(1).max(200) }).strict();
export const injectSchema = sessionIdSchema.extend({ instructions: launchSchema.shape.native.unwrap().shape.instructions, context: launchSchema.shape.native.unwrap().shape.context }).strict();
export const resizeSchema = sessionIdSchema.extend({ cols: launchSchema.shape.cols, rows: launchSchema.shape.rows });
export const readSessionSchema = sessionIdSchema.extend({ after: z.number().int().nonnegative().optional(), history: z.boolean().optional(), through: z.number().int().nonnegative().optional(), tail: z.number().int().positive().optional() });
/** A hook command on this machine reports its event here when the workspace service is on another machine. */
export const MAX_HOOK_EVENT_BYTES = 64 * 1024;
export const hookReportSchema = sessionIdSchema.extend({ event: z.record(z.string(), z.json()) }).strict()
  .refine(input => Buffer.byteLength(JSON.stringify(input.event)) <= MAX_HOOK_EVENT_BYTES, 'Hook event is too large');
export const hookReadSchema = z.object({ after: z.number().int().nonnegative().optional(), limit: z.number().int().min(1).max(500).default(200) }).strict();
export const hookAcknowledgeSchema = z.object({ through: z.number().int().nonnegative() }).strict();
export const hookReplySchema = sessionIdSchema.extend({ reply: z.object({ context: z.record(z.string(), z.json()).optional(), sessionTitle: z.string().max(200).optional() }).strict() }).strict();
/** Hooks whose reply the CLI reads: the guide offer and the conversation's name. */
export const REPLIED_HOOKS = ['SessionStart', 'UserPromptSubmit'];

export const goalLimitsSchema = z.object({
  iterations: z.number().int().min(1).max(1000).default(30),
  hours: z.number().positive().max(720).default(12),
  /** Turns in a row without progress that stop the goal: turns in which the agent used no tool and after which the check
   * exited with the same code and printed the same output, numbers left out, as before. */
  repeats: z.number().int().min(2).max(100).default(3),
}).strict();
/** An argument list run without a shell in the session's folder. */
export const MAX_CHECK_CHARACTERS = 8192;
export const goalCheckSchema = z.object({ argv: z.array(z.string().min(1).max(4096)).min(1).max(100).refine(argv => argv.join(' ').length <= MAX_CHECK_CHARACTERS, `The check command is longer than ${MAX_CHECK_CHARACTERS} characters`), timeoutSeconds: z.number().int().min(1).max(3600).default(600) }).strict();
/** `byAgent`: an agent set it; on a session that asks before acting it is only proposed (BOX-GOAL-10). */
export const goalSetSchema = sessionIdSchema.extend({ text: z.string().trim().min(1).max(8000), check: goalCheckSchema, limits: goalLimitsSchema.default({ iterations: 30, hours: 12, repeats: 3 }), byAgent: z.boolean().optional() }).strict();
export const goalSessionSchema = sessionIdSchema.strict();
/** What a session's hooks or native status say about its turn. A turn that failed (a provider error) is not a turn end;
 * `tool-used`: the agent used a tool, which is what tells a turn with work from one without. */
export const GOAL_SIGNALS = ['ready', 'working', 'asking', 'turn-ended', 'turn-failed', 'tool-used'] as const;
export type GoalSignal = typeof GOAL_SIGNALS[number];
/** `conversationId` is the conversation the session's hooks are bound to now, which a continued process resumes. */
/** The kinds of background work that are the agent's own and end by themselves. Monitors, teammates, MCP tasks and cloud
 * sessions are reported running for as long as they exist, so a goal waiting for them would wait for nothing. */
export const OWN_BACKGROUND_WORK = ['shell', 'subagent', 'workflow'];
/** One piece of the agent's own background work still running at a turn end, with a short label when its hook gave one. */
export const backgroundWorkSchema = z.object({ type: z.string().min(1).max(40), label: z.string().min(1).max(120).optional() }).strict();
export type BackgroundWork = z.infer<typeof backgroundWorkSchema>;
/** `background`: on a turn end, the agent's own background work its hooks report still running. */
export const goalSignalSchema = sessionIdSchema.extend({ signal: z.enum(GOAL_SIGNALS), conversationId: z.string().uuid().optional(), background: z.array(backgroundWorkSchema).max(20).optional() }).strict();
/** A session's secrets, provided before its launch and again on every connect; the set replaces the one held. */
export const secretsProvideSchema = sessionIdSchema.extend({ environment: secretEnvironmentSchema }).strict();
/** Runs a program without a shell with one session's set, for the box's doctor: only its exit code comes back. */
export const secretsRunSchema = sessionIdSchema.extend({ argv: z.array(z.string().min(1).max(4096)).min(1).max(100), cwd: z.string().min(1).max(4096), timeoutSeconds: z.number().int().min(1).max(3600) }).strict();
/** A notice that the machine stops soon, as the machine's own watcher reports it. */
export const machineStoppingSchema = z.object({ stopsAt: z.iso.datetime({ offset: true }), action: z.string().regex(/^[a-z-]{1,20}$/) }).strict();
export type MachineStopping = z.infer<typeof machineStoppingSchema> & { notedAt: string };
/** What decides whether the machine is idle (BOX-COST-01). */
export interface MachineActivity {
  /** The last input to or output from any session, or the supervisor's start when there was none since. */
  lastActivityAt: string;
  goalRunning: boolean;
  /** A client watches at least one session. */
  clientsAttached: boolean;
  /** The last notice that the machine stops. */
  stopping?: MachineStopping;
}
export const goalListSchema = z.object({ after: z.number().int().nonnegative().default(0) }).strict();
export type GoalLimits = z.infer<typeof goalLimitsSchema>;
export type GoalCheck = z.infer<typeof goalCheckSchema>;
export type GoalState = 'proposed' | 'running' | 'paused' | 'met' | 'stopped';
/** Why a goal stopped: a limit, the person or an agent that could not be started again. */
export type GoalStopReason = 'iterations' | 'hours' | 'repeats' | 'person' | 'not-continued' | 'replaced' | 'agent-errors' | 'not-responding';
export interface GoalCheckResult { exitCode: number | null; timedOut: boolean; at: string; tail: string }
export interface GoalEvent { at: string; event: 'checked' | 'instructed' | 'waiting'; detail: string }
export interface GoalRecord {
  id: string; nodeId: string; sessionId: string; text: string; check: GoalCheck; limits: GoalLimits;
  state: GoalState; stopReason?: GoalStopReason;
  /** Instructions given to the agent and processes started again for it. */
  iterations: number;
  /** Turns in a row without progress, and the hash of the last check's exit code and output. */
  repeats: number; lastOutputHash?: string;
  /** A turn end that is not checked yet because the agent's own background work still runs: since when, and what. */
  waitingFor?: { since: string; tasks: BackgroundWork[] };
  /** The goal's last events, oldest first: checks, instructions and waits, each with a short detail. */
  events?: GoalEvent[];
  /** When the agent was last given the goal's instruction. */
  instructedAt?: string;
  /** The agent used a tool since the last check. */
  toolUsedSinceCheck?: boolean;
  lastCheck?: GoalCheckResult;
  /** Its session was stopped through the supervisor; the goal waits for the item's next process. */
  agentStoppedAt?: string;
  /** The machine said it stops soon; the goal is paused until the supervisor starts again, or until the hold passes. */
  interruptedAt?: string;
  /** Hours spent running, as of `elapsedAt` on the wall clock: what a restarted supervisor counts on from. */
  elapsedMs?: number; elapsedAt?: string;
  /** Counts the processes the goal has acted on: an instruction made for one is never typed into another. */
  generation?: number;
  /** Turns that ended in an error, and those errors plus process deaths, since the last turn that ended well. */
  errorEnds?: number; failures?: number;
  /** The conversation its session's hooks last reported, when they report one. */
  conversationId?: string;
  /** A process was started for the goal and has not said it is ready yet. */
  awaitingReady?: boolean;
  startedAt: string; updatedAt: string; endedAt?: string;
  /** Increases with every change in this supervisor's journal; readers catch up from the last one they applied. */
  revision: number;
}
export interface GoalPage { journalId: string; goals: GoalRecord[] }
