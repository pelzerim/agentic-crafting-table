import test from 'node:test';
import assert from 'node:assert/strict';
import { POEM_SOURCE, VERSES, verseLabel, verseLines } from './advent-poem.ts';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

test('the first and the last of the five verses of Rossetti’s “A Christmas Carol”, quoted as printed in Schauffler’s Our American Holidays: Christmas (1907)', () => {
  assert.deepEqual(VERSES.map(verse => verse.number), [1, 5]);
  assert.equal(VERSES[0].text, 'In the bleak mid-winter\nFrosty wind made moan,\nEarth stood hard as iron,\nWater like a stone;\nSnow had fallen, snow on snow,\nSnow on snow,\nIn the bleak mid-winter\nLong ago.');
  assert.equal(VERSES[1].text, 'What can I give Him,\nPoor as I am?\nIf I were a shepherd\nI would bring a lamb;\nIf I were a wise man,\nI would do my part,—\nYet what I can I give Him,\nGive my heart.');
  assert.equal(POEM_SOURCE, `Christina G. Rossetti, "A Christmas Carol", 1872 · public domain`);
});

test('every second line is indented, as printed', () => {
  assert.deepEqual(verseLines('One\nTwo\nThree\nFour').map(line => line.indented), [false, true, false, true]);
  assert.deepEqual(verseLines(VERSES[0].text).map(line => line.text).join('\n'), VERSES[0].text);
});

test('the footer names the verse shown as the first or the last, since only two of the five are shown', () => {
  assert.deepEqual(VERSES.map((_, index) => verseLabel(index)), ['First verse', 'Last verse']);
});

test('the verse is in the paper ink at full strength and the source a little lighter, over the window’s own text colours', () => {
  const css = readFileSync(join(import.meta.dirname, '../styles/advent/advent-play.css'), 'utf8');
  assert.match(css, /\.advent-note-paper \.advent-poem-verse \{[^}]*color: var\(--act-paper-ink\);/);
  assert.match(css, /\.advent-note-paper \.advent-poem-source \{[^}]*color: color-mix\(in srgb,var\(--act-paper-ink\) 80%,var\(--act-paper-sand\)\);/);
});
