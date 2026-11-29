/** The working animals' Christmas wear: Santa hats (Day 1) and Christmas outfits (Day 8), as pixel rows over the sprites in
 * `grazing.ts`. */
import { ANIMALS, mirrored } from '../grazing.ts';
import type { WorkingAnimal } from '../grazing.ts';

/** Santa hats (ADVENT-07), one per walking sprite facing right, over its top row and the two above it: R the red cap, W the
 * white trim on the head and the bobble hanging behind. */
export const SANTA_HATS = {
  sheep: ['....WR.', '.....RR', '.....WW'],
  raccoon: ['.....WR..', '......RRR', '......WWW'],
  kit: ['...WR..', '....RRR', '....WWW'],
} as const;
/** The hat seen from the front, on an animal facing out of the card: the trim across the top of its head (between the
 * raccoon's ears), the cap above it and the bobble flopped to one side. */
export const FRONT_HAT = ['...RW', '.RRR.', '.WWW.'] as const;
/** A hat facing right, then left: the strip the stylesheet crops by the way the animal faces. */
export function hatRows(animal: WorkingAnimal = 'sheep', kit = false): string[] {
  const hat = kit && ANIMALS[animal].kit ? SANTA_HATS.kit : SANTA_HATS[animal];
  return [...hat, ...hat.map(mirrored)];
}

/** Christmas outfits (Day 8): what each animal wears or carries, facing right. `x` is the outfit's first column from the
 * animal's own, `above` how many rows it rises over the animal's top row; each letter is a colour token. */
export type Outfit = { rows: readonly string[]; x: number; above: number; palette: Readonly<Record<string, `--act-${string}`>> };
const RIBBON = '--act-advent-snow-hi';
export type OutfitName = 'sheep-hat' | 'sheep-sled' | 'raccoon-tree' | 'raccoon-present' | 'kit-scarf';
export const OUTFITS: Readonly<Record<OutfitName, Outfit>> = {
  'sheep-hat': { rows: SANTA_HATS.sheep, x: 0, above: 2, palette: { R: '--act-advent-red', W: RIBBON } },
  'sheep-sled': { rows: ['.W.W...', 'VVWVV..', 'VVWVV..', 'VVWVVYY', 'YYYYY..'], x: -7, above: 1, palette: { V: '--act-tone-violet', W: RIBBON, Y: '--act-advent-runner' } },
  'raccoon-tree': { rows: ['...W.....', '..hnn....', '.hnnnl...', '...t.....'], x: 0, above: 3, palette: { W: RIBBON, h: '--act-advent-needle-hi', n: '--act-advent-needle', l: '--act-advent-needle-lo', t: '--act-advent-bark' } },
  'raccoon-present': { rows: ['.W.W.', 'QQWQQ', 'WWWWW', 'QQWQQ', 'QQWQQ'], x: 10, above: 1, palette: { Q: '--act-advent-bulb-blue', W: RIBBON } },
  'kit-scarf': { rows: ['..R....', '...R...', '...R...'], x: 0, above: 0, palette: { R: '--act-advent-red' } },
};
/** An outfit facing right, then left: the strip the stylesheet crops by the way the animal faces. */
export function outfitRows(name: OutfitName): string[] {
  const rows = OUTFITS[name].rows;
  return [...rows, ...rows.map(mirrored)];
}
/** A number from an item's id that stays the same for the item, so its sheep keep their outfits. */
export const outfitSeed = (id: string) => [...id].reduce((sum, letter) => sum + letter.charCodeAt(0), 0);
/** What the animal in paddock `index` wears (0 is the item's own): a sheep the Santa hat or a gift sled, by the seed and in
 * turn along the flock; a raccoon a tree on its back and, while a command runs, the present it pushes; a kit a scarf. */
export function outfitsFor({ animal, kits, index, seed, command = false }: { animal: WorkingAnimal; kits: boolean; index: number; seed: number; command?: boolean }): OutfitName[] {
  if (animal === 'sheep') return [(seed + index) % 2 ? 'sheep-sled' : 'sheep-hat'];
  if (index > 0) return kits && ANIMALS[animal].kit ? ['kit-scarf'] : ['raccoon-tree'];
  return command ? ['raccoon-tree', 'raccoon-present'] : ['raccoon-tree'];
}
/** Whether an animal wears the Santa hat (ADVENT-07): while the hats are in effect, unless its Christmas outfit (Day 8)
 * already is a hat. */
export function wearsSantaHat({ hats, outfits }: { hats: boolean; outfits: readonly OutfitName[] }): boolean {
  return hats && !outfits.includes('sheep-hat');
}
