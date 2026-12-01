/** A coffee for a working agent (AGENT-COFFEE-01): who is served, what each refusal says, and what is typed. Shared by the
 * service's `agent.hurry` and the window's gesture and menu entry. */
import type { AgentCondition } from './agent-messages.ts';
import { AGENT_ITEM_TYPE } from './agent-item-type.ts';
import type { GraphNode } from '../../src/graph/graph.ts';
import { providerLabels } from '../../src/agents/display-names.ts';
import { findById } from '../../src/graph/lookup.ts';
import { isOffMap } from '../../src/graph/archive.ts';
import { isMuted } from '../../src/graph/mute.ts';

export const COFFEE_PROMPT = 'This is taking too long. Please speed this up.';
/** One coffee per agent this often; the empty cup shows until it has passed. */
export const COFFEE_GAP_MS = 5_000;
/** The longest an agent's animal runs after a coffee; the end of its turn stops it sooner. */
export const COFFEE_RUN_MS = 20_000;
/** Agents a coffee is offered to at all. */
export const COFFEE_AGENTS = ['claude', 'codex'];
/** Agents whose turn Escape interrupts, so a coffee is served to them. */
export const COFFEE_SERVED = ['claude'];

export const notWorkingNotice = (name: string) => `${name} is not working; it needs no coffee.`;
export const askingNotice = (name: string) => `${name} is asking you something; answer it first.`;
export const notServedNotice = (name: string) => `A coffee does not reach ${name} yet.`;
export const boxNotice = (name: string) => `${name} cannot be reached: its box is not connected.`;
export const typingNotice = (name: string) => `You typed to ${name} a moment ago; send or clear that first.`;
export const unreachableNotice = (name: string) => `${name} cannot be reached; it got no coffee.`;
/** A coffee waits this long after the person last typed to the agent: what stands in its input would be sent with it. */
export const COFFEE_TYPED_QUIET_MS = 10_000;

type AgentNode = GraphNode & { activity?: string; attention?: string };
export interface CoffeeAgent { nodeId: string; name: string; provider: string; activity?: string; attention?: string; moment?: GraphNode['moment'] }

/** The agent item a coffee goes to: a Claude or Codex agent on the map, outside a muted project. Undefined for anything
 * else, which a coffee leaves alone without a word. */
export function coffeeAgent(state: { nodes: readonly AgentNode[]; resources: readonly { id: string; pluginId: string; data: Record<string, unknown> }[] }, nodeId: string): CoffeeAgent | undefined {
  const node = findById(state.nodes, nodeId), resource = findById(state.resources, node?.resourceId), provider = String(resource?.data.provider ?? '');
  if (!node || resource?.pluginId !== AGENT_ITEM_TYPE || !COFFEE_AGENTS.includes(provider)) return undefined;
  if (isOffMap(node, state.nodes as GraphNode[]) || isMuted(node, state.nodes as GraphNode[])) return undefined;
  return { nodeId, name: providerLabels[provider] ?? provider, provider, activity: node.activity, attention: node.attention, moment: node.moment };
}

/** Why the agent gets no coffee now: undefined when it is served, a notice when it is not working, is asking the person
 * something, cannot be reached, or the person typed to it a moment ago, and no notice when it had one less than
 * `COFFEE_GAP_MS` ago. `condition` is its session's, read without regard to a goal; `unknown` falls back to the item's
 * own activity. */
export function coffeeRefusal(agent: CoffeeAgent, condition: AgentCondition, now: number, session: { personTypedAt?: number } = {}): { notice?: string } | undefined {
  if (agent.moment?.kind === 'coffee' && now - agent.moment.at < COFFEE_GAP_MS) return {};
  if (!COFFEE_SERVED.includes(agent.provider)) return { notice: notServedNotice(agent.name) };
  if (condition === 'asking' || agent.attention === 'input') return { notice: askingNotice(agent.name) };
  if (condition === 'box') return { notice: boxNotice(agent.name) };
  if (session.personTypedAt !== undefined && Math.abs(now - session.personTypedAt) < COFFEE_TYPED_QUIET_MS) return { notice: typingNotice(agent.name) };
  if (condition === 'working' || (condition === 'unknown' && agent.activity === 'working')) return undefined;
  return { notice: notWorkingNotice(agent.name) };
}
