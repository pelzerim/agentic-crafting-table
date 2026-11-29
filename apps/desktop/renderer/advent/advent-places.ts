import type { Point } from './advent-rules.ts';

type View = { x: number; y: number; width: number; height: number };
/** World pixels between the middle of the view and a new tree; between a tree's centre and its snowman's; the sled's
 * distance from the lower left corner. Item positions are centres. */
const BESIDE_MIDDLE = 160, BESIDE_TREE = 84, CORNER = { left: 40, bottom: 80 };

/** Where a door's tree stands (Day 3): beside the middle of the current view. */
export function treePlace(view: View): Point {
  return { x: Math.round(view.x + view.width / 2 + BESIDE_MIDDLE), y: Math.round(view.y + view.height / 2) };
}
/** Where a door's snowman stands (Day 23): beside the first tree, their feet on one line, or beside where a door's tree
 * would stand, so that a tree placed later stands beside it. */
export function snowmanPlace(view: View, trees: readonly Point[], heights: { tree: number; snowman: number }): Point {
  const tree = trees[0] ?? treePlace(view);
  return { x: tree.x + BESIDE_TREE, y: Math.round(tree.y + heights.tree / 2 - heights.snowman / 2) };
}
/** Where a door's sled parks (Day 4): at the lower left of the current view. */
export function sledPlace(view: View, size: { width: number; height: number }): Point {
  return { x: Math.round(view.x + CORNER.left + size.width / 2), y: Math.round(view.y + view.height - CORNER.bottom - size.height / 2) };
}
