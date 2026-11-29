import { useMemo } from 'react';
import type { CSSProperties } from 'react';
import { ANIMALS, pixelMask } from '../grazing.ts';
import type { LeadPose, WorkingAnimal } from '../grazing.ts';
import type { MarkWear } from '../working-mark.tsx';
import { FRONT_HAT, OUTFITS, hatRows, outfitRows, outfitSeed, outfitsFor, wearsSantaHat } from './outfits.ts';
import type { OutfitName } from './outfits.ts';
import { useAdventGift } from './advent-gifts.tsx';

/** The hats' and outfits' sprites as mask images, set on the map beside the working mark's own. */
export const adventMarkStyle = {
  '--working-hat-front-red': pixelMask(FRONT_HAT, 'R'), '--working-hat-front-trim': pixelMask(FRONT_HAT, 'W'),
  ...Object.fromEntries(([['sheep', hatRows('sheep')], ['raccoon', hatRows('raccoon')], ['kit', hatRows('raccoon', true)]] as const).flatMap(([name, rows]) => [[`--working-hat-${name}-red`, pixelMask(rows, 'R')], [`--working-hat-${name}-trim`, pixelMask(rows, 'W')]])),
  ...Object.fromEntries((Object.keys(OUTFITS) as OutfitName[]).flatMap(name => Object.keys(OUTFITS[name].palette).map(letter => [`--working-outfit-${name}-${letter}`, pixelMask(outfitRows(name), letter)]))),
} as CSSProperties;

/** One outfit in a paddock: a layer per colour, each cropped from the outfit's strip at the animal's place and facing. */
function Outfit({ name, animalWidth }: { name: OutfitName; animalWidth: number }) {
  const outfit = OUTFITS[name], width = outfit.rows[0].length;
  return <span data-outfit={name} style={{ '--outfit-x': outfit.x, '--outfit-x-left': animalWidth - outfit.x - width, '--outfit-above': outfit.above, '--outfit-width': width, '--outfit-height': outfit.rows.length } as CSSProperties}>
    {Object.entries(outfit.palette).map(([letter, token]) => <b key={letter} style={{ background: `var(${token})`, maskImage: `var(--working-outfit-${name}-${letter})` }} />)}
  </span>;
}

/** What the working animals wear while Day 1 (Santa hats) or Day 8 (Christmas outfits) may draw: outfits on a walking
 * animal, and the hat on any animal whose outfit is not a hat; a posed lead keeps its hat rather than a walking outfit. */
export function useAdventWear(): MarkWear | undefined {
  const hats = useAdventGift('santa-hats', { whileItemOpen: true }).mayDraw, outfits = useAdventGift('christmas-critters', { whileItemOpen: true }).mayDraw;
  return useMemo(() => !hats && !outfits ? undefined : {
    mark: outfits ? 'outfits' : undefined,
    paddock: ({ animal, kits, index, itemId, pose }: { animal: WorkingAnimal; kits: boolean; index: number; itemId: string; pose: LeadPose | undefined }) => {
      const worn = outfits && (index > 0 || pose === 'graze' || pose === 'command') ? outfitsFor({ animal, kits, index, seed: outfitSeed(itemId), command: index === 0 && pose === 'command' }) : [];
      return <>{worn.map(name => <Outfit key={name} name={name} animalWidth={index && kits && ANIMALS[animal].kit ? ANIMALS[animal].kit![0][0].length : ANIMALS[animal].width} />)}{wearsSantaHat({ hats, outfits: worn }) && <span />}</>;
    },
  }, [hats, outfits]);
}
