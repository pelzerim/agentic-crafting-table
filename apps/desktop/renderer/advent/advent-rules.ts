import { useEffect, useState, useSyncExternalStore } from 'react';
import type { ComponentType } from 'react';
import type { AdventSettings } from '../../../../packages/core/advent/advent.ts';
import type { WorkspaceCommand, WorkspaceState } from '../../../../packages/core/control.ts';
import type { RemindersSnapshot } from '../../../../packages/core/reminders.ts';
import type { JsonObject } from '../../../../src/resource-plugins/types.ts';
import type { PixelGrid } from '../../../../src/resource-plugins/items/advent/pixels.ts';

/** Where a gift would draw (ADVENT-G3): the layer on screen, whether an item is open, whether the window is hidden; and
 * whether the gift is in effect (ADVENT-G4). */
export type GiftSurface = { inEffect: boolean; layer: 'map' | 'below'; itemOpen: boolean; hidden: boolean };
/** Whether a gift that draws on the map may draw now: in effect, on the map, the window shown, and no item open unless the
 * gift shows while one is. */
export function giftMayDraw(surface: GiftSurface, { whileItemOpen = false }: { whileItemOpen?: boolean } = {}): boolean {
  return surface.inEffect && surface.layer === 'map' && !surface.hidden && (whileItemOpen || !surface.itemOpen);
}

/** Whether the map shows on its own: the map layer, no item open, the window shown and Settings closed. The Christmas greeting
 * waits for it. */
export function onPlainMap(surface: Omit<GiftSurface, 'inEffect'> & { settingsOpen: boolean }): boolean {
  return surface.layer === 'map' && !surface.itemOpen && !surface.hidden && !surface.settingsOpen;
}
/** Whether the calendar may write settings or reminders without the person asking (a keeper's reminder, the greeting shown):
 * never while Settings is open, so its save never meets a revision it did not read (ADVENT-G9). */
export function backgroundWritesAllowed({ settingsOpen }: { settingsOpen: boolean }): boolean {
  return !settingsOpen;
}

/** What a gift window's body gets: how to close it, the calendar's date, and the gift's further choices
 * (`advent.giftOptions[id]`) with a way to change them through the settings write path. */
export type GiftWindowProps = { close(): void; now: Date; options: Record<string, unknown>; saveOptions(change: (options: Record<string, unknown>) => Record<string, unknown>): void };
/** What the gift window shows (ADVENT-G7): the gift's 12×12 glyph, an optional width (320 by default) and its body. */
export type GiftWindowSpec = { glyph: string; width?: number; Body: ComponentType<GiftWindowProps> };
/** What an activity's own `start` may do: read the workspace, place items beside the middle of the view, and open one. */
export type GiftStartContext = {
  read(): Promise<Pick<WorkspaceState, 'nodes' | 'resources'>>;
  centre(): { x: number; y: number };
  apply(commands: WorkspaceCommand[]): Promise<void>;
  open(nodeId: string): void;
  fail(message: string): void;
};
/** A keeper stays mounted while the map shows, in effect or not, so a gift can keep what it made in step with ADVENT-G4. */
export type GiftKeeperProps = { inEffect: boolean; mayWrite: boolean; advent: AdventSettings; reminders: RemindersSnapshot | undefined };
/** A reminder a gift made, drawn its own way while the gift is in effect: `Notice` beside the notice's text, `Row` before
 * the label in the reminders list. */
export type GiftReminderArt = { id: string; Notice: ComponentType; Row: ComponentType<{ due: boolean }> };
/** The map as a gift sees it: its items of a type (on the map, not archived), the part of the map in view, and the
 * ordinary commands to add an item, save its data and move it. */
export type Point = { x: number; y: number };
export type AdventItem = { nodeId: string; resourceId: string; title: string; position: Point; data: JsonObject };
export type AdventWorld = {
  items(pluginId: string): AdventItem[];
  view(): { x: number; y: number; width: number; height: number };
  addItem(item: { pluginId: string; title: string; data: JsonObject; position: Point }): Promise<void>;
  saveData(nodeId: string, data: JsonObject): Promise<void>;
  move(nodeId: string, position: Point): Promise<void>;
  /** Moves an item to the nearest clear spot from where it stands; the items around it stay. */
  place(nodeId: string): Promise<void>;
};
/** What a gift adds through `ADVENT_GIFT_MODULES`: an activity's own `start` or its `window`; `opened`, run once when its
 * door is opened, and `opensWith`; `Settings` for further switches under its row; `Door` for controls under its entry in the
 * calendar sheet; `UnderCards` drawn on the map under the cards, `OverMap` drawn over it; `Keeper` mounted while the map
 * shows; `reminder` for the art of a reminder it made. */
export type AdventGiftModule = {
  opened?(world: AdventWorld): void | Promise<void>;
  /** Doors this door opens with it, such as the tree a star needs; they open first. */
  opensWith?: readonly string[];
  Door?: ComponentType<{ close(): void }>;
  start?(context: GiftStartContext): void;
  window?: GiftWindowSpec;
  Settings?: ComponentType<{ advent: AdventSettings; change(advent: AdventSettings): void; disabled: boolean }>;
  UnderCards?: ComponentType;
  OverMap?: ComponentType;
  Keeper?: ComponentType<GiftKeeperProps>;
  reminder?: GiftReminderArt;
  /** Its picture on the Christmas card (Day 24). */
  thumbnail?(): PixelGrid;
};
/** The doors that open when `id` opens: the doors it opens with, then itself. */
export function doorsOpenedWith(id: string, modules: Readonly<Record<string, Pick<AdventGiftModule, 'opensWith'>>>): string[] {
  return [...modules[id]?.opensWith ?? [], id];
}
/** How an activity's Start runs: its own start, else its gift window; none means it has no Start yet. */
export function giftStart(module: AdventGiftModule | undefined): { kind: 'start'; start(context: GiftStartContext): void } | { kind: 'window'; window: GiftWindowSpec } | undefined {
  if (module?.start) return { kind: 'start', start: module.start };
  return module?.window ? { kind: 'window', window: module.window } : undefined;
}

/** An item type an Advent gift brings (ADVENT-G4): offered wherever a new item is chosen only while that gift is in effect. */
export type GiftItemType = { advent?: { gift: string } };
export function offeredItemTypes<Type extends GiftItemType>(types: readonly Type[], active: ReadonlySet<string>): Type[] {
  return types.filter(type => !type.advent || active.has(type.advent.gift));
}
/** The map items of gift types out of effect (ADVENT-G4): not drawn, and kept as they are until the gift is in effect again. */
export function giftHiddenItems(nodes: readonly { id: string; resourceId?: string }[], resources: readonly { id: string; pluginId: string }[], typeOf: (pluginId: string) => GiftItemType | undefined, active: ReadonlySet<string>): Set<string> {
  const hidden = new Set(resources.filter(resource => { const gift = typeOf(resource.pluginId)?.advent?.gift; return gift !== undefined && !active.has(gift); }).map(resource => resource.id));
  return new Set(nodes.filter(node => node.resourceId !== undefined && hidden.has(node.resourceId)).map(node => node.id));
}

type MotionQuery = { readonly matches: boolean; addEventListener(type: 'change', listener: () => void): void; removeEventListener(type: 'change', listener: () => void): void };
/** The system's reduced-motion choice as one store for the app: one media query, made when first read, and one change
 * listener, held only while something subscribes (ADVENT-G9). */
export function reducedMotionStore(media: (query: string) => MotionQuery) {
  let list: MotionQuery | undefined;
  const listeners = new Set<() => void>(), query = () => list ??= media('(prefers-reduced-motion: reduce)'), changed = () => listeners.forEach(listener => listener());
  return {
    read: () => query().matches,
    subscribe(listener: () => void) {
      if (!listeners.size) query().addEventListener('change', changed);
      listeners.add(listener);
      return () => { listeners.delete(listener); if (!listeners.size) query().removeEventListener('change', changed); };
    },
  };
}
const REDUCED_MOTION = reducedMotionStore(query => matchMedia(query));
/** Ids without the hidden Advent items (`undrawn`): what a selection or a bulk action may take (ADVENT-G4). */
/** The present in the calendar's rail slot (ADVENT-C2): its lid is up exactly while the calendar sheet shows. */
export const presentLid = (sheetOpen: boolean): 'open' | 'closed' => sheetOpen ? 'open' : 'closed';
export const drawnIds = (ids: readonly string[], undrawn: ReadonlySet<string>) => undrawn.size ? ids.filter(id => !undrawn.has(id)) : [...ids];
/** Plots as the map shows them: their members without the hidden Advent items, so a plot's Select items, Leave plot or Send to
 * Undermap never reaches one; the plots themselves are kept as they are. */
export function drawnPlots<Plot extends { memberIds: readonly string[] }>(plots: readonly Plot[], undrawn: ReadonlySet<string>): Plot[] {
  return plots.map(plot => plot.memberIds.some(id => undrawn.has(id)) ? { ...plot, memberIds: plot.memberIds.filter(id => !undrawn.has(id)) } : plot);
}
/** True while the system asks for reduced motion (ADVENT-G2). */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(REDUCED_MOTION.subscribe, REDUCED_MOTION.read);
}
/** True while the window is hidden (ADVENT-G3). */
export function useWindowHidden(): boolean {
  const [hidden, setHidden] = useState(() => document.hidden);
  useEffect(() => {
    const change = () => setHidden(document.hidden);
    document.addEventListener('visibilitychange', change);
    return () => document.removeEventListener('visibilitychange', change);
  }, []);
  return hidden;
}
/** The art of the reminder `reminderId` while the gift that made it is in effect (ADVENT-G4); otherwise it is drawn like any
 * other reminder. */
export function giftReminderArt(modules: Readonly<Record<string, AdventGiftModule>>, active: ReadonlySet<string>, reminderId: string): GiftReminderArt | undefined {
  return Object.entries(modules).find(([id, module]) => active.has(id) && module.reminder?.id === reminderId)?.[1].reminder;
}
