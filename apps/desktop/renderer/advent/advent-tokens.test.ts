import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const css = readFileSync(join(import.meta.dirname, '../tokens.css'), 'utf8');
const lightAt = css.indexOf(':root[data-theme="light"]');
const declared = (block: string) => new Set([...block.matchAll(/--act-advent-([a-z-]+):/g)].map(match => match[1]));
const ADVENT_TOKEN_ROLES = ['red', 'red-deep', 'red-bg', 'green', 'green-deep', 'green-bg', 'needle-hi', 'needle', 'needle-lo', 'bark-hi', 'bark', 'bark-lo',
  'snow-hi', 'snow', 'snow-lo', 'flake', 'coal', 'coal-hi', 'outline', 'star', 'star-core', 'star-glow', 'star-ink', 'skin', 'sled', 'sled-lo', 'runner', 'deer', 'deer-belly', 'antler',
  'flame', 'flame-core', 'wax', 'wax-shade', 'bulb-blue', 'bulb-white', 'bulb-cap', 'cup', 'cup-rim', 'cup-ink', 'cheek', 'mallow', 'mallow-shade', 'cocoa', 'steam',
  'cookie', 'cookie-light', 'cookie-shade', 'mitten', 'mitten-line', 'mitten-opp', 'mitten-opp-line', 'cuff', 'cuff-line'];

test('the Advent colours are one set of roles, each with a dark and a light value, and nothing else', () => {
  assert.deepEqual([...declared(css.slice(0, lightAt))].sort(), [...ADVENT_TOKEN_ROLES].sort(), 'dark values');
  assert.deepEqual([...declared(css.slice(lightAt))].sort(), [...ADVENT_TOKEN_ROLES].sort(), 'light values');
});

test('no Advent colour is amber or yellow: amber is for Needs me', () => {
  for (const [, role, hex] of css.matchAll(/--act-advent-([a-z-]+):\s*#([0-9a-f]{6})/g)) {
    const [r, g, b] = [0, 2, 4].map(index => parseInt(hex.slice(index, index + 2), 16) / 255), max = Math.max(r, g, b), min = Math.min(r, g, b);
    if (max - min < .25) continue;
    const hue = max === r ? 60 * (((g - b) / (max - min)) % 6) : max === g ? 60 * ((b - r) / (max - min) + 2) : 60 * ((r - g) / (max - min) + 4);
    assert.ok(hue < 38 || hue > 65, `--act-advent-${role} #${hex} is amber or yellow (hue ${Math.round(hue)})`);
  }
});
