import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

test('a sprite item draws no frame of its own: no card edge, no face, only selection and focus', () => {
  const css = readFileSync(join(import.meta.dirname, '../styles/cards.css'), 'utf8');
  assert.match(css, /\.map-card\.sprite-card::after \{\s*content: none;\s*\}/);
  assert.match(css, /\.map-card\.sprite-card,[^{]*\{[^}]*background: none;[^}]*border-color: transparent;/);
});

test('while the sled drives, its parked card is gone entirely, frame and handles too, not only hidden from inheritance', () => {
  const sled = readFileSync(join(import.meta.dirname, 'advent-sled.tsx'), 'utf8');
  assert.match(sled, /\{opacity:0;pointer-events:none\}/);
  assert.doesNotMatch(sled, /visibility:hidden/, 'a card that sets its own visibility stays visible under a hidden node');
});

test('a small sprite item outside a project stays drawn as itself; only the far zoom turns it into an icon tile', () => {
  const map = readFileSync(join(import.meta.dirname, '../project-map.tsx'), 'utf8');
  assert.match(map, /if \(data\.sprite && !expanded && !data\.far && renderNode\) return/);
});

test('the map items’ faces and the gift windows’ sprites use classes of their own, so one’s sizing never reaches the other', () => {
  const items = readFileSync(join(import.meta.dirname, '../../../../src/resource-plugins/items/advent/styles.css'), 'utf8');
  assert.doesNotMatch(items, /\.advent-sprite\b/);
  assert.match(items, /\.advent-item-face \{/);
});
