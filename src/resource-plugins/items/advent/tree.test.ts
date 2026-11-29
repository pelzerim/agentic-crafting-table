import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DECORATIONS, DECORATION_LIMIT, DecorationEdits, cursorStep, TRAY_KINDS, TREE_HEIGHT, TREE_WIDTH, decorationAt, decorationList, moveDecoration, needleAt,
  placeDecoration, removeDecoration, snapDecoration, trayIconScale, treeGrid, validDecorationData, withChristmasEve,
} from './tree.ts';
import type { Decoration } from './tree.ts';

const tokens = readFileSync(join(import.meta.dirname, '../../../../apps/desktop/renderer/tokens.css'), 'utf8');
const lit = (grid: ReturnType<typeof treeGrid>) => Array.from({ length: grid.height }, (_, y) => Array.from({ length: grid.width }, (_, x) => grid.get(x, y) ? 'X' : '.').join(''));
/** A point on the middle of a needle block of block row `row`, column `column` (0 the leftmost of the widest row). */
const block = (column: number, row: number) => ({ x: 1 + column * 4 + 2, y: 12 + row * 4 + 2 });

test('the tree is block-built: tiers of 1, 3, 5, 3, 5, 7, 5, 7, 9 needle blocks, a two-block trunk, outlined and symmetric', () => {
  const grid = treeGrid();
  assert.deepEqual([grid.width, grid.height], [TREE_WIDTH, TREE_HEIGHT]);
  const widths = Array.from({ length: 9 }, (_, row) => Array.from({ length: 9 }, (_, column) => needleAt(block(column, row).x, block(column, row).y)).filter(Boolean).length);
  assert.deepEqual(widths, [1, 3, 5, 3, 5, 7, 5, 7, 9]);
  assert.equal(needleAt(block(4, 9).x, block(4, 9).y), false, 'the trunk is not needles');
  assert.equal(grid.get(block(4, 9).x, block(4, 9).y), '--act-advent-bark');
  assert.equal(grid.get(block(4, 0).x - 1, 12), '--act-advent-snow-hi', 'snow on the top block');
  assert.ok(grid.paths().some(path => path.token === '--act-advent-outline'));
  for (const row of lit(grid)) assert.equal(row, [...row].reverse().join(''), 'the silhouette is symmetric');
  for (const { token } of grid.paths()) assert.ok(tokens.includes(`${token}:`), `${token} is a token`);
});

test('every decoration is a small sprite whose letters are tokens; presents and the star may be larger', () => {
  assert.deepEqual(TRAY_KINDS, ['bauble-red', 'bauble-blue', 'bauble-violet', 'bauble-green', 'bauble-white', 'light-red', 'light-blue', 'light-violet', 'light-green', 'light-white', 'candy-cane', 'bow', 'bell', 'present', 'snow', 'star']);
  for (const [kind, decoration] of Object.entries(DECORATIONS)) {
    const limit = kind === 'present' || kind === 'star' ? 8 : 4;
    assert.ok(decoration.rows.length <= limit && decoration.rows.every(row => row.length <= limit && row.length === decoration.rows[0].length), kind);
    for (const letter of new Set(decoration.rows.join('').replaceAll('.', ''))) {
      assert.ok(decoration.palette[letter], `${kind} ${letter}`);
      assert.ok(tokens.includes(`${decoration.palette[letter]}:`), `${decoration.palette[letter]} is a token`);
    }
    assert.ok(decoration.label);
  }
  assert.ok(!Object.values(DECORATIONS).some(decoration => Object.values(decoration.palette).some(token => /amber|yellow|attention/.test(token))), 'no amber or yellow');
});

test('a branch decoration snaps to the grid centred on the pointer and goes on only where it touches a needle block', () => {
  const at = block(4, 8);
  assert.deepEqual(snapDecoration('bauble-red', at), { x: at.x - 1, y: at.y - 2 });
  assert.deepEqual(snapDecoration('bauble-red', { x: at.x + .7, y: at.y + .2 }), { x: at.x - 1, y: at.y - 2 }, 'a fraction of a pixel snaps down');
  assert.equal(snapDecoration('bauble-red', { x: 3, y: 14 }), undefined, 'the sky beside the top block');
  assert.equal(snapDecoration('light-blue', { x: 0, y: 0 }), undefined);
  assert.equal(snapDecoration('bell', { x: TREE_WIDTH - 1, y: block(8, 8).y }), undefined, 'a sprite reaching out of the tree is refused');
  assert.ok(snapDecoration('snow', block(1, 7)));
});

test('a present goes on the snow at the foot under the pointer, the star on the top block, and there is one star', () => {
  const present = snapDecoration('present', { x: 10, y: 20 }), height = DECORATIONS.present.rows.length;
  assert.ok(present);
  assert.equal(present.y + height - 1, 55, 'its bottom row on the snow line');
  assert.equal(present.x, 10 - Math.floor(DECORATIONS.present.rows[0].length / 2));
  assert.equal(snapDecoration('present', { x: 1, y: 50 }), undefined, 'beyond the mound');
  const star = snapDecoration('star', { x: 2, y: 50 });
  assert.deepEqual(star, { x: 15, y: 3 });
  const one = placeDecoration([], 'star', { x: 30, y: 30 })!, two = placeDecoration(one, 'star', { x: 5, y: 5 })!;
  assert.deepEqual(two.filter(entry => entry.kind === 'star'), [{ kind: 'star', x: 15, y: 3 }]);
});

test('placing, moving and removing keep every other entry, unknown kinds included, and stop at the limit', () => {
  const unknown = { kind: 'sparkler', x: 3, y: 4, glow: true } as Decoration;
  const placed = placeDecoration([unknown], 'bauble-red', block(4, 8))!;
  assert.deepEqual(placed[0], unknown);
  assert.equal(placeDecoration([unknown], 'bauble-red', { x: 0, y: 0 }), undefined);
  const moved = moveDecoration(placed, 1, block(2, 7))!;
  assert.deepEqual(moved[1], { kind: 'bauble-red', ...snapDecoration('bauble-red', block(2, 7))! });
  assert.equal(moveDecoration(placed, 1, { x: 0, y: 0 }), undefined, 'a move to the sky is refused');
  assert.equal(decorationAt(moved, block(2, 7)), 1);
  assert.equal(decorationAt(moved, { x: 3, y: 4 }), -1, 'an unknown kind is not drawn and cannot be hit');
  assert.deepEqual(removeDecoration(moved, 1), [unknown]);
  const full = Array.from({ length: DECORATION_LIMIT - 1 }, () => unknown);
  assert.equal(placeDecoration(full, 'bow', block(4, 8))!.length, DECORATION_LIMIT);
  assert.equal(placeDecoration([...full, unknown], 'bow', block(4, 8)), undefined, 'the limit counts every entry');
});

test('undo takes back the last change, clear removes everything and can be undone', () => {
  const edits = new DecorationEdits([] as Decoration[]);
  edits.apply(placeDecoration(edits.list, 'bow', block(4, 8))!);
  edits.apply(placeDecoration(edits.list, 'bell', block(3, 7))!);
  assert.equal(edits.list.length, 2);
  assert.equal(edits.undo(), true);
  assert.deepEqual(edits.list.map(entry => entry.kind), ['bow']);
  edits.apply([]);
  assert.equal(edits.list.length, 0);
  assert.equal(edits.undo(), true);
  assert.deepEqual(edits.list.map(entry => entry.kind), ['bow']);
  assert.equal(edits.undo(), true);
  assert.equal(edits.undo(), false, 'nothing left to undo');
  edits.reset([{ kind: 'bell', x: 1, y: 1 }]);
  assert.equal(edits.undo(), false, 'a change made elsewhere starts a new history');
});

test('decorations are kept as plain entries; anything a newer build adds is accepted and kept', () => {
  assert.equal(validDecorationData(undefined), true);
  assert.equal(validDecorationData([{ kind: 'bauble-red', x: 1, y: 2 }, { kind: 'sparkler', x: 0, y: 0, glow: 'soft' }]), true);
  for (const bad of [null, 'x', [{ kind: '', x: 1, y: 1 }], [{ kind: 'bow', x: 1.5, y: 1 }], [{ kind: 'bow', x: -1, y: 1 }], [{ kind: 'bow', x: 1 }], [7], Array.from({ length: 1001 }, () => ({ kind: 'bow', x: 1, y: 1 }))])
    assert.equal(validDecorationData(bad), false, JSON.stringify(bad)?.slice(0, 60));
  assert.deepEqual(decorationList({ decorations: [{ kind: 'bow', x: 1, y: 2, extra: 'kept' }] }), [{ kind: 'bow', x: 1, y: 2, extra: 'kept' }]);
  assert.deepEqual(decorationList({}), []);
});

test('the map draws what was placed, and an unknown kind draws nothing', () => {
  const at = snapDecoration('bauble-red', block(4, 8))!;
  const grid = treeGrid([{ kind: 'bauble-red', ...at }, { kind: 'sparkler', x: 0, y: 0 }]);
  const red = DECORATIONS['bauble-red'].rows.flatMap((row, y) => [...row].flatMap((letter, x) => DECORATIONS['bauble-red'].palette[letter] === '--act-advent-red' ? [[at.x + x, at.y + y]] : []));
  assert.ok(red.length > 0);
  for (const [x, y] of red) assert.equal(grid.get(x, y), '--act-advent-red');
  assert.equal(grid.get(0, 0), undefined);
  const plain = treeGrid(), starred = treeGrid([{ kind: 'star', ...snapDecoration('star', { x: 0, y: 0 })! }]);
  assert.equal(plain.paths().some(path => path.token === '--act-advent-star-glow'), false);
  assert.ok(starred.paths().some(path => path.token === '--act-advent-star-glow'), 'a star has its dotted halo');
});

test('Christmas Eve adds a star on top and a string of red, blue, violet and white lights on the needles, within the limit', () => {
  const eve = withChristmasEve([]);
  assert.deepEqual(eve.filter(entry => entry.kind === 'star'), [{ kind: 'star', x: 15, y: 3 }]);
  const lights = eve.filter(entry => entry.kind.startsWith('light-'));
  assert.ok(lights.length >= 8);
  assert.deepEqual([...new Set(lights.map(entry => entry.kind))].sort(), ['light-blue', 'light-red', 'light-violet', 'light-white']);
  for (const light of lights) assert.ok(snapDecoration(light.kind, { x: light.x, y: light.y + 1 }), `${light.kind} at ${light.x},${light.y} sits on needles`);
  const nearlyFull = Array.from({ length: DECORATION_LIMIT - 2 }, () => ({ kind: 'bow', x: 18, y: 40 }));
  assert.equal(withChristmasEve(nearlyFull).length, DECORATION_LIMIT);
  assert.equal(withChristmasEve(nearlyFull).filter(entry => entry.kind === 'star').length, 1, 'the star comes first');
  const placedStar = [{ kind: 'star', x: 15, y: 3 }];
  assert.equal(withChristmasEve(placedStar).filter(entry => entry.kind === 'star').length, 1);
});

test('the keyboard cursor steps one tree pixel, four with Shift, and stays on the tree', () => {
  assert.deepEqual(cursorStep({ x: 10, y: 10 }, 'ArrowLeft', false), { x: 9, y: 10 });
  assert.deepEqual(cursorStep({ x: 10, y: 10 }, 'ArrowDown', true), { x: 10, y: 14 });
  assert.deepEqual(cursorStep({ x: 0, y: 0 }, 'ArrowUp', false), { x: 0, y: 0 });
  assert.deepEqual(cursorStep({ x: TREE_WIDTH - 1, y: TREE_HEIGHT - 1 }, 'ArrowRight', true), { x: TREE_WIDTH - 1, y: TREE_HEIGHT - 1 });
  assert.equal(cursorStep({ x: 3, y: 3 }, 'Enter', false), undefined);
});

test('every decoration fills its tray tile, enlarged from its size on the tree, and has a name of its own', () => {
  for (const kind of TRAY_KINDS) {
    const { rows } = DECORATIONS[kind], scale = trayIconScale(kind), side = Math.max(rows[0].length + 2, rows.length + 2) * scale;
    assert.ok(side >= 24 && side <= 36, `${kind}: ${side} px`);
  }
  assert.equal(trayIconScale('light-red'), 8, 'a two-pixel light is drawn eight times its size');
  const labels = TRAY_KINDS.map(kind => DECORATIONS[kind].label);
  assert.equal(new Set(labels).size, labels.length);
  assert.ok(labels.every(label => label.length > 2));
});

test('the tree\'s hit areas and star button are bare: the workspace\'s legacy button chrome never paints over a decoration', () => {
  const css = readFileSync(join(import.meta.dirname, 'styles.css'), 'utf8');
  for (const name of ['advent-tree-hit', 'advent-tree-star'])
    assert.match(css, new RegExp(`\\.live-workspace \\.${name},\\s*\\.live-workspace \\.${name}:hover \\{[^}]*background: none;[^}]*border-radius: 0;`), name);
});
