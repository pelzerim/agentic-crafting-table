import test from 'node:test';
import assert from 'node:assert/strict';
import { glyphPath, PIXEL_GLYPHS, pixelGlyphMask } from './pixel-glyphs.ts';

const glyphs: Record<string, readonly string[]> = PIXEL_GLYPHS[8];
const rotate = (rows: readonly string[]) => rows.map((_, y) => rows.map((_, x) => rows[rows.length - 1 - x][y]).join(''));
const mirror = (rows: readonly string[]) => rows.map(row => [...row].reverse().join(''));

test('the working spark is its own 8×8 glyph, distinct from the plus, the Claude mark and every other status shape', () => {
  const working = glyphs.working;
  assert.ok(working, 'PIXEL_GLYPHS[8].working exists');
  assert.equal(working.length, 8);
  assert.ok(working.every(row => row.length === 8 && /^[.X]+$/.test(row)));
  for (const [name, rows] of Object.entries(glyphs)) if (name !== 'working') assert.notDeepEqual(working, rows, `working differs from ${name}`);
});

test('the working spark is a tilted four-point star: it survives a quarter turn but not a mirror, so it never reads as a plus', () => {
  const working = glyphs.working;
  assert.deepEqual(rotate(working), working);
  assert.notDeepEqual(mirror(working), working);
  assert.deepEqual(mirror(glyphs.plus), glyphs.plus);
  // No full row or column of lit cells: a plus's arms always make one.
  assert.ok(working.every(row => row !== 'XXXXXXXX'));
  assert.ok(working.every((_, x) => working.some(row => row[x] === '.')));
});

test('the video glyph is a 12×12 screen with a play mark, symmetric top to bottom', () => {
  const video: readonly string[] = (PIXEL_GLYPHS[12] as Record<string, readonly string[]>).video;
  assert.equal(video.length, 12);
  assert.ok(video.every(row => row.length === 12 && /^[.X]+$/.test(row)));
  assert.deepEqual([...video].reverse(), video);
  for (const [name, rows] of Object.entries(PIXEL_GLYPHS[12])) if (name !== 'video') assert.notDeepEqual(rows, video, `video differs from ${name}`);
});

test('the reminders bell is a 12×12 glyph of its own, symmetric like a bell', () => {
  const bell: readonly string[] = (PIXEL_GLYPHS[12] as Record<string, readonly string[]>).bell;
  assert.ok(bell, 'PIXEL_GLYPHS[12].bell exists');
  assert.equal(bell.length, 12);
  assert.ok(bell.every(row => row.length === 12 && /^[.X]+$/.test(row)));
  assert.deepEqual(mirror(bell), bell);
  for (const [name, rows] of Object.entries(PIXEL_GLYPHS[12])) if (name !== 'bell') assert.notDeepEqual(rows, bell, `bell differs from ${name}`);
});

test('the plot pin is an 8×8 glyph of its own, symmetric like a push pin', () => {
  const pin = glyphs.pin;
  assert.ok(pin, 'PIXEL_GLYPHS[8].pin exists');
  assert.equal(pin.length, 8);
  assert.ok(pin.every(row => row.length === 8 && /^[.X]+$/.test(row)));
  assert.deepEqual(mirror(pin), pin);
  for (const [name, rows] of Object.entries(glyphs)) if (name !== 'pin') assert.notDeepEqual(pin, rows, `pin differs from ${name}`);
});

test('the agent is a 12×12 glyph of its own, a symmetric head with an antenna, drawn like the other item icons', () => {
  const agent: readonly string[] = (PIXEL_GLYPHS[12] as Record<string, readonly string[]>).agent;
  assert.ok(agent, 'PIXEL_GLYPHS[12].agent exists');
  assert.equal(agent.length, 12);
  assert.ok(agent.every(row => row.length === 12 && /^[.X]+$/.test(row)));
  assert.deepEqual(mirror(agent), agent);
  for (const [name, rows] of Object.entries(PIXEL_GLYPHS[12])) if (name !== 'agent') assert.notDeepEqual(rows, agent, `agent differs from ${name}`);
});

test('the interface draws pixel glyphs, never emoji', async () => {
  const { execFileSync } = await import('node:child_process');
  const { readFileSync } = await import('node:fs');
  const files = execFileSync('git', ['ls-files', 'apps/desktop/renderer', 'src/resource-plugins', 'packages/plugin-sdk'], { encoding: 'utf8' }).split('\n')
    .filter(file => /\.(tsx?|css|mjs)$/.test(file) && !file.includes('.test.'));
  const emoji = /[\u{1F000}-\u{1FAFF}]|️/u;
  const found = files.flatMap(file => readFileSync(file, 'utf8').split('\n').flatMap((line, index) => emoji.test(line) ? [`${file}:${index + 1}`] : []));
  assert.deepEqual(found, [], 'draw icons as glyphs in src/resource-plugins/pixel-glyphs.ts; see the design guide in AGENTS.md');
});

test('the GitHub issue is a 12×12 glyph of its own: a ring around a dot, symmetric both ways', () => {
  const issue: readonly string[] = (PIXEL_GLYPHS[12] as Record<string, readonly string[]>)['circle-dot'];
  assert.ok(issue, 'PIXEL_GLYPHS[12][circle-dot] exists');
  assert.equal(issue.length, 12);
  assert.ok(issue.every(row => row.length === 12 && /^[.X]+$/.test(row)));
  assert.deepEqual(mirror(issue), issue);
  assert.deepEqual([...issue].reverse(), [...issue]);
  assert.equal(issue[0], '............'); assert.equal(issue[11], '............');
  for (const [name, rows] of Object.entries(PIXEL_GLYPHS[12])) if (name !== 'circle-dot') assert.notDeepEqual(rows, issue, `circle-dot differs from ${name}`);
});

test('a glyph as a CSS mask is an SVG data URI of its lit pixels, with no colour of its own', () => {
  const mask = pixelGlyphMask('close');
  const [, encoded] = /^url\("data:image\/svg\+xml,([^"]+)"\)$/.exec(mask) ?? [];
  assert.ok(encoded, mask);
  const svg = decodeURIComponent(encoded);
  assert.match(svg, /viewBox="0 0 8 8"/);
  assert.match(svg, /shape-rendering="crispEdges"/);
  assert.ok(svg.includes(`d="${glyphPath(PIXEL_GLYPHS[8].close)}"`));
  assert.doesNotMatch(svg, /fill|stroke|#[0-9a-f]{3}/i);
  assert.notEqual(pixelGlyphMask('chevron'), pixelGlyphMask('chevron-right'));
});

test('an agent on a box is marked by an 8×8 glyph of its own, a two-unit machine, distinct from the writes-to-provider arrow and every other glyph', async () => {
  const box = glyphs['on-box'];
  assert.ok(box, 'PIXEL_GLYPHS[8][on-box] exists');
  assert.equal(box.length, 8);
  assert.ok(box.every(row => row.length === 8 && /^[.X]+$/.test(row)));
  for (const [name, rows] of Object.entries(glyphs)) if (name !== 'on-box') assert.notDeepEqual(rows, box, `on-box differs from ${name}`);
  const { readFileSync } = await import('node:fs');
  assert.match(readFileSync(new URL('../../apps/desktop/renderer/icons.tsx', import.meta.url), 'utf8'), /'on-box': 'on-box'/, 'icons.tsx maps the status name to the glyph');
});

test('BOX-MAP-06: an agent on a box has a plain tiny cloud at far zoom, an 8×8 glyph of its own', async () => {
  const cloud = glyphs['box-cloud'];
  assert.ok(cloud, 'PIXEL_GLYPHS[8][box-cloud] exists');
  assert.equal(cloud.length, 8);
  assert.ok(cloud.every(row => row.length === 8 && /^[.X]+$/.test(row)));
  assert.ok(cloud.slice(1, 7).some(row => row.includes('X')) && !cloud[7].includes('X'), 'drawn in the rows a status cue uses');
  for (const [name, rows] of Object.entries(glyphs)) if (name !== 'box-cloud') assert.notDeepEqual(rows, cloud, `box-cloud differs from ${name}`);
  const { readFileSync } = await import('node:fs');
  assert.match(readFileSync(new URL('../../apps/desktop/renderer/icons.tsx', import.meta.url), 'utf8'), /'box-cloud': 'box-cloud'/);
});

test('QUEUE-02: the queue control is a 12×12 glyph of its own, one message in front of another, drawn in rows 1–10', async () => {
  const queue: readonly string[] = (PIXEL_GLYPHS[12] as Record<string, readonly string[]>).queue;
  assert.ok(queue, 'PIXEL_GLYPHS[12].queue exists');
  assert.equal(queue.length, 12);
  assert.ok(queue.every(row => row.length === 12 && /^[.X]+$/.test(row)));
  assert.equal(queue[0], '............'); assert.equal(queue[11], '............');
  for (const [name, rows] of Object.entries(PIXEL_GLYPHS[12])) if (name !== 'queue') assert.notDeepEqual(rows, queue, `queue differs from ${name}`);
  const { readFileSync } = await import('node:fs');
  assert.match(readFileSync(new URL('../../apps/desktop/renderer/icons.tsx', import.meta.url), 'utf8'), /queue: 'queue'/, 'icons.tsx maps the control name to the glyph');
});

test('QUEUE-13: the card mark for queued messages is an 8×8 glyph of its own, distinct from the message glyph and every other mark', async () => {
  const mark = glyphs['queue-mark'];
  assert.ok(mark, 'PIXEL_GLYPHS[8][queue-mark] exists');
  assert.equal(mark.length, 8);
  assert.ok(mark.every(row => row.length === 8 && /^[.X]+$/.test(row)));
  assert.ok(!mark[7].includes('X'), 'its last row stays empty like the other status cues');
  for (const [name, rows] of Object.entries(glyphs)) if (name !== 'queue-mark') assert.notDeepEqual(rows, mark, `queue-mark differs from ${name}`);
  const { readFileSync } = await import('node:fs');
  assert.match(readFileSync(new URL('../../apps/desktop/renderer/icons.tsx', import.meta.url), 'utf8'), /queue: 'queue-mark'/);
});

test('QUEUE-03: "When finished" is an 8×8 glyph of its own, a bar and then the send arrow, symmetric top to bottom like the send arrow', async () => {
  const next = glyphs['send-next'];
  assert.ok(next, 'PIXEL_GLYPHS[8][send-next] exists');
  assert.equal(next.length, 8);
  assert.ok(next.every(row => row.length === 8 && /^[.X]+$/.test(row)));
  assert.deepEqual(next.slice(0, 7).reverse(), next.slice(0, 7));
  assert.ok(next.slice(0, 7).every(row => row[0] === 'X'), 'the bar runs down its left edge');
  for (const [name, rows] of Object.entries(glyphs)) if (name !== 'send-next') assert.notDeepEqual(rows, next, `send-next differs from ${name}`);
  const { readFileSync } = await import('node:fs');
  assert.match(readFileSync(new URL('../../apps/desktop/renderer/icons.tsx', import.meta.url), 'utf8'), /'send-next': 'send-next'/);
});

test('AGENT-COFFEE-01: the coffee pointer is three 12×12 glyphs of their own, the steaming cup, the tipped cup and the empty cup, each drawn in rows 1–10', async () => {
  const big = PIXEL_GLYPHS[12] as Record<string, readonly string[]>, names = ['coffee-steaming', 'coffee-tipped', 'coffee-empty'];
  for (const name of names) {
    const rows = big[name];
    assert.ok(rows, `PIXEL_GLYPHS[12][${name}] exists`);
    assert.equal(rows.length, 12);
    assert.ok(rows.every(row => row.length === 12 && /^[.X]+$/.test(row)), name);
    assert.equal(rows[0], '............', name); assert.equal(rows[11], '............', name);
    for (const [other, otherRows] of Object.entries(big)) if (other !== name) assert.notDeepEqual(otherRows, rows, `${name} differs from ${other}`);
  }
  const lit = (rows: readonly string[]) => rows.flatMap((row, y) => [...row].flatMap((cell, x) => cell === 'X' ? [`${x},${y}`] : []));
  const steaming = new Set(lit(big['coffee-steaming']));
  assert.ok(lit(big['coffee-empty']).every(cell => steaming.has(cell)), 'the empty cup is the steaming cup without its steam and its coffee');
  assert.ok(big['coffee-empty'].slice(1, 5).every(row => !row.includes('X')), 'no steam over the empty cup');
  const { readFileSync } = await import('node:fs');
  const icons = readFileSync(new URL('../../apps/desktop/renderer/icons.tsx', import.meta.url), 'utf8');
  for (const name of names) assert.match(icons, new RegExp(`'${name}': '${name}'`), `icons.tsx maps ${name}`);
});

test('AGENT-HANDOFF-01: the subagents control is a 12×12 glyph of its own, a figure stepping out of a box, drawn in rows 1–10', async () => {
  const glyph: readonly string[] = (PIXEL_GLYPHS[12] as Record<string, readonly string[]>)['subagent-out'];
  assert.ok(glyph, 'PIXEL_GLYPHS[12][subagent-out] exists');
  assert.equal(glyph.length, 12);
  assert.ok(glyph.every(row => row.length === 12 && /^[.X]+$/.test(row)));
  assert.equal(glyph[0], '............'); assert.equal(glyph[11], '............');
  for (const [name, rows] of Object.entries(PIXEL_GLYPHS[12])) if (name !== 'subagent-out') assert.notDeepEqual(rows, glyph, `subagent-out differs from ${name}`);
  const { readFileSync } = await import('node:fs');
  assert.match(readFileSync(new URL('../../apps/desktop/renderer/icons.tsx', import.meta.url), 'utf8'), /'subagent-out': 'subagent-out'/, 'icons.tsx maps the control name to the glyph');
});

test('the on call item is a 12×12 raccoon of its own: filled mask areas, symmetric, inside rows 1 to 10', () => {
  const glyph: readonly string[] = (PIXEL_GLYPHS[12] as Record<string, readonly string[]>)['raccoon-mask'];
  assert.ok(glyph, 'PIXEL_GLYPHS[12][raccoon-mask] exists');
  assert.equal(glyph.length, 12);
  assert.ok(glyph.every(row => row.length === 12 && /^[.X]+$/.test(row)));
  assert.deepEqual(mirror(glyph), glyph);
  assert.equal(glyph[0], '............'); assert.equal(glyph[11], '............');
  for (const [name, rows] of Object.entries(PIXEL_GLYPHS[12])) if (name !== 'raccoon-mask') assert.notDeepEqual(rows, glyph, `raccoon-mask differs from ${name}`);
});
