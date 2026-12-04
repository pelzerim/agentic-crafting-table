import type { GraphNode } from './graph.ts';
import { isDrawn } from './archive.ts';

export const attentionReasons = { error: 'Action required', input: 'Waiting for your input', assigned: 'Newly assigned pull request', 'checks-failing': 'Checks failing', validation: 'Validation concerns · hold the release', approved: 'Pull request approved', comment: 'New pull request comments', review: 'Ready for your review', finished: 'Finished · ready to view' } as const;
export type AttentionReason = keyof typeof attentionReasons;
/** Needs me is one list with one Seen (STATE-02). Its reasons fall into three tiers that
 * call for different responses; every surface draws and counts them from here. */
export const attentionTiers = ['asking', 'turn', 'finished'] as const;
export type AttentionTier = typeof attentionTiers[number];
/** The one place a reason gets its tier. Asking me: something is stopped until I act.
 * My turn: work waits on me, nothing is stopped. Finished: for my information. */
export const attentionTierOf: Record<AttentionReason, AttentionTier> = {
  input: 'asking', error: 'asking',
  review: 'turn', assigned: 'turn', 'checks-failing': 'turn', comment: 'turn', validation: 'turn',
  finished: 'finished', approved: 'finished',
};
/** Whether what raised a signal went well: a second axis beside the tier, drawn as the colour of
 * the tier mark and the reason words. The tier's shape and the words carry the meaning, so the
 * outcome is never the only signal. */
export const attentionOutcomes = ['good', 'neutral', 'bad'] as const;
export type AttentionOutcome = typeof attentionOutcomes[number];
/** The outcome of a signal whose source sent none. A source whose reason can mean either sends its own
 * (`attention.set` `outcome`, `node.update` `attentionOutcome`, snapshot `attentionOutcome`). */
export const attentionOutcomeOf: Record<AttentionReason, AttentionOutcome> = {
  error: 'bad', 'checks-failing': 'bad',
  input: 'neutral', review: 'neutral', assigned: 'neutral', comment: 'neutral', validation: 'neutral',
  finished: 'good', approved: 'good',
};
const worse = (a: AttentionOutcome, b: AttentionOutcome) => attentionOutcomes.indexOf(a) >= attentionOutcomes.indexOf(b) ? a : b;
export const NEEDS_ME = 'Needs me';
/** `name` where a tier is named, `count` after a number ("3 my turn"), `glyph` its 8×8 shape. */
export const attentionTierInfo: Record<AttentionTier, { name: string; count: string; glyph: 'asking' | 'my-turn' | 'finished' }> = {
  asking: { name: 'Asking me', count: 'asking', glyph: 'asking' },
  turn: { name: 'My turn', count: 'my turn', glyph: 'my-turn' },
  finished: { name: 'Finished', count: 'finished', glyph: 'finished' },
};
/** The highest tier among reasons: an item that asks and has finished is Asking me. */
export function attentionTier(reasons: readonly AttentionReason[]): AttentionTier | undefined {
  return attentionTiers.find(tier => reasons.some(reason => attentionTierOf[reason] === tier));
}
/** Finished is listed and marked, not counted, unless the person asks for it (Settings → Notifications). */
export interface AttentionCounting { countFinished?: boolean }
export const countsAsNeedsMe = (tier: AttentionTier, counting: AttentionCounting = {}) => tier !== 'finished' || counting.countFinished === true;
/** `needsMe` is the one number: the rail, Dock, sheet header and dashboards all show it. `outcomes`
 * colours a mark that stands for several items: for each tier present, the worst outcome (bad, then
 * neutral, then good) among the items of that tier; an item without an outcome is neutral. */
export interface AttentionCounts { asking: number; turn: number; finished: number; needsMe: number; top?: AttentionTier; outcomes: Partial<Record<AttentionTier, AttentionOutcome>> }
export function attentionCounts(items: readonly { tier: AttentionTier; outcome?: AttentionOutcome }[], counting: AttentionCounting = {}): AttentionCounts {
  const counts: AttentionCounts = { asking: 0, turn: 0, finished: 0, needsMe: 0, outcomes: {} };
  for (const item of items) {
    counts[item.tier]++; if (countsAsNeedsMe(item.tier, counting)) counts.needsMe++;
    const outcome = item.outcome ?? 'neutral', known = counts.outcomes[item.tier];
    counts.outcomes[item.tier] = known ? worse(known, outcome) : outcome;
  }
  const top = attentionTiers.find(tier => counts[tier] > 0);
  return top ? { ...counts, top } : counts;
}
/** "2 asking · 3 my turn · 1 finished": tiers in order, zeros omitted. */
export function attentionCountText(counts: Pick<AttentionCounts, AttentionTier> & Partial<Pick<AttentionCounts, 'outcomes'>>, separator = ' · '): string {
  return attentionTiers.filter(tier => counts[tier] > 0).map(tier => {
    const outcome = attentionOutcomeText(counts.outcomes?.[tier], counts[tier]);
    return `${counts[tier]} ${attentionTierInfo[tier].count}${outcome ? ` (${outcome})` : ''}`;
  }).join(separator);
}
/** A tier's outcome in words beside its count, so a green or red mark for several items is never colour alone: the worst
 * outcome among `count` items, nothing when it is neutral. */
export function attentionOutcomeText(outcome: AttentionOutcome | undefined, count: number) {
  if (outcome === 'bad') return count > 1 ? 'some went wrong' : 'went wrong';
  if (outcome === 'good') return count > 1 ? 'all went well' : 'went well';
  return undefined;
}
/** Accessible name of a mark: the tier, then the reason in words ("Asking me: Needs permission"). */
export const attentionLabel = (tier: AttentionTier, detail?: string) => detail ? `${attentionTierInfo[tier].name}: ${detail}` : attentionTierInfo[tier].name;
/** The rail button: `Needs me: N` counts Asking me and My turn; the title spells out every tier. */
export function needsMeButton(counts: AttentionCounts): { label: string; title: string } {
  const text = attentionCountText(counts);
  return { label: counts.needsMe ? `${NEEDS_ME}: ${counts.needsMe}` : NEEDS_ME, title: text ? `${NEEDS_ME} · ${text}` : `${NEEDS_ME} · nothing needs me` };
}
/** How long something has waited, as text only: "now", "4m", "3h", "2d". */
export function attentionAge(since: string | undefined, now: number): string {
  const at = since ? Date.parse(since) : NaN;
  if (Number.isNaN(at)) return '';
  const minutes = Math.max(0, Math.floor((now - at) / 60_000));
  return minutes < 1 ? 'now' : minutes < 60 ? `${minutes}m` : minutes < 1440 ? `${Math.floor(minutes / 60)}h` : `${Math.floor(minutes / 1440)}d`;
}
type AttentionNode = GraphNode & { activity?: string; attention?: string };
/** `notes` are the trigger-supplied reasons; `details` show each signal's note, or
 * its category label when its trigger gave none. */
export interface AttentionItem { identity: string; node: AttentionNode; aliases: AttentionNode[]; reasons: AttentionReason[]; notes: string[]; details: string[];
  /** The outcome of each of `details`, at the same index. */
  outcomes: AttentionOutcome[];
  /** The highest tier among `reasons`. */
  tier: AttentionTier;
  /** The outcome of the tier mark: the worst among the signals that give the item its tier. */
  outcome: AttentionOutcome;
  /** When the oldest unread cycle among the aliases was raised, if recorded. */
  since?: string }
export const ATTENTION_NOTE_LENGTH = 48;
/** One plain line: no control or format characters, collapsed spaces, no
 * trailing period, at most ATTENTION_NOTE_LENGTH code points. */
export function attentionNote(text: string | undefined): string | undefined {
  const value = text?.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim().replace(/\.+$/, '').trimEnd();
  if (!value) return undefined;
  const points = [...value];
  return points.length <= ATTENTION_NOTE_LENGTH ? value : `${points.slice(0, ATTENTION_NOTE_LENGTH - 1).join('').trimEnd()}…`;
}
const unread = (node: AttentionNode) => node.attentionSeenVersion === undefined || node.attentionSeenVersion !== (node.attentionVersion ?? 0);
const isReason = (value: unknown): value is AttentionReason => typeof value === 'string' && Object.hasOwn(attentionReasons, value);
const isOutcome = (value: unknown): value is AttentionOutcome => attentionOutcomes.includes(value as AttentionOutcome);
interface Signal { reason: AttentionReason; note: string | undefined; outcome: AttentionOutcome }
function signals(node: AttentionNode, seen = false): Signal[] {
  if (!seen && !unread(node)) return [];
  const all = [{ reason: node.attention, note: node.attentionNote, outcome: node.attentionOutcome },
    ...Object.entries(node.attentionSources ?? {}).map(([source, reason]) => ({ reason, note: node.attentionNotes?.[source], outcome: node.attentionOutcomes?.[source] }))];
  return all.flatMap(signal => isReason(signal.reason) ? [{ reason: signal.reason, note: signal.note, outcome: isOutcome(signal.outcome) ? signal.outcome : attentionOutcomeOf[signal.reason] }] : []);
}
/** Reasons that keep waiting on the person after their alert was seen: a question, a review, an approval gate, a failure to fix. */
export const WAITING_REASONS: readonly AttentionReason[] = ['input', 'review', 'error', 'checks-failing', 'validation'];
/** What still waits on the person whether or not the alert was seen, with its tier and detail, the outcome of the mark (the
 * worst of the waiting signals of that tier) and of the detail; nothing when only notices remain. */
export function nodeWaitingAttention(node: AttentionNode): { tier: AttentionTier; outcome: AttentionOutcome; detail: string; detailOutcome: AttentionOutcome; since?: string } | undefined {
  const waiting = signals(node, true).filter(signal => WAITING_REASONS.includes(signal.reason)), tier = attentionTier(waiting.map(signal => signal.reason));
  if (!tier) return undefined;
  const { details, outcomes, outcome } = described(waiting);
  return { tier, outcome: outcome!, detail: details[0], detailOutcome: outcomes[0], ...(node.attentionAt ? { since: node.attentionAt } : {}) };
}
export function nodeAttentionReasons(node: AttentionNode): AttentionReason[] {
  const values = new Set(signals(node).map(signal => signal.reason));
  return (Object.keys(attentionReasons) as AttentionReason[]).filter(reason => values.has(reason));
}
/** Notes and details of unread signals across nodes (aliases), in reason order. Each detail has the worst
 * outcome of the signals that say it; the mark has the worst outcome of the signals of the highest tier. */
export function attentionDetails(nodes: readonly AttentionNode[]): { notes: string[]; details: string[]; outcomes: AttentionOutcome[]; outcome?: AttentionOutcome } {
  return described(nodes.flatMap(node => signals(node)));
}
function described(signals: readonly Signal[]): ReturnType<typeof attentionDetails> {
  const order = Object.keys(attentionReasons) as AttentionReason[];
  const all = [...signals].sort((a, b) => order.indexOf(a.reason) - order.indexOf(b.reason));
  const noted = new Set(all.filter(signal => signal.note).map(signal => signal.reason)), phrases = new Map<string, AttentionOutcome>();
  for (const signal of all.filter(signal => signal.note || !noted.has(signal.reason))) {
    const text = signal.note ?? attentionReasons[signal.reason], known = phrases.get(text);
    phrases.set(text, known ? worse(known, signal.outcome) : signal.outcome);
  }
  const tier = attentionTier(all.map(signal => signal.reason)), marked = all.filter(signal => attentionTierOf[signal.reason] === tier).map(signal => signal.outcome);
  return { notes: [...new Set(all.flatMap(signal => signal.note ? [signal.note] : []))], details: [...phrases.keys()], outcomes: [...phrases.values()],
    ...(marked.length ? { outcome: marked.reduce(worse) } : {}) };
}

/** Freeze only the unread cycles actually presented; a newer cycle or a new
 * alias cannot be accidentally dismissed by a delayed UI/MCP acknowledgement. */
export function attentionReceipt(nodes: readonly AttentionNode[], id: string) {
  const target = nodes.find(node => node.id === id);
  return { id, versions: Object.fromEntries(nodes.filter(node => target && (node.id === id || target.resourceId && node.resourceId === target.resourceId))
    .filter(node => nodeAttentionReasons(node).length).map(node => [node.id, node.attentionVersion ?? 0])) };
}

/** The tier a receipt would bring back, while every cycle it names is unchanged and still has a reason;
 * undefined once the item moved on, so an open that was acknowledged cannot be un-seen by mistake. */
export function attentionRestorable(nodes: readonly AttentionNode[], receipt: { id: string; versions: Record<string, number> }): { tier: AttentionTier } | undefined {
  const named = Object.entries(receipt.versions);
  if (!named.length) return undefined;
  const reasons = new Set<AttentionReason>();
  for (const [id, version] of named) {
    const node = nodes.find(node => node.id === id);
    if (!node || (node.attentionVersion ?? 0) !== version) return undefined;
    for (const signal of signals(node, true)) reasons.add(signal.reason);
  }
  const tier = attentionTier([...reasons]);
  return tier ? { tier } : undefined;
}

/** Its process went with a restart: no attention of its own, only resuming brings it back. Only a lost session has
 * ended without a known outcome; an exit leaves the item idle or complete. */
export const sessionLost = (node: { activity?: string; pose?: string }) => node.activity === 'unknown' && node.pose === 'ended';

/** The tier one node shows on its own card, with its reason in words and since when. */
export function nodeAttention(node: AttentionNode): { tier: AttentionTier; outcome: AttentionOutcome; reasons: AttentionReason[]; detail: string; details: string[]; outcomes: AttentionOutcome[]; since?: string } | undefined {
  const reasons = nodeAttentionReasons(node), tier = attentionTier(reasons);
  if (!tier) return undefined;
  const { details, outcomes, outcome } = attentionDetails([node]);
  return { tier, outcome: outcome!, reasons, detail: details.join(' · '), details, outcomes, ...(node.attentionAt ? { since: node.attentionAt } : {}) };
}

/** Tier counts over cards as they are drawn, one per node: a plot's members, a selection. */
export function memberAttentionCounts(nodes: readonly AttentionNode[], counting: AttentionCounting = {}): AttentionCounts {
  return attentionCounts(nodes.flatMap(node => { const tier = attentionTier(nodeAttentionReasons(node)); return tier ? [{ tier, outcome: attentionDetails([node]).outcome }] : []; }), counting);
}

/** One resource, one entry; done is independent from new attention. Prefer the
 * actionable alias as the navigation target, never one hidden by its project.
 * Sorted by tier, then the newest first, then reason and title. */
export function attentionItems(nodes: readonly AttentionNode[], projectId?: string): AttentionItem[] {
  const groups = new Map<string, AttentionItem>();
  const order = Object.keys(attentionReasons) as AttentionReason[];
  for (const node of nodes) {
    const reasons = nodeAttentionReasons(node);
    if ((projectId && node.projectId !== projectId) || !isDrawn(node, nodes) || !reasons.length) continue;
    const identity = node.resourceId ?? node.id, reason = reasons[0];
    const group: AttentionItem = groups.get(identity) ?? { identity, node, aliases: [], reasons: [], notes: [], details: [], outcomes: [], tier: 'finished', outcome: 'neutral' };
    group.aliases.push(node);
    if (node.attentionAt && (!group.since || node.attentionAt < group.since)) group.since = node.attentionAt;
    for (const reason of reasons) if (!group.reasons.includes(reason)) group.reasons.push(reason);
    const currentReason = nodeAttentionReasons(group.node)[0];
    if (order.indexOf(reason) < order.indexOf(currentReason)
      || (reason === currentReason && node.id.localeCompare(group.node.id) < 0)) group.node = node;
    group.reasons.sort((a, b) => order.indexOf(a) - order.indexOf(b)); Object.assign(group, attentionDetails(group.aliases)); group.tier = attentionTier(group.reasons)!; groups.set(identity, group);
  }
  return orderAttention([...groups.values()]);
}

export type AttentionOrder = 'newest' | 'oldest';
/** Tiers first, then time within a tier (Needs me's toggle flips only that); undated cycles stay last either way. */
export function orderAttention(items: readonly AttentionItem[], time: AttentionOrder = 'newest'): AttentionItem[] {
  const order = Object.keys(attentionReasons) as AttentionReason[], rank = (item: AttentionItem) => attentionTiers.indexOf(item.tier), flip = time === 'newest' ? -1 : 1;
  const waited = (a: AttentionItem, b: AttentionItem) => a.since === b.since ? 0 : !a.since ? 1 : !b.since ? -1 : (a.since < b.since ? -1 : 1) * flip;
  return [...items].sort((a, b) => rank(a) - rank(b) || waited(a, b) || order.indexOf(a.reasons[0]) - order.indexOf(b.reasons[0]) || a.node.title.localeCompare(b.node.title) || a.identity.localeCompare(b.identity));
}
