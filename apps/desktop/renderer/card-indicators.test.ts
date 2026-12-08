import test from 'node:test';
import assert from 'node:assert/strict';
import { cueCount, fitCueRowLayout, fitIndicators, fitReasonLine } from './card-indicators.ts';
import type { CueLayout, CueRowLayout } from './card-indicators.ts';

test('only pure count phrases and fractions have a count form', () => {
  assert.equal(cueCount('3 unseen comments'), '3');
  assert.equal(cueCount('12 comments'), '12');
  assert.equal(cueCount('2 running'), '2');
  assert.equal(cueCount('1/3 done'), '1/3');
  assert.equal(cueCount('4/7 jobs'), '4/7');
  assert.equal(cueCount('gate <1m'), undefined);
  assert.equal(cueCount('Approved'), undefined);
  assert.equal(cueCount('3 days ago'), undefined);
  assert.equal(cueCount('12m 4s'), undefined);
  assert.equal(cueCount('attempt 2'), undefined);
  assert.equal(cueCount('Validating · Codex · 2/5'), undefined);
});

/** Five pixels a character, a 12px glyph, 3px between glyph and label, 7px between cues. */
const width = (_index: number, text: string) => 12 + (text ? 3 + text.length * 5 : 0);
const fit = (labels: string[], room: number) => fitIndicators(labels, room, width, 7);
const used = (forms: ReturnType<typeof fit>) => forms.reduce((sum, form, index) => sum + width(index, form.text) + (index ? 7 : 0), 0);
const rollout = ['Queued', 'Auto deploy', 'Validated · Claude'];

test('status cues keep their full labels while the row holds them', () => {
  assert.deepEqual(fit(rollout, 400), rollout.map(text => ({ text, form: 'full' })));
  assert.deepEqual(fit([], 100), []);
});

test('a cue the row cannot hold shows its leading whole words and an ellipsis, or its glyph alone, never a stub', () => {
  assert.deepEqual(fit(rollout, 214), [{ text: 'Queued', form: 'full' }, { text: 'Auto deploy', form: 'full' }, { text: 'Validated…', form: 'words' }]);
  assert.deepEqual(fit(rollout, 182), [{ text: 'Queued', form: 'full' }, { text: 'Auto deploy', form: 'full' }, { text: '', form: 'glyph' }], 'too little width for the first word: glyph alone');
  assert.deepEqual(fit(rollout, 100), [{ text: 'Queued', form: 'full' }, { text: '', form: 'glyph' }, { text: '', form: 'glyph' }], 'an earlier cue keeps its label first');
});

test('the first cue takes the widest form the row holds, then the next', () => {
  assert.deepEqual(fit(['Waiting on protection rules', 'Auto deploy'], 120), [{ text: 'Waiting on…', form: 'words' }, { text: '', form: 'glyph' }]);
  assert.deepEqual(fit(['Waiting on protection rules', 'Auto deploy'], 160), [{ text: 'Waiting on protection…', form: 'words' }, { text: '', form: 'glyph' }]);
  assert.deepEqual(fit(['Validated · Claude', 'Queued'], 70), [{ text: '', form: 'glyph' }, { text: 'Queued', form: 'full' }], 'a later shorter label takes the width an earlier one could not use');
});

test('shortened words keep at least five letters and never end in a bare number, else the glyph alone', () => {
  for (const [label, room] of [['A long label', 45], ['1 of 3 jobs', 60], ['Cue number 0 here', 60], ['gate 3m', 40], ['12m 3s', 40], ['Auto deploy', 40]] as const)
    assert.deepEqual(fit([label], room), [{ text: '', form: 'glyph' }], label);
  assert.deepEqual(fit(['A long label'], 60), [{ text: 'A long…', form: 'words' }]);
  assert.deepEqual(fit(['Validating · Claude · 2/5 · 1m ago'], 150), [{ text: 'Validating · Claude…', form: 'words' }], 'separators and the number before the cut are dropped');
  assert.deepEqual(fit(['Waiting on protection rules'], 80), [{ text: 'Waiting on…', form: 'words' }], 'any white space splits words and keeps its own spacing');
});

test('Chinese, Japanese and Korean words are kept from two characters: a lone character is a stub', () => {
  assert.deepEqual(fit(['等待审批 生产环境 部署'], 70), [{ text: '等待审批 生产环境…', form: 'words' }]);
  assert.deepEqual(fit(['等待审批 生产环境 部署'], 45), [{ text: '等待审批…', form: 'words' }]);
  assert.deepEqual(fit(['承認 待ち 本番'], 45), [{ text: '承認 待ち…', form: 'words' }]);
  assert.deepEqual(fit(['承認 待ち 本番'], 34), [{ text: '承認…', form: 'words' }]);
  assert.deepEqual(fit(['待 承認 本番'], 34), [{ text: '', form: 'glyph' }], 'one character is a stub');
});

test('count cues shrink to their number and are never cut into words', () => {
  assert.deepEqual(fit(['Approved', '3 unseen comments'], 150), [{ text: 'Approved', form: 'full' }, { text: '3', form: 'count' }]);
  assert.deepEqual(fit(['Waiting approval', 'gate <1m', '1/3 done'], 160), [{ text: 'Waiting approval', form: 'full' }, { text: '', form: 'glyph' }, { text: '1/3', form: 'count' }]);
});

test('at every width each label is whole, its count, whole leading words with an ellipsis, or absent, and the row never overflows', () => {
  const sets = [rollout, ['Waiting on protection rules', 'Auto deploy', '2 running'], ['Validating · Claude · 2/5 · 1m ago · reading logs'], ['Checks failing on main', '12 unseen comments']];
  for (const labels of sets) for (let room = 0; room <= 320; room++) {
    const forms = fit(labels, room);
    forms.forEach((form, index) => {
      const label = labels[index];
      if (form.form === 'words') {
        const words = form.text.slice(0, -1);
        assert.ok(form.text.endsWith('…') && label.startsWith(words) && label[words.length] === ' ' && /\p{L}/u.test(words), `${label} at ${room}: ${form.text}`);
      } else assert.equal(form.text, { full: label, count: cueCount(label), glyph: '' }[form.form], `${label} at ${room}`);
    });
    const smallest = labels.reduce((sum, label, index) => sum + width(index, cueCount(label) ?? '') + (index ? 7 : 0), 0);
    if (room >= smallest) assert.ok(used(forms) <= room, `${labels.join(' | ')} overflows ${room}`);
  }
});

const cue = (overrides: Partial<CueLayout> = {}): CueLayout => ({ hidden: false, ownLine: false, glyphWidth: 12, markWidth: 12, labelGap: 3, ...overrides });
const fitRowWithWidths = (row: Partial<CueRowLayout> & { cues: CueLayout[] }, labels: string[]) => fitCueRowLayout({ width: 200, gap: 7, otherWidths: [], ...row }, labels, text => text.length * 5);
const fitRow = (row: Partial<CueRowLayout> & { cues: CueLayout[] }, labels: string[]) => fitRowWithWidths(row, labels).forms;

test('a row fits its cues into what its other parts leave, one gap each, and keeps a pixel free at its end', () => {
  // "Validated · Claude" (105) and "Auto deploy" (70) and a gap need 182; the row keeps 1 of its width free.
  assert.deepEqual(fitRow({ width: 182, cues: [cue(), cue()] }, ['Validated · Claude', 'Auto deploy']).map(form => form.form), ['full', 'glyph']);
  assert.deepEqual(fitRow({ width: 183, cues: [cue(), cue()] }, ['Validated · Claude', 'Auto deploy']).map(form => form.form), ['full', 'full']);
  assert.deepEqual(fitRow({ width: 230, otherWidths: [40], cues: [cue(), cue()] }, ['Validated · Claude', 'Auto deploy']).map(form => form.form), ['full', 'full'], 'a reference of 40 and its gap take 47');
  assert.deepEqual(fitRow({ width: 229, otherWidths: [40], cues: [cue(), cue()] }, ['Validated · Claude', 'Auto deploy']).map(form => form.form), ['full', 'glyph']);
  assert.deepEqual(fitRow({ width: 300, otherWidths: [400], cues: [cue(), cue()] }, ['Queued', '3 unseen comments']), [{ text: '', form: 'glyph' }, { text: '3', form: 'count' }], 'a reason wider than the row leaves the cues their smallest forms');
});

test('a cue on a line of its own is fitted alone into the whole width; a hidden cue is left out', () => {
  const forms = fitRow({ width: 120, cues: [cue(), cue({ ownLine: true }), cue({ hidden: true })] }, ['Queued', 'Validating · Claude · 2/5 · 1m ago', 'Validated · Claude']);
  assert.deepEqual(forms, [{ text: 'Queued', form: 'full' }, { text: 'Validating · Claude…', form: 'words' }, { text: 'Validated · Claude', form: 'full' }]);
  assert.deepEqual(fitRow({ width: 47, cues: [cue({ hidden: true }), cue()] }, ['Validated · Claude', 'Queued']), [{ text: 'Validated · Claude', form: 'full' }, { text: 'Queued', form: 'full' }], 'a hidden cue takes no width');
});

test('a cue measures its glyph form apart from its mark: a type may draw another mark before its label', () => {
  const jobs = cue({ markWidth: 6, glyphWidth: 12 });
  assert.deepEqual(fitRow({ width: 45, cues: [jobs] }, ['gate 3m']), [{ text: 'gate 3m', form: 'full' }], 'a dot of 6, the gap of 3 and the text of 35');
  assert.deepEqual(fitRow({ width: 44, cues: [jobs] }, ['gate 3m']), [{ text: '', form: 'glyph' }]);
});

test('a fit says exactly over which row widths its forms stay: inside them a fit gives the same forms, outside it does not', () => {
  const rows: [Partial<CueRowLayout> & { cues: CueLayout[] }, string[]][] = [
    [{ cues: [cue(), cue(), cue()] }, ['Waiting on protection rules', 'Auto deploy', '3 unseen comments']],
    [{ otherWidths: [40], cues: [cue(), cue({ ownLine: true }), cue({ markWidth: 6 })] }, ['Queued', 'Validating · Claude · 2/5 · 1m ago', 'gate 3m']],
    [{ otherWidths: [400], cues: [cue(), cue()] }, ['Queued', 'Auto deploy']],
  ];
  for (const [row, labels] of rows) for (let width = 20; width <= 300; width += 7) {
    const fitted = fitRowWithWidths({ ...row, width }, labels);
    assert.ok(fitted.sameFormsFrom <= width && width < fitted.sameFormsBelow, `${labels.join(' | ')} at ${width} lies in its own widths`);
    for (let other = 0; other <= 320; other += .5) {
      const same = other >= fitted.sameFormsFrom && other < fitted.sameFormsBelow;
      assert.equal(JSON.stringify(fitRow({ ...row, width: other }, labels)) === JSON.stringify(fitted.forms), same, `${labels.join(' | ')}: fitted at ${width}, at ${other}`);
    }
  }
  assert.deepEqual(fitRowWithWidths({ width: 400, cues: [cue()] }, ['Queued']).sameFormsBelow, Infinity, 'whole labels stay whole in any wider row');
  assert.deepEqual(fitRowWithWidths({ width: 10, cues: [cue()] }, ['Queued']).sameFormsFrom, -Infinity, 'a glyph stays a glyph in any narrower row');
});

test('a reason on a line of its own is whole, else its leading whole words, and says over which rooms that holds', () => {
  const measure = (text: string) => text.length * 5, reason = 'The canary error rate doubled · now';
  assert.deepEqual(fitReasonLine(reason, 200, measure), { words: undefined, sameFrom: 175, sameBelow: Infinity });
  assert.deepEqual(fitReasonLine(reason, 150, measure), { words: 'The canary error rate doubled…', sameFrom: 150, sameBelow: 175 }, 'the separator and the age go first');
  assert.deepEqual(fitReasonLine(reason, 140, measure), { words: 'The canary error rate…', sameFrom: 110, sameBelow: 150 });
  assert.deepEqual(fitReasonLine(reason, 40, measure), { words: undefined, sameFrom: -Infinity, sameBelow: 55 }, 'no words fit: the reason stays whole and the row cuts it');
  const shown = (room: number) => fitReasonLine(reason, room, measure).words ?? (measure(reason) <= room ? 'whole' : 'cut');
  for (let room = 0; room <= 220; room += 3) {
    const fitted = fitReasonLine(reason, room, measure);
    for (let other = 0; other <= 220; other += .5) assert.equal(shown(other) === shown(room), other >= fitted.sameFrom && other < fitted.sameBelow, `fitted at ${room}, at ${other}`);
  }
});

test('the rooms a reason holds for stay exact where "…" is wider than the short last word it replaces', () => {
  // A 12px ellipsis: "Waiting on rule…" (87) is wider than the whole "Waiting on rule a" (85).
  const measure = (text: string) => text.replace(/…$/u, '').length * 5 + (text.endsWith('…') ? 12 : 0);
  assert.equal(fitReasonLine('Waiting on rule a', 70, measure).sameBelow, 85, 'the whole reason fits from 85');
  for (const reason of ['Waiting on rule a', 'Approval needed by us', 'The canary error rate doubled · now', 'Ship it at 5 pm'])
    for (let room = 0; room <= 200; room += 1.37) {
      const fitted = fitReasonLine(reason, room, measure), shown = (at: number) => fitReasonLine(reason, at, measure).words ?? (measure(reason) <= at ? 'whole' : 'cut');
      for (let other = 0; other <= 200; other += .25) assert.equal(shown(other) === shown(room), other >= fitted.sameFrom && other < fitted.sameBelow, `${reason} fitted at ${room}, at ${other}`);
    }
});
