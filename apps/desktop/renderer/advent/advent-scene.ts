import { createContext } from 'react';
import type { AdventSettings } from '../../../../packages/core/advent/advent.ts';
import type { AppSettings } from '../../../../packages/core/settings.ts';
import { giftMayDraw } from './advent-rules.ts';
import type { AdventWorld, GiftSurface } from './advent-rules.ts';

/** What the map tells every gift: the gifts in effect (ADVENT-G4), where it is drawing (ADVENT-G3), how to open a gift
 * window (ADVENT-G7), the map as gifts may see and change it, how to show the Christmas greeting again (ADVENT-C6), the
 * calendar's settings (for a gift's `giftOptions`) and how to change them (a failed write shows as the map's error), and how
 * a gift switches itself off from the map with an Undo toast titled `title`, and how it shows a failure as the map's error. */
export type AdventScene = Omit<GiftSurface, 'inEffect'> & {
  active: ReadonlySet<string>; openGiftWindow(id: string): void; world: AdventWorld; showGreeting(): void;
  advent?: AdventSettings; changeAdvent(change: (advent: AppSettings['advent']) => AppSettings['advent']): void; hideGift(id: string, title: string): void; fail(message: string): void;
};
const NO_WORLD: AdventWorld = { items: () => [], view: () => ({ x: 0, y: 0, width: 0, height: 0 }), addItem: async () => {}, saveData: async () => {}, move: async () => {}, place: async () => {} };
export const AdventContext = createContext<AdventScene>({ active: new Set(), layer: 'map', itemOpen: false, hidden: false, openGiftWindow: () => {}, world: NO_WORLD, showGreeting: () => {}, changeAdvent: () => {}, hideGift: () => {}, fail: () => {} });
/** The scene to hand the map's context: `previous` while every field is the same, so its readers render again only when
 * something they read changes. */
export function stableScene(previous: AdventScene | undefined, next: AdventScene): AdventScene {
  if (!previous) return next;
  const keys = new Set([...Object.keys(previous), ...Object.keys(next)]) as Set<keyof AdventScene>;
  return [...keys].every(key => Object.is(previous[key], next[key])) ? previous : next;
}
/** The gifts that may draw on the map now (ADVENT-G3, G4), as one string of ids: all that cards and links read, so a settings
 * write, an item opened or the window hidden renders them again only when the string changes, and while no gift is in
 * effect it is always empty (ADVENT-G9). */
export function drawingGifts(scene: AdventScene): string {
  return [...scene.active].filter(id => giftMayDraw({ ...scene, inEffect: true })).sort().join(' ');
}
export const giftDrawsIn = (drawing: string, id: string) => drawing.split(' ').includes(id);
/** What cards and links read: {@link drawingGifts}. */
export const AdventDrawingContext = createContext('');
