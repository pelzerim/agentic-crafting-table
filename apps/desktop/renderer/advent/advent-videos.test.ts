import test from 'node:test';
import assert from 'node:assert/strict';
import { ADVENT_DOORS } from '../../../../packages/core/advent/advent.ts';
import { parseVideoSource } from '../../../../src/resource-plugins/items/video/source.ts';
import { ADVENT_VIDEO_LINKS, CHRISTMAS_VIDEO_LINK, CINNAMON_ROLLS_LINK, FIREPLACE_LINK, videoGiftPlan } from './advent-videos.ts';

const gift = { day: 11, title: 'Christmas video', link: CHRISTMAS_VIDEO_LINK };
const ids = { node: 'node-new', resource: 'resource-new' };
const video = (id: string, data: Record<string, unknown>) => ({ id: `r-${id}`, pluginId: 'workspace.video', schemaVersion: 1, title: 'Video', data });
const node = (id: string, extra: Record<string, unknown> = {}) => ({ id, resourceId: `r-${id}`, title: 'Video', position: { x: 0, y: 0 }, ...extra });

test('Days 11, 17 and 19 each have a YouTube link and are ready', () => {
  assert.equal(CHRISTMAS_VIDEO_LINK, 'https://www.youtube.com/watch?v=aAkMkVFwAoo');
  assert.equal(CINNAMON_ROLLS_LINK, 'https://www.youtube.com/watch?v=sfHT7r4XoJY');
  assert.equal(FIREPLACE_LINK, 'https://www.youtube.com/watch?v=UgHKb_7884o');
  assert.equal(parseVideoSource(CHRISTMAS_VIDEO_LINK)?.kind, 'youtube');
  assert.deepEqual(Object.keys(ADVENT_VIDEO_LINKS), ['christmas-video', 'cinnamon-rolls', 'fireplace-video']);
  for (const [id, link] of Object.entries(ADVENT_VIDEO_LINKS)) {
    const door = ADVENT_DOORS.find(candidate => candidate.id === id)!;
    assert.equal(door.kind, 'activity');
    assert.equal(door.ready, Boolean(link), `${id} is ready exactly when it has a link`);
    assert.equal(link && parseVideoSource(link)?.kind, 'youtube', id);
  }
});

test('Start adds a Video item with the gift’s link and day beside the middle of the view, and opens it', () => {
  const plan = videoGiftPlan(gift, { nodes: [], resources: [] }, { x: 500, y: 300 }, ids);
  assert.deepEqual(plan, {
    open: 'node-new',
    commands: [{ type: 'item.add', id: 'node-new', resourceId: 'resource-new', pluginId: 'workspace.video', title: 'Christmas video', data: { source: CHRISTMAS_VIDEO_LINK, adventDay: 11 }, position: { x: 540, y: 276 } }],
  });
});

test('Start again opens the item it made before, wherever it was moved and whatever it was renamed', () => {
  const state = { nodes: [node('mine', { title: 'Our film', position: { x: 9, y: 9 } }), node('other')], resources: [video('mine', { source: 'https://youtu.be/aAkMkVFwAoo', adventDay: 11 }), video('other', { source: CHRISTMAS_VIDEO_LINK, adventDay: 17 })] };
  assert.deepEqual(videoGiftPlan(gift, state as never, { x: 0, y: 0 }, ids), { open: 'mine' });
});

test('an archived gift video is not reused: Start makes a new one', () => {
  const state = { nodes: [node('old', { archivedAt: '2026-12-11T10:00:00.000Z' })], resources: [video('old', { source: CHRISTMAS_VIDEO_LINK, adventDay: 11 })] };
  assert.equal(videoGiftPlan(gift, state as never, { x: 0, y: 0 }, ids).open, 'node-new');
});
