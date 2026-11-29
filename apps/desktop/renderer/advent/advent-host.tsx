import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { WorkspaceCommand, WorkspaceState } from '../../../../packages/core/control.ts';
import type { MenuAction } from '../../../../packages/core/context-menu.ts';
import type { RemindersSnapshot } from '../../../../packages/core/reminders.ts';
import type { AppSettings, SettingsSnapshot } from '../../../../packages/core/settings.ts';
import { adventMapMenu, setGiftSwitchedOn } from '../../../../packages/core/advent/advent.ts';
import { watchAdventDay } from './advent-day.ts';
import { ADVENT_CALENDAR_BUILT_IN } from '../../../../packages/core/advent/built-in.ts';
import { isArchived, isBelow } from '../../../../src/graph/archive.ts';
import { Toast } from '../ui/notice.tsx';
import { useNotice } from '../use-notice.ts';
import { activeAdventGifts, adventNow } from './advent-now.ts';
import { AdventCalendar } from './advent-calendar.tsx';
import { ChristmasGreeting } from './advent-greeting.tsx';
import { AdventContext, AdventKeepers, AdventLayers, GiftWindow, openedAdventGift, startAdventGift } from './advent-gifts.tsx';
import { AdventDrawingContext, drawingGifts, stableScene } from './advent-scene.ts';
import type { AdventScene } from './advent-gifts.tsx';
import type { AdventWorld, GiftStartContext } from './advent-rules.ts';
import { backgroundWritesAllowed, giftHiddenItems, offeredItemTypes, onPlainMap, useWindowHidden } from './advent-rules.ts';
import { changeGiftOptions, updateAdvent } from './advent-write.ts';

type Point = { x: number; y: number };
/** What the map hands the calendar: its settings and state, how to change the workspace, and where the person is. */
export type AdventHostInput = {
  settings: SettingsSnapshot | undefined; reminders: RemindersSnapshot | undefined; layer: 'map' | 'below'; itemOpen: boolean; settingsOpen: boolean;
  state(): WorkspaceState | undefined; camera(): { x: number; y: number; zoom: number } | undefined;
  apply(commands: WorkspaceCommand[]): Promise<unknown>; reveal(nodeId: string): void; fail(message: string): void; openSettings(): void;
};
/** The calendar as the map sees it (docs/advent-calendar.md): the context its gifts read, the item types it offers and hides,
 * its rows in the map menu, and what it puts on screen. With the calendar not built in, all of it is inert. */
export type AdventHost = {
  wrap(children: ReactNode): ReactNode;
  offered<Type extends { advent?: { gift: string } }>(types: Type[]): Type[];
  hidden(nodes: readonly { id: string; resourceId?: string }[], resources: readonly { id: string; pluginId: string }[], typeOf: (pluginId: string) => { advent?: { gift: string } } | undefined): ReadonlySet<string>;
  menu(ground: boolean): MenuAction | undefined;
  /** Runs a map-menu entry of the calendar; false for any other entry. */
  run(id: string): boolean;
  status: ReactNode; overlays: ReactNode; notices: ReactNode; underCards: ReactNode;
};
const NONE: ReadonlySet<string> = new Set();
const INERT: AdventHost = { wrap: children => children, offered: types => types, hidden: () => NONE, menu: () => undefined, run: () => false, status: null, overlays: null, notices: null, underCards: null };

export const useAdventHost: (input: AdventHostInput) => AdventHost = ADVENT_CALENDAR_BUILT_IN ? useBuiltInAdventHost : () => INERT;

function useBuiltInAdventHost(input: AdventHostInput): AdventHost {
  const { settings, layer, itemOpen, settingsOpen, fail } = input, latest = useRef(input); latest.current = input;
  const [calendarOff, setCalendarOff] = useState<{ at: number }>(), calendarOffNotice = useNotice(calendarOff, true);
  const [giftHidden, setGiftHidden] = useState<{ id: string; title: string }>(), giftHiddenNotice = useNotice(giftHidden, true);
  const [sheetRequest, setSheetRequest] = useState(0), [giftWindow, setGiftWindow] = useState<string>(), [greetingRequest, setGreetingRequest] = useState(0);
  const hidden = useWindowHidden(), now = adventNow(), [, setDay] = useState(0);
  // A new day changes the doors and the gifts in effect (advent-day.ts).
  const enabled = settings?.value.advent.enabled ?? false;
  useEffect(() => watchAdventDay({
    now: adventNow, enabled, changed: () => setDay(day => day + 1), setTimer: (run, ms) => setTimeout(run, ms), clearTimer: timer => clearTimeout(timer as ReturnType<typeof setTimeout>),
    listen: (event, run) => {
      if (event === 'resume') return window.craftingTable.onSystemResume(run);
      const target = event === 'focus' ? window : document;
      target.addEventListener(event, run);
      return () => target.removeEventListener(event, run);
    },
  }), [enabled]);
  // The appearance gifts in effect (ADVENT-06), as one value that changes only when the set does.
  const key = settings ? [...activeAdventGifts(settings.value.advent)].sort().join(' ') : '';
  const active = useMemo(() => new Set(key.split(' ').filter(Boolean)), [key]);
  // Item views of the Advent package read the gifts in effect from here (items/advent/gifts.ts).
  useEffect(() => { document.documentElement.dataset.adventGifts = key; return () => { delete document.documentElement.dataset.adventGifts; }; }, [key]);
  // What a gift may see of the map and do on it: ordinary items and commands (Days 3, 4, 23, 24).
  const world = useMemo<AdventWorld>(() => {
    const apply = (commands: WorkspaceCommand[]) => latest.current.apply(commands).then(() => undefined);
    return {
      items: pluginId => {
        const state = latest.current.state();
        if (!state) return [];
        const resources = new Map(state.resources.filter(resource => resource.pluginId === pluginId).map(resource => [resource.id, resource]));
        return state.nodes.flatMap(node => {
          const resource = node.resourceId ? resources.get(node.resourceId) : undefined;
          return resource && !isArchived(node, state.nodes) && !isBelow(node, state.nodes) ? [{ nodeId: node.id, resourceId: resource.id, title: node.title, position: node.position, data: resource.data }] : [];
        });
      },
      view: () => { const camera = latest.current.camera() ?? { x: 70, y: 80, zoom: .85 }; return { x: -camera.x / camera.zoom, y: -camera.y / camera.zoom, width: innerWidth / camera.zoom, height: innerHeight / camera.zoom }; },
      addItem: ({ pluginId, title, data, position }) => apply([{ type: 'item.add', id: crypto.randomUUID(), resourceId: crypto.randomUUID(), pluginId, title, data, position }]),
      saveData: (nodeId, data) => apply([{ type: 'item.update', id: nodeId, data }]),
      move: (nodeId, position: Point) => apply([{ type: 'node.move', id: nodeId, position }]),
      place: nodeId => apply([{ type: 'node.place', id: nodeId }]),
    };
  }, []);
  const change = useCallback<AdventScene['changeAdvent']>(update => void updateAdvent(window.craftingTable, update).catch(error => latest.current.fail(error.message)), []);
  const hideGift = useCallback((id: string, title: string) => { setGiftHidden({ id, title }); change(advent => setGiftSwitchedOn(advent, id, false)); }, [change]);
  const showGreeting = useCallback(() => setGreetingRequest(request => request + 1), []), showFailure = useCallback((message: string) => latest.current.fail(message), []);
  const sceneRef = useRef<AdventScene>(undefined);
  const scene = sceneRef.current = stableScene(sceneRef.current, { active, layer, itemOpen, hidden, openGiftWindow: setGiftWindow, world, showGreeting, advent: settings?.value.advent, changeAdvent: change, hideGift, fail: showFailure });
  const startContext: GiftStartContext = {
    read: async () => (await window.craftingTable.workspaceRead()).state, apply: commands => latest.current.apply(commands).then(() => undefined), open: nodeId => latest.current.reveal(nodeId), fail,
    centre: () => { const camera = latest.current.camera() ?? { x: 70, y: 80, zoom: .85 }; return { x: (innerWidth / 2 - camera.x) / camera.zoom, y: (innerHeight / 2 - camera.y) / camera.zoom }; },
  };
  const advent: AppSettings['advent'] | undefined = settings?.value.advent;
  // Stable while the gifts in effect stay the same, so the map's memoised layout does not run again on every render.
  const offered = useCallback(<Type extends { advent?: { gift: string } }>(types: Type[]) => offeredItemTypes(types, active), [active]);
  const hiddenItems = useCallback<AdventHost['hidden']>((nodes, resources, typeOf) => giftHiddenItems(nodes, resources, typeOf, active), [active]);
  return {
    wrap: children => <AdventContext.Provider value={scene}><AdventDrawingContext.Provider value={drawingGifts(scene)}>{children}</AdventDrawingContext.Provider></AdventContext.Provider>,
    offered, hidden: hiddenItems,
    menu: ground => ground && layer === 'map' && advent && now ? adventMapMenu(advent, now) : undefined,
    run: id => {
      if (id === 'advent-open') { setSheetRequest(request => request + 1); return true; }
      if (!id.startsWith('advent:')) return false;
      const giftId = id.slice('advent:'.length), on = advent?.switchedOff.includes(giftId) ?? false;
      change(saved => setGiftSwitchedOn(saved, giftId, on));
      return true;
    },
    underCards: <AdventLayers place="UnderCards" />,
    status: advent && layer === 'map' && !itemOpen && <AdventCalendar advent={advent} sheetRequest={sheetRequest} onError={fail} onDisabled={() => setCalendarOff({ at: Date.now() })} openSettings={input.openSettings}
      startGift={id => { if (!startAdventGift(id, setGiftWindow, startContext)) fail('This gift arrives in a later build.'); }}
      opened={ids => { void ids.reduce((done, id) => done.then(() => openedAdventGift(id, world)), Promise.resolve()).catch(error => fail(error.message)); }} />,
    overlays: advent && <>
      <AdventLayers place="OverMap" />
      <AdventKeepers advent={advent} reminders={input.reminders} mayWrite={backgroundWritesAllowed({ settingsOpen })} />
      <ChristmasGreeting advent={advent} allowed={onPlainMap({ layer, itemOpen, hidden, settingsOpen })} request={greetingRequest} />
      {giftWindow && now && <GiftWindow key={giftWindow} id={giftWindow} close={() => setGiftWindow(undefined)} now={now} options={advent.giftOptions?.[giftWindow] ?? {}}
        saveOptions={update => change(saved => changeGiftOptions(saved, giftWindow, update))} />}
    </>,
    notices: <>
      {calendarOff && calendarOffNotice.visible && <Toast tone="undo" title="Advent Calendar off" detail="Settings → Advent Calendar turns it on again."
        action={{ label: 'Undo', run: () => { setCalendarOff(undefined); change(saved => ({ ...saved, enabled: true })); } }}
        dismiss={() => setCalendarOff(undefined)} dismissLabel="Dismiss undo" />}
      {giftHidden && giftHiddenNotice.visible && <Toast tone="undo" title={giftHidden.title} detail="Settings → Advent Calendar brings it back."
        action={{ label: 'Undo', run: () => { const { id } = giftHidden; setGiftHidden(undefined); change(saved => setGiftSwitchedOn(saved, id, true)); } }}
        dismiss={() => setGiftHidden(undefined)} dismissLabel="Dismiss undo" />}
    </>,
  };
}
