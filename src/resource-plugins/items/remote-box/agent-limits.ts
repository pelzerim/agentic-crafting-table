import type { BoxSize } from '../../../../packages/remote-boxes/sizes.ts';

/** How far an agent may change the box it runs on by itself (BOX-MCP-01); the person sets these in Settings → Remote boxes. */
export interface AgentLimits { largestSize: BoxSize; largestDiskGb: number; longestIdleHours: number }
export const AGENT_LIMIT_DEFAULTS: AgentLimits = { largestSize: 'xlarge', largestDiskGb: 200, longestIdleHours: 2 };
/** How often an agent may change its box, counted by the app: a loop of changes costs the person and is refused. */
export const AGENT_CHANGE_LIMITS = { resize: { everyMinutes: 10, perDay: 6 }, grow: { perDay: 4 }, idle: { perDay: 6 } } as const;
export type AgentChange = keyof typeof AGENT_CHANGE_LIMITS;
const NAMES: Record<AgentChange, string> = { resize: 'resizes', grow: 'disk grows', idle: 'idle time changes' };
const DAY = 24 * 60 * 60_000;

/** Why an agent's change is refused now, with when the next is allowed, or undefined when it may go ahead. */
export function agentChangeRefusal(kind: AgentChange, changes: readonly { kind: string; at: string }[], now: number) {
  const limit = AGENT_CHANGE_LIMITS[kind], times = changes.filter(change => change.kind === kind).map(change => Date.parse(change.at)).filter(at => now - at < DAY).sort((a, b) => a - b);
  const at = (time: number) => new Date(time).toISOString().slice(0, 16) + 'Z';
  if ('everyMinutes' in limit && times.length && now - times.at(-1)! < limit.everyMinutes * 60_000)
    return `The person allows agents one resize every ${limit.everyMinutes} minutes; next at ${at(times.at(-1)! + limit.everyMinutes * 60_000)}.`;
  if (times.length >= limit.perDay) return `The person allows agents ${limit.perDay} ${NAMES[kind]} a day; next at ${at(times[times.length - limit.perDay] + DAY)}.`;
  return undefined;
}
/** The rate limits as Settings says them. */
export const agentChangeLimitsText = `At most one resize every ${AGENT_CHANGE_LIMITS.resize.everyMinutes} minutes and ${AGENT_CHANGE_LIMITS.resize.perDay} a day, ${AGENT_CHANGE_LIMITS.grow.perDay} disk grows a day and ${AGENT_CHANGE_LIMITS.idle.perDay} idle time changes a day, counted by the app.`;
