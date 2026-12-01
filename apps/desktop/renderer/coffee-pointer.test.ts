import test from 'node:test';
import assert from 'node:assert/strict';
import { COFFEE_TIP_MS, alongCard, coffeeBlocked, coffeeGesture, cupCursor, cupState } from './coffee-pointer.ts';
import { COFFEE_GAP_MS } from '../../../packages/core/agent-coffee.ts';

const keys = (held: Partial<Record<'ctrlKey' | 'altKey' | 'metaKey' | 'shiftKey', boolean>>, altGraph = false) =>
  ({ ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, ...held, getModifierState: (key: string) => key === 'AltGraph' && altGraph });

test('AGENT-COFFEE-01: the gesture is Ctrl and Alt held, without Cmd or Shift, and never AltGr', () => {
  assert.equal(coffeeGesture(keys({ ctrlKey: true, altKey: true })), true);
  assert.equal(coffeeGesture(keys({ ctrlKey: true })), false);
  assert.equal(coffeeGesture(keys({ altKey: true })), false);
  assert.equal(coffeeGesture(keys({ ctrlKey: true, altKey: true, metaKey: true })), false);
  assert.equal(coffeeGesture(keys({ ctrlKey: true, altKey: true, shiftKey: true })), false);
  assert.equal(coffeeGesture(keys({ ctrlKey: true, altKey: true }, true)), false, 'AltGr reports Ctrl+Alt on Windows and Linux');
  assert.equal(coffeeGesture({ ctrlKey: true, altKey: true, metaKey: false, shiftKey: false }), true, 'an event without getModifierState');
});

test('AGENT-COFFEE-01: the cup goes away while an item view is open, or a dialog, a menu or a text field has the focus', () => {
  const at = (selector: string | undefined) => ({ closest: (blockers: string) => selector && blockers.split(',').includes(selector) ? {} : null });
  assert.equal(coffeeBlocked({ itemOpen: false, focused: null, overlay: false }), false);
  assert.equal(coffeeBlocked({ itemOpen: false, focused: at(undefined), overlay: false }), false, 'a card or the map has the focus');
  assert.equal(coffeeBlocked({ itemOpen: true, focused: null, overlay: false }), true);
  assert.equal(coffeeBlocked({ itemOpen: false, focused: null, overlay: true }), true);
  for (const selector of ['input', 'textarea', '[role=dialog]', '[role=menu]', '.terminal-host']) assert.equal(coffeeBlocked({ itemOpen: false, focused: at(selector), overlay: false }), true, selector);
});

test('AGENT-COFFEE-01: the cup steams, tips for about 300 ms at a served click, and stays empty until the next one may go', () => {
  assert.equal(cupState(undefined, 1_000), 'steaming');
  assert.equal(cupState(1_000, 1_000), 'tipped');
  assert.equal(cupState(1_000, 1_000 + COFFEE_TIP_MS - 1), 'tipped');
  assert.equal(cupState(1_000, 1_000 + COFFEE_TIP_MS), 'empty');
  assert.equal(cupState(1_000, 1_000 + COFFEE_GAP_MS - 1), 'empty');
  assert.equal(cupState(1_000, 1_000 + COFFEE_GAP_MS), 'steaming');
});

test('AGENT-COFFEE-01: the pointer is the glyph at 2 px a pixel with a 1 px outline, in the tones it is given, its hotspot at the lip', () => {
  const tones = { cup: 'rgb(1, 2, 3)', coffee: 'rgb(4, 5, 6)', outline: 'rgb(7, 8, 9)' };
  const svg = (cursor: string) => decodeURIComponent(/^url\("data:image\/svg\+xml,(.*)"\) 3 11, auto$/.exec(cursor)?.[1] ?? '');
  const steaming = svg(cupCursor('steaming', tones)), tipped = svg(cupCursor('tipped', tones)), empty = svg(cupCursor('empty', tones));
  for (const drawn of [steaming, tipped, empty]) {
    assert.match(drawn, /width="26" height="26"/);
    assert.match(drawn, /fill="rgb\(7, 8, 9\)"/, 'the outline');
    assert.match(drawn, /fill="rgb\(1, 2, 3\)"/, 'the cup');
  }
  assert.match(steaming, /fill="rgb\(4, 5, 6\)"/, 'the full cup shows its coffee');
  assert.doesNotMatch(empty, /rgb\(4, 5, 6\)/, 'the empty cup has none');
  assert.notEqual(steaming, tipped); assert.notEqual(steaming, empty);
  assert.doesNotMatch(steaming + tipped + empty, /#[0-9a-f]{3,6}/i, 'no colour of its own');
});

test('AGENT-COFFEE-01: where along the card the pointer is, from its left edge to its right', () => {
  assert.equal(alongCard(150, { left: 100, width: 200 }), .25);
  assert.equal(alongCard(50, { left: 100, width: 200 }), 0);
  assert.equal(alongCard(400, { left: 100, width: 200 }), 1);
});

test('AGENT-COFFEE-01: the coffee and its lighter edge are two browns with a light and a dark value, apart from Needs me amber and the irreversible sand', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('./tokens.css', import.meta.url), 'utf8'), lightAt = css.indexOf(':root[data-theme="light"]');
  const hex = (block: string, name: string) => new RegExp(`--act-${name}:\\s*#([0-9a-f]{6});`).exec(block)?.[1];
  const rgb = (value: string) => [0, 2, 4].map(index => parseInt(value.slice(index, index + 2), 16));
  const hue = ([r, g, b]: number[]) => { const max = Math.max(r, g, b), min = Math.min(r, g, b); return max === r ? 60 * (((g - b) / (max - min)) % 6) : max === g ? 60 * ((b - r) / (max - min) + 2) : 60 * ((r - g) / (max - min) + 4); };
  for (const block of [css.slice(0, lightAt), css.slice(lightAt)]) for (const role of ['working-coffee', 'working-coffee-edge']) {
    const value = hex(block, role);
    assert.ok(value, `--act-${role} in both themes`);
    assert.ok(hue(rgb(value)) < 32, `--act-${role} #${value} is a brown, not amber`);
    for (const other of ['card-amber', 'attention', 'attention-finished', 'needs-me-fill', 'irreversible-bg', 'irreversible-ink', 'irreversible-line']) {
      const theirs = hex(block, other);
      if (theirs) assert.ok(Math.hypot(...rgb(value).map((channel, index) => channel - rgb(theirs)[index])) > 40, `--act-${role} #${value} is apart from --act-${other} #${theirs}`);
    }
  }
});
