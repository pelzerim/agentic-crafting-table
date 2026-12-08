import * as z from 'zod/v4';
import type { WorkspaceState } from './control.ts';
import { agentsMayNotActMessage, humanOnlyMessage } from '../../src/resource-plugins/host.ts';
import { createPluginPackageRegistry } from '../../src/resource-plugins/builtins.ts';
import type { AgentPolicy, RuntimeOperationDeclaration } from '../plugin-sdk/host.ts';

/** Operations the host provides itself. Packages declare their own in act-plugin.json;
 * reports of fixed review findings go through their own tool. */
export const hostRuntimeOperations: readonly RuntimeOperationDeclaration[] = [
  { id: 'agent.start' }, { id: 'agent.resume' }, { id: 'agent.reply' }, { id: 'agent.context' }, { id: 'agent.context.ack' }, { id: 'agent.context.inject' },
  { id: 'agent.title', agentPolicy: 'humanOnly' },
  // Queued messages are the person's own words for an agent, kept and sent from this computer (QUEUE-12).
  { id: 'agent.messages', agentPolicy: 'humanOnly' },
  // A coffee interrupts the agent's turn and types the person's prompt (AGENT-COFFEE-01).
  { id: 'agent.hurry', agentPolicy: 'humanOnly' },
  // Moving a subagent to the map starts an agent and interrupts or tells another (AGENT-HANDOFF-01).
  { id: 'agent.subagents', agentPolicy: 'humanOnly' },
  // An agent lists and moves its own subagents (workspace_subagents, workspace_move_subagent_to_map); nothing is typed into it.
  { id: 'agent.subagents.own', agentPolicy: { redirect: 'Use workspace_subagents and workspace_move_subagent_to_map.' } },
  // An agent states what it waits for in the background, for its own item only (AGENT-07f).
  { id: 'agent.wait', agentPolicy: { redirect: 'Use background_wait.' } },
  // An agent proposes a goal with goal_set, which the person confirms; stopping another agent's goal acts for the person.
  { id: 'agent.goal', agentPolicy: { operations: { status: 'allow', set: { redirect: 'Propose a goal with goal_set; the person confirms it in the app.' }, confirm: 'humanOnly' }, otherwise: 'actsForPerson' } },
  // Settings → Secrets: a value goes in once, and only the person adds, grants or answers.
  { id: 'secrets', agentPolicy: 'humanOnly' },
  { id: 'agent.secrets', agentPolicy: { redirect: 'Use secrets_list and secrets_request.' } },
  { id: 'terminal.start' }, { id: 'terminal.startup' }, { id: 'terminal.input' }, { id: 'session.read' }, { id: 'skill.run' },
  { id: 'pr.comments' }, { id: 'pr.review.options' }, { id: 'pr.review.status' }, { id: 'review.result' }, { id: 'review.retry' },
  { id: 'review.findings', agentPolicy: { operations: { report: { redirect: 'Report fixed review findings with workspace_report_review_fixes.' }, list: 'allow', options: 'allow', preview: 'allow', mark: 'humanOnly' }, otherwise: 'actsForPerson' } },
  { id: 'pr.review.codex' }, { id: 'pr.review.claude' }, { id: 'pr.review.workflow' },
  // Arming spends review and agent runs on a person's behalf.
  { id: 'review.loop', agentPolicy: { operations: { status: 'allow', options: 'allow' }, otherwise: 'actsForPerson' } },
  // Launching spends a model run and publishes to claude.ai.
  { id: 'pr.architecture', agentPolicy: { operations: { options: 'allow', prepare: 'allow', status: 'allow' }, otherwise: 'actsForPerson' } },
  { id: 'resource.read' }, { id: 'resource.actions' }, { id: 'resource.action' }, { id: 'resource.content' }, { id: 'resource.context' }, { id: 'resource.viewed' },
  { id: 'resource.opened', agentPolicy: 'humanOnly' },
  { id: 'plot', agentPolicy: 'humanOnly' },
  { id: 'map.undo', agentPolicy: 'humanOnly' },
  { id: 'map.tidy', agentPolicy: 'humanOnly' },
  // Notes are the person's words: an agent never sends them, whatever the setting.
  { id: 'video.notes', agentPolicy: 'humanOnly' },
];

/** Host operations followed by every bundled package's declared operations. */
export function runtimeOperationDeclarations(packages = createPluginPackageRegistry()): RuntimeOperationDeclaration[] {
  const declarations = [...hostRuntimeOperations, ...packages.runtimeOperations().map(({ owner, ...declaration }) => declaration)];
  const ids = declarations.map(declaration => declaration.id), duplicate = ids.find((id, index) => ids.indexOf(id) !== index);
  if (duplicate) throw new Error(`Runtime operation declared twice: ${duplicate}`);
  return declarations;
}

export function runtimeRequestSchema(declarations: readonly RuntimeOperationDeclaration[]) {
  const [first, ...rest] = declarations.map(declaration => declaration.id);
  return z.object({ action: z.enum([first, ...rest]), nodeId: z.string().min(1), arguments: z.record(z.string(), z.json()).default({}) });
}

const declarations = runtimeOperationDeclarations();
/** Host and bundled operations. Processes that load installed packages build theirs with
 * `runtimeRequestSchema(runtimeOperationDeclarations())` once those packages are loaded. */
export const runtimeSchema = runtimeRequestSchema(declarations);
export type RuntimeRequest = z.infer<typeof runtimeSchema>;
/** Any well-formed operation id, for transports that load no plugin code; the service refuses
 * operations nothing handles. */
/** `caller: 'window'` is set by the desktop window's transport, so an operation for the window only can refuse other callers. */
export const runtimeTransportSchema = z.object({ action: z.string().regex(/^[A-Za-z][A-Za-z0-9._:-]{0,199}$/), nodeId: z.string().min(1), arguments: z.record(z.string(), z.json()).default({}), caller: z.literal('window').optional() });
export interface RuntimeExecutionContext { agentInstructions?: Readonly<{ systemPrompt: string; version: string; delivery: 'system' | 'resume' }> }
export interface RuntimeAdapter { execute(request: RuntimeRequest, state: WorkspaceState, context: RuntimeExecutionContext): Promise<unknown> }

function agentRule(policy: AgentPolicy | undefined, operation: unknown) {
  if (!policy || typeof policy === 'string' || 'redirect' in policy) return policy ?? 'allow';
  return typeof operation === 'string' && Object.hasOwn(policy.operations, operation) ? policy.operations[operation] : policy.otherwise;
}

/** Why an agent may not run this operation through workspace_run, from its declared policy.
 * `agentsActForPerson` is the setting of that name. */
export function agentRuntimeRefusal(request: { action: string; arguments?: RuntimeRequest['arguments'] }, known: readonly RuntimeOperationDeclaration[] = runtimeOperationDeclarations(), agentsActForPerson = true) {
  const rule = agentRule(known.find(declaration => declaration.id === request.action)?.agentPolicy, request.arguments?.operation);
  if (rule === 'allow') return undefined;
  if (rule === 'actsForPerson') return agentsActForPerson ? undefined : agentsMayNotActMessage;
  return rule === 'humanOnly' ? humanOnlyMessage : rule.redirect;
}
