import { useContext, useEffect, useRef } from 'react';
import type { AdventGiftModule, GiftKeeperProps } from './advent-rules.ts';
import { adventSeason } from '../../../../packages/core/advent/advent.ts';
import { adventItemsPlacedAgain } from '../../../../packages/core/advent/undrawn.ts';
import { adventNow } from './advent-now.ts';
import { changeGiftOptions } from './advent-write.ts';
import { AdventContext } from './advent-scene.ts';
import { Button } from '../ui/button.tsx';
import { sledPlace, snowmanPlace, treePlace } from './advent-places.ts';
import { SLED_CARD, SLED_TYPE, SNOWMAN_TYPE, TREE_TYPE } from '../../../../src/resource-plugins/items/advent/definition.ts';
import { TREE_HEIGHT } from '../../../../src/resource-plugins/items/advent/tree.ts';
import { StarAndCard, StarSettings } from './advent-star.tsx';
import { SNOWMAN_HEIGHT } from '../../../../src/resource-plugins/items/advent/snowman.ts';
import { SledLayer } from './advent-sled.tsx';

/** Under Day 24 in the calendar sheet: the Christmas greeting once more (ADVENT-C6). */
function GreetingAgain({ close }: { close(): void }) {
  const { showGreeting } = useContext(AdventContext);
  return <div className="advent-gift-actions"><Button size="sm" variant="quiet" onClick={() => { close(); showGreeting(); }}>Show the greeting again</Button></div>;
}

/** Places a gift's items clear when they are drawn again (`adventItemsPlacedAgain`), moving only them, never the person's
 * items that were put where they stood. */
function placedAgainKeeper(gift: string, pluginId: string) {
  return function PlacedAgainKeeper({ inEffect, mayWrite, advent }: GiftKeeperProps) {
    const { world, changeAdvent, fail } = useContext(AdventContext), was = useRef<boolean>(undefined), now = adventNow();
    const season = now && adventSeason(now) ? String(adventSeason(now)!.year) : undefined, placedIn = advent.giftOptions?.[gift]?.placedIn;
    useEffect(() => {
      if (!mayWrite || !season) return;
      const plan = adventItemsPlacedAgain({ inEffect, wasInEffect: was.current, options: { placedIn }, season });
      was.current = inEffect;
      if (!plan.place) return;
      void world.items(pluginId).reduce((done, item) => done.then(() => world.place(item.nodeId)), Promise.resolve())
        .then(() => { if (plan.options) changeAdvent(saved => changeGiftOptions(saved, gift, options => ({ ...options, ...plan.options }))); })
        .catch(error => fail(error instanceof Error ? error.message : String(error)));
    }, [inEffect, mayWrite, season, placedIn]);
    return null;
  };
}

/** The gifts that put things on the map (docs/advent-calendar.md, Days 3, 4, 23 and 24 and the greeting). */
export const WORLD_GIFT_MODULES: Readonly<Record<string, AdventGiftModule>> = {
  'christmas-tree-item': {
    // One tree stands beside the middle of the view; a tree kept from an earlier season is enough.
    opened: async world => { if (!world.items(TREE_TYPE).length) await world.addItem({ pluginId: TREE_TYPE, title: 'Christmas tree', data: {}, position: treePlace(world.view()) }); },
    Keeper: placedAgainKeeper('christmas-tree-item', TREE_TYPE),
  },
  'santa-sled': {
    // One sled parks at the lower left of the view; one kept from an earlier season is enough.
    opened: async world => { if (!world.items(SLED_TYPE).length) await world.addItem({ pluginId: SLED_TYPE, title: 'Santa’s sled', data: {}, position: sledPlace(world.view(), SLED_CARD) }); },
    UnderCards: SledLayer,
    Keeper: placedAgainKeeper('santa-sled', SLED_TYPE),
  },
  'snowman-item': {
    // One snowman stands beside the tree, or where a tree would; one kept from an earlier season is enough.
    opened: async world => {
      if (world.items(SNOWMAN_TYPE).length) return;
      const position = snowmanPlace(world.view(), world.items(TREE_TYPE).map(tree => tree.position), { tree: TREE_HEIGHT * 2, snowman: SNOWMAN_HEIGHT * 2 });
      await world.addItem({ pluginId: SNOWMAN_TYPE, title: 'Snowman', data: {}, position });
    },
    Keeper: placedAgainKeeper('snowman-item', SNOWMAN_TYPE),
  },
  'star-and-card': {
    // The star needs a tree: Day 24 opens Day 3 with it, which places one when the map has none.
    opensWith: ['christmas-tree-item'],
    Door: GreetingAgain, Settings: StarSettings, OverMap: StarAndCard,
  },
};
