import { ADVENT_DOORS } from '../../../../packages/core/advent/advent.ts';
import type { WorkspaceCommand, WorkspaceState } from '../../../../packages/core/control.ts';
import { isArchived } from '../../../../src/graph/archive.ts';
import { VIDEO_TYPE } from '../../../../src/resource-plugins/items/video/source.ts';
import type { AdventGiftModule, GiftStartContext } from './advent-rules.ts';

/** Day 11, Christmas video. */
export const CHRISTMAS_VIDEO_LINK = 'https://www.youtube.com/watch?v=aAkMkVFwAoo';
/** Day 17, Cinnamon rolls: a recipe video. */
export const CINNAMON_ROLLS_LINK = 'https://www.youtube.com/watch?v=sfHT7r4XoJY';
/** Day 19, Fireplace: hours of a burning fireplace, with no music. */
export const FIREPLACE_LINK = 'https://www.youtube.com/watch?v=UgHKb_7884o';
/** The video gifts and their links. A gift without a link has no Start; its door stays not ready until one is chosen. */
export const ADVENT_VIDEO_LINKS: Readonly<Record<string, string | undefined>> = {
  'christmas-video': CHRISTMAS_VIDEO_LINK, 'cinnamon-rolls': CINNAMON_ROLLS_LINK, 'fireplace-video': FIREPLACE_LINK,
};
const BESIDE = { x: 40, y: -24 };

type VideoGift = { day: number; title: string; link: string };
/** Start of a video gift: open the Video item it made before (by its `adventDay`) while that is not archived, or add one with
 * the gift's link beside the middle of the view and open that. The item is the person's from then on. */
export function videoGiftPlan(gift: VideoGift, state: Pick<WorkspaceState, 'nodes' | 'resources'>, centre: { x: number; y: number }, ids: { node: string; resource: string }): { open: string; commands?: WorkspaceCommand[] } {
  const made = new Set(state.resources.filter(resource => resource.pluginId === VIDEO_TYPE && resource.data.adventDay === gift.day).map(resource => resource.id));
  const before = state.nodes.find(node => node.resourceId && made.has(node.resourceId) && !isArchived(node, state.nodes));
  if (before) return { open: before.id };
  return { open: ids.node, commands: [{ type: 'item.add', id: ids.node, resourceId: ids.resource, pluginId: VIDEO_TYPE, title: gift.title, data: { source: gift.link, adventDay: gift.day }, position: { x: centre.x + BESIDE.x, y: centre.y + BESIDE.y } }] };
}

async function startVideoGift(id: string, link: string, context: GiftStartContext) {
  const door = ADVENT_DOORS.find(candidate => candidate.id === id)!;
  try {
    const plan = videoGiftPlan({ day: door.day, title: door.title, link }, await context.read(), context.centre(), { node: crypto.randomUUID(), resource: crypto.randomUUID() });
    if (plan.commands) await context.apply(plan.commands);
    context.open(plan.open);
  } catch (error) { context.fail((error as Error).message); }
}
/** The registry entries of the video gifts that have a link. */
export const VIDEO_GIFT_MODULES: Readonly<Record<string, AdventGiftModule>> = Object.fromEntries(Object.entries(ADVENT_VIDEO_LINKS)
  .flatMap(([id, link]) => link ? [[id, { start: (context: GiftStartContext) => { void startVideoGift(id, link, context); } }]] : []));
