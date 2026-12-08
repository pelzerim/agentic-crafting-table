import type { CommandEnvelope, WorkspaceCommand, WorkspaceState } from './control.ts';
import { ATTENTION_NOTE_LENGTH, ATTENTION_NOTE_UNITS, agentRequestSource, isAgentRequestSource, plainLine, visibleCharacters } from '../../src/graph/attention.ts';
import { shownFor } from '../../src/graph/archive.ts';
import { findById } from '../../src/graph/lookup.ts';

/** What an agent raises (NEEDS-ME-AGENT-REQUEST): `review` is My turn in amber, `error` is Asking me in red. */
export const AGENT_REQUEST_LEVELS = ['review', 'error'] as const;
export type AgentRequestLevel = typeof AGENT_REQUEST_LEVELS[number];
/** The shortest time between two requests of one agent, unless the later one is more urgent. */
export const AGENT_REQUEST_INTERVAL_MS = 60_000;
export interface AgentRequest { sentence: string; level: AgentRequestLevel; sound?: boolean }

/** The sentence as Needs me shows it: one plain line without a trailing period, refused when empty or longer than a note. */
export function agentRequestSentence(text: string): string {
  const value = plainLine(text);
  if (!value) throw new Error('Give a short sentence that says what you need from the person.');
  const length = visibleCharacters(value).length;
  if (length > ATTENTION_NOTE_LENGTH) throw new Error(`Keep the sentence to ${ATTENTION_NOTE_LENGTH} characters; this one has ${length}.`);
  if (value.length > ATTENTION_NOTE_UNITS) throw new Error(`The sentence is too long: keep it to ${ATTENTION_NOTE_LENGTH} plain characters.`);
  return value;
}

const NOBODY_SEES = 'Neither your item nor an item you work for is shown on the map, so nobody would see the request.';

/** The graph command that raises the agent's request on the item that stands for it on the map (`shownFor`). The reducer
 * checks it again with the rest of the rules ({@link checkedAgentRequest}). */
export function agentRequestCommand(state: Pick<WorkspaceState, 'nodes'>, agentNodeId: string, request: AgentRequest): WorkspaceCommand {
  if (request.sound && request.level !== 'error') throw new Error('Only an urgent request (level error) may ask for a sound.');
  const sentence = agentRequestSentence(request.sentence);
  if (!state.nodes.some(node => node.id === agentNodeId)) throw new Error('Your item is not on the map.');
  const target = shownFor(state.nodes, agentNodeId);
  if (!target) throw new Error(NOBODY_SEES);
  return { type: 'attention.set', id: target.id, source: agentRequestSource(agentNodeId), reason: request.level, note: sentence, eventId: crypto.randomUUID(),
    ...(request.sound ? { sound: true as const } : {}) };
}

type AttentionSet = Extract<WorkspaceCommand, { type: `attention.set` }>;
const isLevel = (reason: unknown): reason is AgentRequestLevel => AGENT_REQUEST_LEVELS.includes(reason as AgentRequestLevel);
/** The reducer's rules for an agent's request, whoever built the command (the tool or a hand-written `attention.set`): only the
 * agent raises it, review or error, one plain sentence, on the item that stands for it, at most once a minute unless an error
 * follows a review; a sound only with its error. Writes nothing: throws the refusal, or answers the command to apply with the
 * sentence cleaned, or nothing when the agent's request event was already applied (a resent one changes nothing). The reducer
 * then records an accepted raise with {@link recordAgentRequest}. */
export function checkedAgentRequest(state: WorkspaceState, command: AttentionSet, actor: CommandEnvelope['actor'] | undefined, now = Date.now()): AttentionSet | undefined {
  const request = isAgentRequestSource(command.source);
  if (command.sound && (!request || command.reason !== 'error')) throw new Error('Only an agent’s urgent request (reason error) may ask for a sound.');
  if (!request) return command;
  if (actor?.kind === 'agent' && command.source !== agentRequestSource(actor.id)) throw new Error('An agent raises and withdraws only its own Needs me request.');
  if (command.reason === null) return command;
  if (actor?.kind !== 'agent') throw new Error('Only the agent itself raises its Needs me request.');
  if (command.eventId && findById(state.nodes, command.id)?.attentionEvents?.[command.source] === command.eventId) return undefined;
  if (!isLevel(command.reason)) throw new Error('An agent’s request is review or error.');
  if (command.outcome !== undefined) throw new Error('An agent’s request takes its outcome from its level; send no outcome.');
  if (command.seen) throw new Error('An agent’s request is never raised seen.');
  const note = agentRequestSentence(command.note ?? ''), target = shownFor(state.nodes, actor.id);
  if (!target) throw new Error(NOBODY_SEES);
  if (target.id !== command.id) throw new Error('An agent raises its Needs me request only on its own item, or on the item it was hidden for.');
  const last = findById(state.nodes, actor.id)!.agentRequestRaised;
  const wait = last ? Date.parse(last.at) + AGENT_REQUEST_INTERVAL_MS - now : 0;
  if (wait > 0 && !(command.reason === 'error' && last!.level === 'review')) throw new Error(`You can raise a request at most once a minute; try again in ${Math.ceil(wait / 1000)} s.`);
  return { ...command, note };
}

/** Records an agent's raise that {@link checkedAgentRequest} accepted: the reducer's time on the agent's item, and the agent's
 * last request taken off wherever it sits, also an item it stood for before being shown or hidden again. Other commands change nothing. */
export function recordAgentRequest(state: WorkspaceState, command: AttentionSet, now = Date.now()) {
  if (!isAgentRequestSource(command.source) || !isLevel(command.reason)) return;
  const agent = findById(state.nodes, command.source.slice(agentRequestSource('').length)), target = findById(state.nodes, command.id);
  if (!agent || !target) return;
  agent.agentRequestRaised = { at: new Date(now).toISOString(), level: command.reason };
  for (const node of state.nodes) if (node.attentionSources?.[command.source] && (target.resourceId ? node.resourceId !== target.resourceId : node.id !== target.id)) endAgentRequest(node, command.source);
}

/** Takes one agent's request off a node, with its words and outcome. */
export function endAgentRequest(node: WorkspaceState['nodes'][number], source: string) {
  if (!node.attentionSources?.[source]) return;
  delete node.attentionSources[source]; delete node.attentionNotes?.[source]; delete node.attentionOutcomes?.[source];
  if (!Object.keys(node.attentionSources).length) delete node.attentionSources;
  if (node.attentionNotes && !Object.keys(node.attentionNotes).length) delete node.attentionNotes;
  if (node.attentionOutcomes && !Object.keys(node.attentionOutcomes).length) delete node.attentionOutcomes;
}

/** The graph commands that withdraw the agent's request wherever it is, also from an item it no longer stands on; any other attention stays. */
export function agentWithdrawCommands(state: Pick<WorkspaceState, 'nodes'>, agentNodeId: string): WorkspaceCommand[] {
  const source = agentRequestSource(agentNodeId);
  return state.nodes.filter(node => node.attentionSources?.[source]).map(node => ({ type: 'attention.set', id: node.id, source, reason: null }));
}
