import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { GREETING_FONT, GREETING_LINES, GREETING_MS, SPAWN_UNTIL_MS, garlandGrid, greetingFlakes, greetingScale, greetingOpacity, dismissGreeting, greetingStarts, letteringGrid, letteringRows } from './advent-greeting.ts';
import { onPlainMap } from './advent-rules.ts';

const tokens = readFileSync(join(import.meta.dirname, '../tokens.css'), 'utf8');

test('the greeting says its words in two lines of pixel letters, every letter drawn, eight rows high', () => {
  assert.deepEqual(GREETING_LINES, ['Merry Christmas,', 'have a nice time with your family!']);
  for (const letter of new Set(GREETING_LINES.join(''))) {
    const glyph = GREETING_FONT[letter];
    assert.ok(glyph, `"${letter}" has a glyph`);
    assert.equal(glyph.length, 8, letter);
    assert.ok(glyph.every(row => row.length === glyph[0].length && /^[X.]+$/.test(row)), letter);
  }
  const rows = letteringRows('Me');
  assert.equal(rows.length, 8);
  assert.equal(rows[0].length, GREETING_FONT.M[0].length + 2 + GREETING_FONT.e[0].length, 'two columns between letters');
  assert.throws(() => letteringRows('Q?'), /no pixel letter/);
});

test('the lettering is Advent red with a white pixel edge; the garland is needles with red baubles; all tokens', () => {
  const grid = letteringGrid('Merry');
  const tones = new Set(grid.paths().map(path => path.token));
  assert.deepEqual([...tones].sort(), ['--act-advent-red', '--act-advent-snow-hi']);
  assert.equal(grid.width, letteringRows('Merry')[0].length + 2, 'room for the edge');
  const garland = garlandGrid(60);
  assert.equal(garland.width, 60);
  const garlandTones = new Set(garland.paths().map(path => path.token));
  assert.ok(garlandTones.has('--act-advent-red') && garlandTones.has('--act-advent-needle'));
  for (const token of [...tones, ...garlandTones]) assert.ok(tokens.includes(`${token}:`), token);
});

test('it stays ten seconds, then fades in four steps; stars and flakes stop coming before it leaves', () => {
  assert.equal(greetingOpacity(0), 1);
  assert.equal(greetingOpacity(GREETING_MS - 1), 1);
  assert.deepEqual([0, 150, 300, 450].map(after => greetingOpacity(GREETING_MS + after)), [.8, .6, .4, .2]);
  assert.equal(greetingOpacity(GREETING_MS + 600), 0, 'gone');
  const flakes = greetingFlakes(7);
  assert.ok(flakes.length >= 24 && flakes.length <= 48, 'a few dozen');
  assert.ok(flakes.every(flake => flake.delay >= 0 && flake.delay < SPAWN_UNTIL_MS && SPAWN_UNTIL_MS < GREETING_MS));
  assert.ok(flakes.every(flake => flake.x >= 0 && flake.x <= 1 && flake.speed >= 18 && flake.speed <= 34));
  assert.deepEqual([...new Set(flakes.map(flake => flake.kind))].sort(), ['flake', 'star']);
  assert.deepEqual(greetingFlakes(7), flakes, 'the same seed, the same sky');
});

test('the second line is plain lettering in the bright ink, without an edge, large enough to read and as wide as the first', () => {
  const small = letteringGrid(GREETING_LINES[1], { edge: false });
  assert.deepEqual([...new Set(small.paths().map(path => path.token))], ['--act-ink-bright']);
  assert.equal(small.width, letteringRows(GREETING_LINES[1])[0].length, 'no room for an edge');
  const scale = greetingScale(1280), first = letteringGrid(GREETING_LINES[0]).width * scale * 2, second = small.width * scale;
  assert.ok(scale >= 3, 'each pixel of the small letters is at least 3 px');
  assert.ok(second <= 1280 * .5 && Math.abs(first - second) < 40, `${first} and ${second} px wide`);
  assert.equal(greetingScale(640), 2, 'never smaller than 2 px a pixel');
});

test('narrow letters are two columns wide so a stroke never stands alone between gaps', () => {
  for (const letter of ['i', 'l', '!']) assert.ok(GREETING_FONT[letter][0].length >= 2, letter);
});

test('the greeting stands on a quiet backdrop of the map’s ground, with stepped corners and no border, so it reads over cards', () => {
  const css = readFileSync(join(import.meta.dirname, '../styles/advent/advent-world.css'), 'utf8');
  const card = css.match(/\.advent-greeting-card \{([^}]*)\}/)![1];
  assert.match(card, /background: color-mix\(in srgb,var\(--act-bg\) 92%,transparent\);/);
  assert.match(card, /clip-path: var\(--act-shape-panel\);/);
  assert.doesNotMatch(card, /border/);
});

test('a key or a click while the greeting shows sends it away and goes nowhere else', () => {
  const calls: string[] = [];
  dismissGreeting({ preventDefault: () => calls.push('prevent'), stopPropagation: () => calls.push('stop') }, () => calls.push('hide'));
  assert.deepEqual(calls.sort(), ['hide', 'prevent', 'stop']);
});

test('the greeting starts once a day, when due, on the plain map only: not over Settings, an open item, the Undermap or a hidden window', () => {
  const plain = { layer: 'map' as const, itemOpen: false, hidden: false, settingsOpen: false };
  const start = (change: Partial<Parameters<typeof greetingStarts>[0]> = {}) => greetingStarts({ allowed: onPlainMap(plain), showing: false, due: true, shownToday: false, ...change });
  assert.equal(start(), true);
  assert.equal(start({ allowed: onPlainMap({ ...plain, settingsOpen: true }) }), false, 'Settings is open');
  assert.equal(start({ allowed: onPlainMap({ ...plain, itemOpen: true }) }), false);
  assert.equal(start({ allowed: onPlainMap({ ...plain, layer: 'below' }) }), false);
  assert.equal(start({ allowed: onPlainMap({ ...plain, hidden: true }) }), false);
  assert.equal(start({ showing: true }), false);
  assert.equal(start({ shownToday: true }), false, 'once a day');
  assert.equal(start({ due: false }), false);
});
