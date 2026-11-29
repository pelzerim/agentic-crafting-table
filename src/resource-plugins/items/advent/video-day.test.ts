import test from 'node:test';
import assert from 'node:assert/strict';
import { createResourcePluginRegistry } from '../../builtins.ts';
import { videoHeaderData } from '../video/views.ts';
import { parseVideoSource } from '../video/source.ts';

test('a video from the Advent calendar says so in the view’s meta row with its day, and nothing else changes', async () => {
  const youtube = parseVideoSource('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.deepEqual(videoHeaderData(youtube, { source: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }), { meta: ['YouTube'], link: { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', provider: 'YouTube' } });
  assert.deepEqual(videoHeaderData(youtube, { source: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', adventDay: 11 }),
    { status: { label: 'Day 11' }, meta: ['YouTube', 'From the Advent calendar'], link: { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', provider: 'YouTube' } });
  assert.deepEqual(videoHeaderData(youtube, { source: 'x', adventDay: 'eleven' }).status, undefined, 'only a day of the calendar counts');
  assert.deepEqual(videoHeaderData(parseVideoSource('/Users/example/Movies/demo.mp4'), {}), { meta: ['/Users/example/Movies/demo.mp4'] });
  assert.deepEqual(videoHeaderData(undefined, {}), { meta: ['No video file'] });
  assert.equal(createResourcePluginRegistry().get('workspace.video')?.validateData?.({ source: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', adventDay: 11 }), true, 'the day is kept with the item');
});
