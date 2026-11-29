import { seedOf, seededRandom } from './advent-seed.ts';

/** Day 12, Fairy lights: a string of square bulbs along each link. The bulbs, their pace and which links carry them live
 * here; `direct-edge.tsx` draws them. */
export const FAIRY_LIGHTS = {
  /** One bulb every this many px along the link, the first half a pitch from its start; closer on a short link, so one of
   * `fewest` px or more carries at least `least` bulbs. */
  pitch: 18, least: 3, fewest: 40,
  /** How far a bulb dims, and the slowest and fastest time it takes to dim and come back, in seconds. A link's bulbs dim in
   * `groups` groups, each at its own pace, neighbours in different groups. */
  dim: .55, fastest: 4.5, slowest: 5.5, groups: 4,
  /** The most bulbs on the map at once: links in view carry them in their order until this many are drawn. */
  most: 300,
} as const;
export const BULB_TOKENS = ['--act-advent-red', '--act-advent-green', '--act-advent-bulb-blue', '--act-advent-bulb-white'] as const;
export type Bulb = { x: number; y: number; token: typeof BULB_TOKENS[number]; group: number };
type Point = { x: number; y: number };
type Box = { x: number; y: number; width: number; height: number };

/** The bulbs on a link from `from` to `to`, on whole pixels, coloured in turn, each in the dimming group after its
 * neighbour's. */
export function fairyBulbs(from: Point, to: Point): Bulb[] {
  const length = Math.hypot(to.x - from.x, to.y - from.y), bulbs: Bulb[] = [];
  const pitch = length >= FAIRY_LIGHTS.fewest ? Math.min(FAIRY_LIGHTS.pitch, length / FAIRY_LIGHTS.least) : FAIRY_LIGHTS.pitch;
  for (let along = pitch / 2, index = 0; along <= length - pitch / 2 + 1e-9; along += pitch, index++) {
    const share = along / length;
    bulbs.push({ x: Math.round(from.x + (to.x - from.x) * share), y: Math.round(from.y + (to.y - from.y) * share), token: BULB_TOKENS[index % BULB_TOKENS.length], group: index % FAIRY_LIGHTS.groups });
  }
  return bulbs;
}
/** The pace of a link's dimming groups, each with a start already under way; `seed` (the link's id) keeps them the same every
 * time the link is drawn. */
export function fairyPhases(seed: string): { period: number; delay: number }[] {
  const random = seededRandom(seedOf(seed));
  return Array.from({ length: FAIRY_LIGHTS.groups }, () => {
    const period = FAIRY_LIGHTS.fastest + random() * (FAIRY_LIGHTS.slowest - FAIRY_LIGHTS.fastest);
    return { period, delay: -random() * period };
  });
}
function crosses(from: Point, to: Point, view: Box): boolean {
  let start = 0, end = 1;
  const dx = to.x - from.x, dy = to.y - from.y;
  for (const [step, room] of [[-dx, from.x - view.x], [dx, view.x + view.width - from.x], [-dy, from.y - view.y], [dy, view.y + view.height - from.y]]) {
    if (step === 0) { if (room < 0) return false; continue; }
    const at = room / step;
    if (step < 0) start = Math.max(start, at); else end = Math.min(end, at);
    if (start > end) return false;
  }
  return true;
}
/** The links that carry lights: those in `view`, in their order, while the bulbs drawn stay within `most`; the rest keep
 * their plain line. */
export function fairyLinks(links: readonly { id: string; from: Point; to: Point }[], view: Box, most: number = FAIRY_LIGHTS.most): Set<string> {
  const lit = new Set<string>();
  let drawn = 0;
  for (const link of links) {
    if (!crosses(link.from, link.to, view)) continue;
    const count = fairyBulbs(link.from, link.to).length;
    if (!count) continue;
    if (drawn + count > most) break;
    lit.add(link.id);
    drawn += count;
  }
  return lit;
}
