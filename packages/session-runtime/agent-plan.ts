import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as z from 'zod/v4';
import type { PreparedSession } from '../workspace-service/sessions.ts';

/** Frozen plans make retries use the original provider, context and native identity. */
export function readAgentPlan(directory: string, requestId: string): PreparedSession | undefined {
  z.string().uuid().parse(requestId);
  try { return JSON.parse(readFileSync(join(directory, 'agent-launches', requestId, 'plan.json'), 'utf8')); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
}
export const RECOVERY_PROMPT = 'Agentic Crafting Table has reopened after closing interrupted your work. Resume the unfinished user task from this conversation. First check the current repository and table state and reconcile any tool or external action whose outcome was uncertain; do not repeat completed actions. Keep the crafting table in sync. Preserve existing permissions and ask for any decision still needed.';

/** A first-party service's launch: its opening prompt and provenance. `withoutPermissionPrompts` runs it on this computer
 * without asking before it acts; `environment` adds session variables of the allowed list; `tools` names the only table
 * tools its bridge registers. */
/** `effort` runs the agent on that reasoning effort in place of the one its launch settings name, when its CLI is known to take one.
 * `agentType` starts it as that agent definition (`--agent`), when its CLI is known to take the option and the type is one it takes. */
export interface HostedLaunch { prompt: string; data: Record<string, import('../../src/resource-plugins/types.ts').JsonValue>; withoutPermissionPrompts?: true;
  environment?: Partial<Record<import('../remote-boxes/setup-agent-environment.ts').SetupAgentVariable, string>>; tools?: string[]; effort?: 'low' | 'high'; agentType?: string;
  /** Starts it on this permission mode instead of the one Settings give, when it is stricter. */
  permissionMode?: string;
  /** What the agent does and for what, as its Remote Control session is named on a first launch instead of the item title. */
  remoteControlName?: string }
/** `effort`, `agent` and `remoteControlName`: the CLI takes `--effort`, `--agent` and `--remote-control [name]`; unknown is treated as no. */
export interface AgentCapability { executable: string; version: string; remoteControl?: boolean; autoMode?: boolean; structuredOutput?: boolean; effort?: boolean; agent?: boolean; remoteControlName?: boolean; opencodeMini?: boolean }
export interface AgentPreparation {
  request: import('../core/resource-creation.ts').ResourceCreate;
  state: import('../core/control.ts').WorkspaceState;
  directory: string;
  runtime: import('./client.ts').RuntimeOptions;
  capability: AgentCapability;
  resumeNodeId?: string;
  originRequest?: import('../core/resource-creation.ts').ResourceCreate;
  native?: { nativeSessionId: string; cwd: string };
  /** Opens an empty conversation with no first prompt, as a person's `/new` expects. */
  blank?: boolean;
  /** Used by a new session when neither the request nor its project names a folder. */
  fallbackDirectory?: string;
  continueWork?: boolean;
  /** Host-resolved invocation, never an arbitrary renderer-provided prompt. */
  skill?: import('../core/skills.ts').SkillInvocation;
  /** A host-built opening prompt and saved provenance (e.g. a PR architecture run). */
  hosted?: HostedLaunch;
  /** What the service keeps of a moved subagent's conversation (AGENT-HANDOFF-01), applied to any item that starts or resumes it. */
  moved?: MovedMarks;
  /** The platform of this computer, which bounds the opening prompt passed to the CLI; this process's own unless named. */
  platform?: NodeJS.Platform;
}

/** A moved subagent's conversation as the service keeps it: where it came from, the type and the mode it started on. */
export interface MovedMarks { handoff?: import('../../src/resource-plugins/types.ts').JsonValue; agentType?: string; startedPermissionMode?: string }
