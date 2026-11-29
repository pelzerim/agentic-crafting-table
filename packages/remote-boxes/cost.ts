import { HOURS_PER_MONTH, SPOT_SHARE } from './prices.ts';
import type { DiskPrice, MachinePrice, PriceKind } from './prices.ts';

/** One stretch the box's machine ran: from its start to its end (absent while it runs), on a type and market, at the hourly
 * price it had then. */
export interface CostStretch { start: string; end?: string; type: string; kind: PriceKind; hourly: number }
/**
 * What a box record keeps to estimate its cost (BOX-COST-05): since when it counts, the dollars of stretches folded away, the
 * machine stretches, and the disk's size over time (each step from its time on).
 */
export interface BoxCost { since: string; foldedUsd: number; stretches: CostStretch[]; disk: { at: string; gb: number }[] }
/** What a box looks like now, for the cost: whether its machine runs, on which type and market, and its disk; a terminated
 * box has none (0 GB), and nothing more is counted. */
export interface CostState { running: boolean; type?: string; market: 'spot' | 'on-demand'; diskGb: number; terminated?: boolean }

const ESTIMATES: ReadonlySet<PriceKind> = new Set(['list estimate', 'spot estimate']);
/** At most this many stretches and disk steps are kept; older closed ones are folded into `foldedUsd`. */
const KEPT = 40;
const hours = (from: string, to: string | number) => Math.max(0, ((typeof to === 'number' ? to : Date.parse(to)) - Date.parse(from)) / 3_600_000);
const stretchUsd = (stretch: CostStretch, now: number) => hours(stretch.start, stretch.end ?? now) * stretch.hourly;

/**
 * The cost record after the box changed: a stretch opens when the machine starts running and closes when it stops, is
 * interrupted or goes (and on a change of type or market, which opens the next); a stretch begun at an estimate is split when
 * a read price arrives, so the rest of it counts at that price; a disk step is added when its size changes.
 * A box without a record starts counting now.
 */
export function nextCost(cost: BoxCost | undefined, state: CostState, at: string, price: () => MachinePrice): BoxCost {
  let next: BoxCost = cost ?? { since: at, foldedUsd: 0, stretches: [], disk: [] };
  const open = next.stretches.at(-1)?.end === undefined ? next.stretches.at(-1) : undefined;
  const same = open && state.running && open.type === state.type && (open.kind === 'spot now' || open.kind === 'spot estimate') === (state.market === 'spot');
  // A stretch begun at an estimate takes a read price from when it arrives: the estimated part ends there.
  const read = same && ESTIMATES.has(open.kind) ? price() : undefined, repriced = read !== undefined && !ESTIMATES.has(read.kind);
  if (open && (!same || repriced)) next = { ...next, stretches: next.stretches.map(stretch => stretch === open ? { ...stretch, end: at } : stretch) };
  if (state.running && state.type && (!same || repriced)) { const { hourly, kind } = read ?? price(); next = { ...next, stretches: [...next.stretches, { start: at, type: state.type, kind, hourly }] }; }
  if (next.disk.at(-1)?.gb !== state.diskGb) next = { ...next, disk: [...next.disk, { at, gb: state.diskGb }] };
  return fold(next, Date.parse(at));
}
/** Folds the oldest closed stretches into the running total once more than KEPT are kept; disk steps stay (they are few). */
function fold(cost: BoxCost, now: number): BoxCost {
  if (cost.stretches.length <= KEPT) return cost;
  const extra = cost.stretches.slice(0, cost.stretches.length - KEPT).filter(stretch => stretch.end);
  return { ...cost, foldedUsd: cost.foldedUsd + extra.reduce((sum, stretch) => sum + stretchUsd(stretch, now), 0), stretches: cost.stretches.filter(stretch => !extra.includes(stretch)) };
}

export interface CostEstimate {
  /** What a month costs at the current prices: the machine the whole month when it runs, plus the disk. */
  monthlyUsd: number;
  /** What the box cost since `since`, as estimated. */
  soFarUsd: number;
  since: string; running: boolean;
  /** The box is terminated: `soFarUsd` is its total. */
  terminated: boolean;
  /** The machine's hourly price now, and how it was arrived at; absent while it does not run. */
  hourly?: number; kind?: PriceKind; type?: string;
  diskGb: number; diskMonthlyUsd: number; diskEstimated: boolean;
}
/** The estimate of a box's cost now: so far, from its record, and a month at the current prices. */
export function costEstimate(cost: BoxCost, state: CostState, machine: MachinePrice | undefined, disk: DiskPrice, now: number): CostEstimate {
  const machineUsd = cost.foldedUsd + cost.stretches.reduce((sum, stretch) => sum + stretchUsd(stretch, now), 0);
  const diskUsd = cost.disk.reduce((sum, step, index) => sum + step.gb * disk.perGbMonth * hours(step.at, cost.disk[index + 1]?.at ?? now) / HOURS_PER_MONTH, 0);
  const diskMonthlyUsd = state.diskGb * disk.perGbMonth, running = state.running && Boolean(machine);
  return { monthlyUsd: diskMonthlyUsd + (running ? machine!.hourly * HOURS_PER_MONTH : 0), soFarUsd: machineUsd + diskUsd, since: cost.since, running, terminated: Boolean(state.terminated),
    ...(running ? { hourly: machine!.hourly, kind: machine!.kind, type: state.type } : {}), diskGb: state.diskGb, diskMonthlyUsd, diskEstimated: disk.estimated };
}

/** A dollar amount as the estimate shows it: cents under $10, whole dollars above. */
export const dollars = (usd: number) => usd < 10 ? `$${usd.toFixed(2)}` : `$${Math.round(usd).toLocaleString('en-US')}`;
/** The one quiet line of a box's cost: "≈ $62/mo · $1.84 so far", "≈ $14/mo stopped · $1.84 so far", once terminated
 * "$31 in total". */
export function costLine(estimate: Pick<CostEstimate, 'monthlyUsd' | 'soFarUsd' | 'running'> & { terminated?: boolean }) {
  if (estimate.terminated) return `${dollars(estimate.soFarUsd)} in total`;
  return `≈ ${dollars(estimate.monthlyUsd)}/mo${estimate.running ? '' : ' stopped'} · ${dollars(estimate.soFarUsd)} so far`;
}
/** What the line stands for, part by part, for its title. */
export function costDetail(estimate: CostEstimate) {
  const since = new Date(estimate.since).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  if (estimate.terminated) return ['terminated: nothing more is counted', `counted since ${since}`, 'an estimate: data transfer and taxes are left out'].join('\n');
  return [
    estimate.running && estimate.hourly !== undefined ? `${estimate.type ?? 'machine'} at ${dollars(estimate.hourly)}/hour (${estimate.kind === 'spot estimate' ? `spot estimate: a rough ${Math.round(SPOT_SHARE * 100)} % of on demand` : estimate.kind})` : 'machine stopped: no machine hours',
    `disk ${estimate.diskGb} GB at ${dollars(estimate.diskMonthlyUsd)}/month${estimate.diskEstimated ? ' (list price estimate)' : ''}`,
    `counted since ${since}`,
    'an estimate: data transfer and taxes are left out',
  ].join('\n');
}
