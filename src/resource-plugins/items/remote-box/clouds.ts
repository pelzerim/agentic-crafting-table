/**
 * The three clouds at an agent that runs on a box (BOX-MAP-06): one small and two tiny, placed by rules from a seed made of the
 * item's id, so a card keeps its clouds for good, at every size, with nothing stored. Pure: the map draws what this answers.
 */

export type CloudKind = 'small' | 'tiny';
export type CloudEdge = 'top' | 'right' | 'bottom' | 'left';
/** One cloud in card-independent terms: its side, a fraction along it, its size, whether it is mirrored and how far out it sits (0..1). */
export interface CloudSpec { kind: CloudKind; edge: CloudEdge; f: number; s: number; mirror: boolean; depth: number }
/** How the box is drawn: its clouds, thinned to dots while it is stopped, a quiet dashed outline while it is interrupted. */
export type CloudLook = 'running' | 'stopped' | 'interrupted';

/** Nothing reaches further than this past the card. */
export const CLOUD_REACH = 24;
/** The lobes ([dx, dy, r] in units of s) over a flat base, and the half extents, of the two shapes. */
const SHAPES: Readonly<Record<CloudKind, { lobes: readonly (readonly [number, number, number])[]; base: readonly [number, number]; half: readonly [number, number]; under: 'two' | 'flat' }>> = {
  small: { lobes: [[-12, -6, 7], [0, -11, 11], [12, -7, 8]], base: [-17, 34], half: [20, 11], under: 'two' },
  tiny: { lobes: [[-5, -4, 4], [1, -7, 6], [7, -4, 4]], base: [-9, 18], half: [10, 6.5], under: 'flat' },
};
const EDGES: readonly CloudEdge[] = ['top', 'right', 'bottom', 'left'];
/** The card the rules are checked on: a medium card, so a card's clouds are the same at every size. */
const RULE_CARD = { width: 220, height: 84 };
/** The arrangement taken when no draw passes the rules within the bounded redraws. */
export const FALLBACK_CLOUDS: readonly CloudSpec[] = [
  { kind: 'small', edge: 'right', f: 0.75, s: 1.1, mirror: false, depth: 0.5 },
  { kind: 'tiny', edge: 'left', f: 0.5, s: 1.1, mirror: true, depth: 0.5 },
  { kind: 'tiny', edge: 'bottom', f: 0.1, s: 1, mirror: false, depth: 0.5 },
];

/** A 32-bit hash of the item id (FNV-1a), the seed of its clouds. */
export function cloudSeed(itemId: string) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < itemId.length; index++) hash = Math.imul(hash ^ itemId.charCodeAt(index), 0x01000193);
  return hash >>> 0;
}
/** mulberry32: a small seeded generator of numbers in [0, 1). */
function random(seed: number) {
  return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
function proposal(next: () => number, kind: CloudKind): CloudSpec {
  const pick = next(), lengths = [220, 84, 220, 84], total = 608;
  let sum = 0, edge: CloudEdge = 'left';
  for (let index = 0; index < 4; index++) { sum += lengths[index] / total; if (pick < sum) { edge = EDGES[index]; break; } }
  return { kind, edge, f: next(), s: kind === 'small' ? 1 + 0.3 * next() : 0.9 + 0.5 * next(), mirror: next() < 0.5, depth: next() };
}

/** A cloud's 2 px cells around its own centre at scale s, and their bounds. */
function localCells(kind: CloudKind, s: number, mirror: boolean) {
  const shape = SHAPES[kind], by = shape.half[1] * s, centre = -(kind === 'tiny' ? (mirror ? -1 : 1) * s : 0), test = inside(kind, centre, by, s, mirror);
  const reach = Math.ceil((shape.half[0] * s + 12) / 2) * 2, rows = Math.ceil((shape.half[1] * s * 2 + 12) / 2) * 2;
  const cells: [number, number, boolean][] = [];
  for (let y = -rows; y < by + 6; y += 2) for (let x = -reach; x < reach; x += 2) {
    if (!test(x, y)) continue;
    cells.push([x, y, test(x - 2, y) && test(x + 2, y) && test(x, y - 2) && test(x, y + 2)]);
  }
  const xs = cells.map(([x]) => x), ys = cells.map(([, y]) => y);
  return { cells, minX: Math.min(...xs), maxX: Math.max(...xs) + 2, minY: Math.min(...ys), maxY: Math.max(...ys) + 2 };
}

/**
 * Where a cloud sits on a card of width × height: its scale (smaller where a tiny cloud would not fit whole within the reach),
 * the offset of its cells, its centre and radius. A tiny cloud stands wholly outside the card; a small one may tuck under it by
 * up to half its depth; none goes further than CLOUD_REACH past the card.
 */
export function placeCloud(cloud: CloudSpec, width: number, height: number) {
  const horizontal = cloud.edge === 'top' || cloud.edge === 'bottom', k = height < 64 ? 0.75 : 1;
  let s = cloud.s * k, local = localCells(cloud.kind, s, cloud.mirror);
  const depthOf = (bounds: typeof local) => horizontal ? bounds.maxY - bounds.minY : bounds.maxX - bounds.minX;
  for (let tries = 0; cloud.kind === 'tiny' && depthOf(local) > CLOUD_REACH && tries < 8; tries++) { s *= Math.min(0.95, CLOUD_REACH / depthOf(local)); local = localCells(cloud.kind, s, cloud.mirror); }
  const depth = depthOf(local), along = horizontal ? width : height;
  // How far the cloud's outer edge stands past the card: a tiny one at least its whole depth, a small one at least half of it.
  const least = cloud.kind === 'tiny' ? depth : Math.min(depth / 2, CLOUD_REACH);
  // On the 2 px grid, rounded outward from the least, never past the reach.
  const outer = Math.min(CLOUD_REACH, Math.ceil((least + cloud.depth * Math.max(0, CLOUD_REACH - least)) / 2) * 2);
  const p = Math.round((6 + cloud.f * (along - 12)) / 2) * 2;
  const offset = cloud.edge === 'top' ? { x: p, y: -outer - local.minY }
    : cloud.edge === 'bottom' ? { x: p, y: height + outer - local.maxY }
      : cloud.edge === 'left' ? { x: -outer - local.minX, y: p }
        : { x: width + outer - local.maxX, y: p };
  const cx = offset.x + (local.minX + local.maxX) / 2, cy = offset.y + (local.minY + local.maxY) / 2;
  return { s, offset, local, cx, cy, radius: Math.max(local.maxX - local.minX, local.maxY - local.minY) / 2 };
}

/** Whether a proposed cloud keeps the rules with those already kept. */
export function cloudFits(cloud: CloudSpec, kept: readonly CloudSpec[]) {
  if (cloud.kind === 'small' && cloud.edge === 'top') return false;
  if (cloud.kind === 'small' && cloud.edge === 'bottom' && cloud.f > 0.2 && cloud.f < 0.8) return false;
  if (cloud.kind === 'small' && (cloud.edge === 'left' || cloud.edge === 'right') && cloud.f < 0.4) return false;
  if (cloud.edge === 'top' && cloud.f > 0.3 && cloud.f < 0.7) return false;
  if (kept.filter(other => other.edge === cloud.edge).length >= (cloud.edge === 'top' || cloud.edge === 'bottom' ? 1 : 2)) return false;
  for (const other of kept) {
    if (other.edge === cloud.edge && other.kind === cloud.kind) return false;
    const a = placeCloud(cloud, RULE_CARD.width, RULE_CARD.height), b = placeCloud(other, RULE_CARD.width, RULE_CARD.height);
    if (Math.hypot(a.cx - b.cx, a.cy - b.cy) < (a.radius + b.radius) * 0.9) return false;
  }
  return true;
}

/** The three clouds of an item: drawn from its seed, each kept only when it keeps the rules; a bounded number of redraws, then
 * the fallback arrangement, so it always ends with a valid draw. */
export function boxClouds(itemId: string): CloudSpec[] {
  const next = random(cloudSeed(itemId)), kinds: CloudKind[] = ['small', 'tiny', 'tiny'], kept: CloudSpec[] = [];
  for (let tries = 0; kept.length < 3 && tries < 80; tries++) {
    const cloud = proposal(next, kinds[kept.length]);
    if (cloudFits(cloud, kept)) kept.push(cloud);
  }
  for (let tries = 0; kept.length === 3 && new Set(kept.map(cloud => cloud.edge)).size < 2 && tries < 80; tries++) {
    const cloud = proposal(next, 'tiny');
    if (cloud.edge !== kept[0].edge && cloudFits(cloud, kept.slice(0, 2))) kept.splice(2, 1, cloud);
  }
  return kept.length === 3 && new Set(kept.map(cloud => cloud.edge)).size >= 2 ? kept : FALLBACK_CLOUDS.map(cloud => ({ ...cloud }));
}

const cell = (value: number) => Math.floor(value / 2) * 2 + 1;
/** Whether the 2 px cell around (x, y) belongs to the cloud placed at (cx, by) with scale s. */
function inside(kind: CloudKind, cx: number, by: number, s: number, mirror: boolean) {
  const shape = SHAPES[kind], m = mirror ? -1 : 1, [bx, bw] = shape.base, x0 = mirror ? cx - (bx + bw) * s : cx + bx * s, w = bw * s, r = 5 * s, top = by - 10 * s, h = 10 * s + 6;
  const rounded = (x: number, y: number) => {
    const dx = x - x0, dy = y - top;
    if (dx < 0 || dy < 0 || dx >= w || dy >= h) return false;
    const rx = Math.min(dx, w - dx), ry = Math.min(dy, h - dy);
    if (rx >= r || ry >= r) return true;
    const a = r - (Math.floor(rx / 2) * 2 + 1), b = r - (Math.floor(ry / 2) * 2 + 1);
    return a * a + b * b <= r * r;
  };
  const ellipse = (t: number) => Math.sqrt(Math.max(0, 1 - (2 * t - 1) ** 2));
  return (x: number, y: number) => {
    const qx = cell(x), qy = cell(y), t = (qx - x0) / w;
    const dip = shape.under === 'two' && t > 0 && t < 1 ? (t < 0.6 ? 2 * ellipse(t / 0.6) : 4 * ellipse((t - 0.6) / 0.4)) : 0;
    if (y >= by + 2 * Math.round(dip / 2)) return false;
    return rounded(x, y) || shape.lobes.some(([dx, dy, lobe]) => { const a = qx - (cx + m * dx * s), b = qy - (by + dy * s); return a * a + b * b <= (lobe * s) ** 2; });
  };
}

/** A cloud as 2 px cells relative to its card's top-left corner: the fill cells and the outline cells (a fill cell with an outside
 * neighbour). */
export function cloudCells(cloud: CloudSpec, width: number, height: number) {
  const { offset, local } = placeCloud(cloud, width, height), fill: [number, number][] = [], edge: [number, number][] = [];
  for (const [x, y, inner] of local.cells) (inner ? fill : edge).push([x + offset.x, y + offset.y]);
  return { fill, edge };
}
/** SVG path data of 2 px squares. */
export const cellsPath = (cells: readonly (readonly [number, number])[]) => cells.map(([x, y]) => `M${x} ${y}h2v2h-2z`).join('');
/** The cells drawn for a look: running, every cell; stopped, a sparse pattern of the fill and no outline; interrupted, every
 * other outline cell (a dashed ghost). `span` keeps only the part of the cloud between two fractions of its own width, left
 * to right, so a cloud that turns from one look to another is drawn as two parts (BOX-MAP-08). */
export function cloudLookCells(cells: ReturnType<typeof cloudCells>, look: CloudLook, span?: readonly [number, number]) {
  const part = span ? within(cells, span) : cells;
  if (look === 'running') return part;
  if (look === 'stopped') return { fill: [...part.fill, ...part.edge].filter(([x, y]) => (x / 2 + y / 2) % 3 === 0 && (y / 2) % 2 === 0), edge: [] };
  return { fill: [], edge: part.edge.filter(([x, y]) => (x / 2 + y / 2) % 2 === 0) };
}
function within(cells: ReturnType<typeof cloudCells>, [from, to]: readonly [number, number]) {
  const xs = [...cells.fill, ...cells.edge].map(([x]) => x), left = Math.min(...xs), width = Math.max(...xs) + 2 - left;
  const keep = ([x]: readonly [number, number]) => { const across = (x - left) / width; return across >= from && across < to; };
  return { fill: cells.fill.filter(keep), edge: cells.edge.filter(keep) };
}
