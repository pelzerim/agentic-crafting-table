import { useContext } from 'react';
import { ADVENT_DOORS } from '../../../../packages/core/advent/advent.ts';
import type { AdventSettings } from '../../../../packages/core/advent/advent.ts';
import type { RemindersSnapshot } from '../../../../packages/core/reminders.ts';
import { giftMayDraw, giftReminderArt, giftStart, useReducedMotion } from './advent-rules.ts';
import type { AdventGiftModule, AdventWorld, GiftStartContext, GiftWindowProps, GiftWindowSpec } from './advent-rules.ts';
import { AdventContext, AdventDrawingContext, giftDrawsIn } from './advent-scene.ts';
import { SnowLayer } from './snowfall.tsx';
import { FairyLightsInView } from './fairy-lights.tsx';
import { CandyCaneLayer } from './candy-cane.tsx';
import { AdventWreathLayer } from './wreath.tsx';
import { VIDEO_GIFT_MODULES } from './advent-videos.ts';
import { POEM_WINDOW } from './advent-poem.tsx';
import { COCOA_MODULE } from './advent-cocoa.tsx';
import { TIC_TAC_TOE_WINDOW } from './advent-tic-tac-toe.tsx';
import { STRETCH_WINDOW } from './advent-stretch.tsx';
import { ROCK_PAPER_SCISSORS_WINDOW } from './advent-rock-paper-scissors.tsx';
import { FORTUNE_WINDOW } from './advent-fortune.tsx';
import { MEMORY_WINDOW } from './advent-memory.tsx';
import { WORLD_GIFT_MODULES } from './advent-world.tsx';
import { GIFT_THUMBNAILS } from './advent-thumbnails.ts';
import { FloatingPanel } from '../ui/floating-panel.tsx';
import { ItemIcon } from '../icons.tsx';
import { Chip } from '../ui/chip.tsx';

/** Every gift's renderer part, by gift id (see "Adding a gift" in docs/architecture.md). A gift without an entry adds
 * nothing on screen beyond its door; Santa hats change the working mark through `useAdventGift` instead. */
const GIFT_MODULES: Readonly<Record<string, AdventGiftModule>> = {
  snow: { UnderCards: SnowLayer },
  'fairy-lights': { UnderCards: FairyLightsInView },
  ...VIDEO_GIFT_MODULES,
  'christmas-poem': { window: POEM_WINDOW },
  'cocoa-break': COCOA_MODULE,
  'tic-tac-toe': { window: TIC_TAC_TOE_WINDOW },
  'morning-stretch': { window: STRETCH_WINDOW },
  'rock-paper-scissors': { window: ROCK_PAPER_SCISSORS_WINDOW },
  'fortune-cookie': { window: FORTUNE_WINDOW },
  'memory-game': { window: MEMORY_WINDOW },
  'advent-wreath': { OverMap: AdventWreathLayer },
  'candy-cane-cursor': { OverMap: CandyCaneLayer },
  ...WORLD_GIFT_MODULES,
};
export const ADVENT_GIFT_MODULES: Readonly<Record<string, AdventGiftModule>> = Object.fromEntries([...new Set([...Object.keys(GIFT_THUMBNAILS), ...Object.keys(GIFT_MODULES)])]
  .map(id => [id, { thumbnail: GIFT_THUMBNAILS[id], ...GIFT_MODULES[id] }]));

export { AdventContext } from './advent-scene.ts';
export type { AdventScene } from './advent-scene.ts';

/** One gift's state for its drawing code: in effect, whether it may draw now, and whether it must keep still (ADVENT-G2). */
/** Whether the gift `id` may draw now, for a card or link to ask before it mounts anything of the gift: it reads only the
 * string of gifts that may draw, never the scene. */
export function useAdventMayDraw(id: string) {
  return giftDrawsIn(useContext(AdventDrawingContext), id);
}
export function useAdventGift(id: string, options?: { whileItemOpen?: boolean }) {
  const scene = useContext(AdventContext), still = useReducedMotion(), inEffect = scene.active.has(id);
  return { inEffect, mayDraw: giftMayDraw({ ...scene, inEffect }, options), still };
}

/** The layers of every gift in effect that draws on the map: under the cards inside the map's viewport, or over the map. */
export function AdventLayers({ place }: { place: 'UnderCards' | 'OverMap' }) {
  const scene = useContext(AdventContext);
  return <>{Object.entries(ADVENT_GIFT_MODULES).map(([id, module]) => {
    const Layer = module[place];
    return Layer && giftMayDraw({ ...scene, inEffect: scene.active.has(id) }) ? <Layer key={id} /> : null;
  })}</>;
}

/** Every gift's keeper, in effect or not, while the map shows; `mayWrite` is false while Settings is open. */
export function AdventKeepers({ advent, reminders, mayWrite }: { advent: AdventSettings; reminders: RemindersSnapshot | undefined; mayWrite: boolean }) {
  const scene = useContext(AdventContext);
  return <>{Object.entries(ADVENT_GIFT_MODULES).map(([id, module]) => {
    const Keeper = module.Keeper;
    return Keeper ? <Keeper key={id} inEffect={scene.active.has(id)} mayWrite={mayWrite} advent={advent} reminders={reminders} /> : null;
  })}</>;
}
/** The art of a reminder a gift in effect made, for the reminders list and notice. */
export function useAdventReminderArt(reminderId: string) {
  return giftReminderArt(ADVENT_GIFT_MODULES, useContext(AdventContext).active, reminderId);
}

/** Starts an activity through its module: its own start, or its gift window. False when it has neither. */
export function startAdventGift(id: string, openWindow: (id: string) => void, context: GiftStartContext): boolean {
  const start = giftStart(ADVENT_GIFT_MODULES[id]);
  if (start?.kind === 'start') start.start(context);
  else if (start?.kind === 'window') openWindow(id);
  return Boolean(start);
}
export const hasAdventStart = (id: string) => Boolean(giftStart(ADVENT_GIFT_MODULES[id]));
/** Runs what a gift does once when its door is opened, such as placing its item on the map. */
export function openedAdventGift(id: string, world: AdventWorld): Promise<void> {
  return Promise.resolve(ADVENT_GIFT_MODULES[id]?.opened?.(world));
}

/** Where focus goes back to when what it came from is gone: the selected door while the sheet is open, else the present. */
export const adventFocusHome = () => document.querySelector<HTMLElement>('.advent-sheet .advent-door[aria-current="true"]') ?? document.querySelector<HTMLElement>('.advent-gift');

/** The gift window (ADVENT-G7): the app's floating panel centred over the map, 320 px wide unless the gift asks for 340, a
 * header with the gift's glyph, title and day chip, and the gift's body. One at a time; the header drags it; Escape or close
 * shuts it and focus goes back where it was opened from, or, when that is gone (a menu, the sheet), to the sheet's door or the
 * present. */
export function GiftWindow({ id, close, now, options, saveOptions }: { id: string; close(): void } & Omit<GiftWindowProps, 'close'>) {
  const door = ADVENT_DOORS.find(candidate => candidate.id === id), spec: GiftWindowSpec | undefined = ADVENT_GIFT_MODULES[id]?.window;
  if (!door || !spec) return null;
  const width = spec.width ?? 320, Body = spec.Body;
  return <FloatingPanel className="advent-gift-window" label={door.title} closeLabel={`Close ${door.title}`} close={close} style={{ width }} returnTo={adventFocusHome}
    at={{ x: Math.round((innerWidth - width) / 2), y: Math.max(48, Math.round(innerHeight / 2 - 220)) }}
    title={<span className="advent-gift-window-title"><ItemIcon icon={spec.glyph} />{door.title}</span>}
    extras={<Chip variant="mono">Day {String(door.day).padStart(2, '0')}</Chip>}>
    <div className="advent-gift-window-body"><Body close={close} now={now} options={options} saveOptions={saveOptions} /></div>
  </FloatingPanel>;
}
