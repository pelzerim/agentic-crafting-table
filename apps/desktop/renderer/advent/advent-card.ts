import { ADVENT_DOORS } from '../../../../packages/core/advent/advent.ts';
import type { PixelGrid } from '../../../../src/resource-plugins/items/advent/pixels.ts';
import { presentThumbnail } from './advent-thumbnails.ts';

/** The Christmas card's thumbnails (Day 24): every gift in day order, each drawn from the thumbnail its registry entry
 * supplies, or the present where it supplies none. */
export type CardThumbnail = { day: number; title: string; grid: PixelGrid };
export function cardThumbnails(modules: Readonly<Record<string, { thumbnail?(): PixelGrid }>>): CardThumbnail[] {
  return ADVENT_DOORS.map(door => ({ day: door.day, title: door.title, grid: (modules[door.id]?.thumbnail ?? presentThumbnail)() }));
}

/** Which three of `count` lights dim next while Tree lights twinkle is on; all of them when there are fewer. */
export function twinklePick(count: number, random: () => number): number[] {
  const left = Array.from({ length: count }, (_, index) => index), picked: number[] = [];
  while (picked.length < 3 && left.length) picked.push(left.splice(Math.floor(random() * left.length), 1)[0]);
  return picked;
}
