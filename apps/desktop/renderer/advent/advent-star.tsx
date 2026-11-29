import { useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { AdventSettings } from '../../../../packages/core/advent/advent.ts';
import type { JsonObject } from '../../../../src/resource-plugins/types.ts';
import { TREE_TYPE } from '../../../../src/resource-plugins/items/advent/definition.ts';
import { decorationList, withChristmasEve } from '../../../../src/resource-plugins/items/advent/tree.ts';
import type { PixelGrid } from '../../../../src/resource-plugins/items/advent/pixels.ts';
import { cardThumbnails, twinklePick } from './advent-card.ts';
import { ADVENT_GIFT_MODULES } from './advent-gifts.tsx';
import { useReducedMotion } from './advent-rules.ts';
import { AdventContext } from './advent-scene.ts';
import { ItemIcon } from '../icons.tsx';
import { FloatingPanel } from '../ui/floating-panel.tsx';
import { SettingRow, Switch } from '../settings-ui.tsx';

const GIFT = 'star-and-card', CARD_WIDTH = 300, TWINKLE_MS = 1400;
const twinkles = (options: Readonly<Record<string, unknown>> | undefined) => options?.twinkle === true;

function Thumbnail({ grid }: { grid: PixelGrid }) {
  return <svg viewBox={`0 0 ${grid.width} ${grid.height}`} shapeRendering="crispEdges" aria-hidden="true">
    {grid.paths().map(path => <path key={path.token} d={path.d} style={{ fill: `var(${path.token})` }} />)}</svg>;
}

/** The Christmas card (Day 24): a floating panel beside the tree whose star was clicked, "Merry Christmas" and one line, and
 * the 24 gifts as small pixel thumbnails with their day numbers. Escape or close shuts it and focus goes back to the star. */
function ChristmasCard({ at, star, close }: { at: { x: number; y: number }; star: HTMLElement; close(): void }) {
  return <FloatingPanel className="advent-card" label="Christmas card" closeLabel="Close Christmas card" close={close} at={at} style={{ width: CARD_WIDTH }} returnTo={() => star.isConnected ? star : null}
    title={<span className="advent-gift-window-title"><ItemIcon icon="gift" />Christmas card</span>}>
    <div className="advent-card-body">
      <p className="advent-card-greeting"><strong>Merry Christmas</strong>Twenty-four doors, one small thing behind each, together on one card.</p>
      <ol className="advent-card-grid" aria-label="The 24 gifts">
        {cardThumbnails(ADVENT_GIFT_MODULES).map(thumbnail => <li key={thumbnail.day} className="advent-card-tile" title={`Day ${thumbnail.day}: ${thumbnail.title}`} aria-label={`Day ${thumbnail.day}: ${thumbnail.title}`}>
          <b>{thumbnail.day}</b><Thumbnail grid={thumbnail.grid} /></li>)}
      </ol>
    </div>
  </FloatingPanel>;
}

/** Day 24 on the map, over it: every Christmas tree gets the star and the string of lights once, as ordinary decorations
 * (a tree whose `christmasEve` is set keeps what the person made of them); a click on a tree's star opens the Christmas
 * card; with Tree lights twinkle on, three lights at a time dim for 1.4 s (never under reduced motion). */
export function StarAndCard() {
  const { world, advent } = useContext(AdventContext), still = useReducedMotion(), twinkle = twinkles(advent?.giftOptions?.[GIFT]) && !still;
  const [card, setCard] = useState<{ at: { x: number; y: number }; star: HTMLElement }>(), arriving = useRef(new Set<string>());
  useEffect(() => {
    for (const tree of world.items(TREE_TYPE)) {
      if (tree.data.christmasEve === true || arriving.current.has(tree.nodeId)) continue;
      arriving.current.add(tree.nodeId);
      void world.saveData(tree.nodeId, { ...tree.data, decorations: withChristmasEve(decorationList(tree.data)) as unknown as JsonObject[], christmasEve: true })
        .catch(() => arriving.current.delete(tree.nodeId));
    }
  });
  useEffect(() => {
    const open = (event: Event) => {
      const star = event.target instanceof HTMLElement ? event.target : undefined, host = star?.closest<HTMLElement>('.live-workspace');
      if (!star || !host) return;
      const box = star.getBoundingClientRect(), origin = host.getBoundingClientRect();
      setCard({ star, at: { x: Math.max(8, Math.min(Math.round(box.right - origin.left + 24), Math.round(origin.width - CARD_WIDTH - 16))), y: Math.max(48, Math.round(box.top - origin.top - 40)) } });
    };
    document.addEventListener('act-christmas-card', open);
    return () => document.removeEventListener('act-christmas-card', open);
  }, []);
  useEffect(() => {
    if (!twinkle) return;
    const lights = () => [...document.querySelectorAll<SVGGElement>('.live-workspace .advent-tree-light')];
    const step = () => {
      const shown = lights(), dim = new Set(twinklePick(shown.length, Math.random));
      shown.forEach((light, index) => light.toggleAttribute('data-dim', dim.has(index)));
    };
    step();
    const timer = setInterval(step, TWINKLE_MS);
    return () => { clearInterval(timer); for (const light of lights()) light.removeAttribute('data-dim'); };
  }, [twinkle]);
  const host = card?.star.closest<HTMLElement>('.live-workspace');
  return card && host ? createPortal(<ChristmasCard at={card.at} star={card.star} close={() => setCard(undefined)} />, host) : null;
}

/** Settings → Advent Calendar, under Day 24: Tree lights twinkle, off by default. */
export function StarSettings({ advent, change, disabled }: { advent: AdventSettings; change(advent: AdventSettings): void; disabled: boolean }) {
  const options = advent.giftOptions?.[GIFT] ?? {};
  return <SettingRow label="Tree lights twinkle" description="Three lights on each tree dim slowly in turn." meta="Off by default" dependent disabled={disabled}>
    <Switch checked={twinkles(options)} disabled={disabled} aria-label="Tree lights twinkle" change={on => change({ ...advent, giftOptions: { ...advent.giftOptions, [GIFT]: { ...options, twinkle: on } } })} />
  </SettingRow>;
}
