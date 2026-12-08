import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { test } from './visual-fixture.ts';
import type { WorkspaceCommand } from '../../packages/core/control.ts';

async function apply(page: Page, commands: WorkspaceCommand[]) {
  await page.evaluate(async encoded => { const commands = JSON.parse(encoded) as WorkspaceCommand[]; const { state } = await window.craftingTable.workspaceRead(); await window.craftingTable.workspaceApply({ commandId: crypto.randomUUID(), expectedRevision: state.revision, actor: { kind: 'user', id: 'cue-row-fixture' }, commands }); }, JSON.stringify(commands));
}

type Cue = { id: string; label: string; icon: 'clock' | 'auto' | 'check' | 'message-square'; tone: 'blue' | 'green' | 'amber'; showLabel?: boolean };
/** A queued rollout auto deploy follows, whose quick validation passed: its state, Auto deploy in the jobs summary's place, the verdict. */
const reported: Cue[] = [
  { id: 'rollout-state', label: 'Queued', icon: 'clock', tone: 'blue', showLabel: true },
  { id: 'auto-deploy', label: 'Auto deploy', icon: 'auto', tone: 'blue', showLabel: true },
  { id: 'rollout-validated', label: 'Validated · Claude', icon: 'check', tone: 'green' },
];

/** A working rollout card whose large size is set 240 wide, so a tall card shows pips, its field and the cue row. */
async function rolloutCard(page: Page, indicators: Cue[]) {
  await page.evaluate(async () => { const saved = await window.craftingTable.settingsRead(); await window.craftingTable.settingsWrite({ expectedRevision: saved.revision, value: { ...saved.value, itemMapSizes: { ...saved.value.itemMapSizes, 'github.rollout': { sizes: { large: { width: 240, height: 132 } } } } } }); });
  await apply(page, [{ type: 'item.add', id: 'rollout', resourceId: 'rollout-r', pluginId: 'github.rollout', title: 'Platform / Apply', projectId: 'billing', position: { x: 300, y: 620 }, data: { owner: 'example', repo: 'infra', runId: 7 } }]);
  await apply(page, [{ type: 'node.update', id: 'rollout', indicators, activity: 'working', pips: { pips: [{ tone: 'done', style: 'solid' }, { tone: 'waiting', style: 'hollow' }], label: '1 of 2 deployed · 1 validated' } }]);
  await page.getByRole('slider', { name: 'Map zoom' }).fill('1');
  return page.locator('article.map-card[data-item-id="rollout"]');
}
async function resize(page: Page, card: Locator, height: number) {
  await apply(page, [{ type: 'node.resize', id: 'rollout', dimensions: { width: 240, height } }]);
  await expect(card).toHaveCSS('height', `${height}px`);
}

/** The card and the bottom of its content, the row, the Needs me reason, and each cue the card shows: its accessible name,
 * tooltip, form, shown label, the label's width and its text's width, its glyph. */
const measure = (card: Locator) => card.evaluate(element => {
  const row = element.querySelector<HTMLElement>('.item-indicators')!, box = (node: Element) => node.getBoundingClientRect().toJSON() as { left: number; right: number; top: number; bottom: number; width: number };
  const scale = element.getBoundingClientRect().height / (element as HTMLElement).offsetHeight, reason = row.querySelector<HTMLElement>(':scope > .card-reason');
  return { card: box(element), innerBottom: element.getBoundingClientRect().bottom - parseFloat(getComputedStyle(element).borderBottomWidth) * scale, row: box(row),
    reason: reason && { box: box(reason), text: [...reason.childNodes].filter(node => !(node instanceof Element && node.classList.contains('card-reason-whole'))).map(node => node.textContent).join(''), shown: reason.clientWidth, needed: reason.scrollWidth },
    cues: [...row.querySelectorAll<HTMLElement>(':scope > [data-indicator]')].filter(cue => cue.checkVisibility({ visibilityProperty: true })).map(cue => {
      const label = cue.querySelector<HTMLElement>(':scope > span');
      return { name: cue.getAttribute('aria-label') ?? '', title: cue.title, form: cue.dataset.short, text: label?.textContent ?? '', labelWidth: label?.clientWidth ?? 0, textWidth: label?.scrollWidth ?? 0, box: box(cue), glyph: box(cue.querySelector('svg')!) };
    }) };
});
type Row = Awaited<ReturnType<typeof measure>>;

/** Each label is whole, whole leading words and an ellipsis, a count or absent, and never narrower than its text; the full label
 * stays in the tooltip and accessible name; every glyph shows; nothing leaves the row or is cut by the card's edge. */
function expectReadable(row: Row) {
  for (const [index, cue] of row.cues.entries()) {
    const label = cue.name, before = row.cues[index - 1];
    expect(cue.title, label).toBe(label);
    expect(cue.glyph.width, `${label} keeps its glyph`).toBeGreaterThan(0);
    if (cue.text) expect(cue.labelWidth, `${label} shows all of "${cue.text}"`).toBeGreaterThanOrEqual(cue.textWidth);
    if (cue.form === undefined) expect(cue.text, label).toBe(label);
    else if (cue.form === 'words') { expect(cue.text).toMatch(/\p{L}…$/u); expect(label[cue.text.length - 1]).toBe(' '); expect(label.startsWith(cue.text.slice(0, -1))).toBe(true); }
    else if (cue.form === 'count') expect(label.startsWith(`${cue.text} `)).toBe(true);
    else { expect(cue.form, label).toBe('glyph'); expect(cue.text).toBe(''); }
    expect(cue.box.right, `${label} stays in the row`).toBeLessThanOrEqual(row.row.right + .5);
    if (before && cue.box.top < before.box.bottom) expect(cue.box.left, `${label} after ${before.name}`).toBeGreaterThanOrEqual(before.box.right);
  }
  expect(row.row.right).toBeLessThanOrEqual(row.card.right);
  for (const part of [...row.cues, ...row.reason ? [row.reason] : []]) expect(part.box.bottom, `${'name' in part ? part.name : part.text} ends inside the card`).toBeLessThanOrEqual(row.innerBottom + .5);
}

test('the reported rollout card reads its state and Auto deploy whole on the first line and its verdict whole on the next, at both heights', async ({ visual: { page } }) => {
  const card = await rolloutCard(page, reported);
  for (const height of [200, 84]) {
    await resize(page, card, height);
    await expect(card.locator('[data-indicator]')).toHaveCount(3);
    const row = await measure(card);
    expectReadable(row);
    expect(row.cues.map(cue => [cue.text, cue.form])).toEqual([['Queued', undefined], ['Auto deploy', undefined], ['Validated · Claude', undefined]]);
    expect(row.cues[2].box.top, 'the verdict takes the line under the hairline').toBeGreaterThanOrEqual(row.cues[1].box.bottom);
    const verdict = card.locator('[data-indicator="rollout-validated"]');
    await expect(verdict).toHaveAccessibleName('Validated · Claude');
    await expect(verdict).toHaveAttribute('title', 'Validated · Claude');
  }
});

test('a row too narrow for every label keeps each whole, as leading words, as its count or as its glyph, never a stub', async ({ visual: { page } }) => {
  const cues: Cue[] = [
    { id: 'rollout-state', label: 'Waiting on protection rules for production', icon: 'clock', tone: 'amber', showLabel: true },
    { id: 'auto-deploy', label: 'Auto deploy', icon: 'auto', tone: 'blue', showLabel: true },
    { id: 'comments', label: '3 unseen comments', icon: 'message-square', tone: 'blue' },
  ];
  const card = await rolloutCard(page, cues);
  await resize(page, card, 200);
  const row = await measure(card);
  expectReadable(row);
  expect([row.cues[0].form, row.cues[2].form]).toEqual(['words', 'count']);
  expect(row.cues[0].text).toMatch(/^Waiting on .+…$/);
  expect(row.cues[2].text).toBe('3');
  for (const cue of cues) await expect(card.locator(`[data-indicator="${cue.id}"]`)).toHaveAccessibleName(cue.label);
});

test('a card whose cues fit keeps them whole, side by side at the row gap, without shrinking', async ({ visual: { page } }) => {
  const card = await rolloutCard(page, reported.slice(0, 2));
  await resize(page, card, 200);
  await expect(card.locator('[data-indicator]')).toHaveCount(2);
  const row = await measure(card);
  expectReadable(row);
  expect(row.cues.map(cue => [cue.text, cue.form])).toEqual([['Queued', undefined], ['Auto deploy', undefined]]);
  expect(row.cues[0].box.left).toBeCloseTo(row.row.left, 1);
  expect(row.cues[1].box.left - row.cues[0].box.right).toBeCloseTo(7, 1);
  // Each cue is its glyph, the 3px gap and its whole text: nothing shrank it.
  for (const cue of row.cues) {
    expect(cue.labelWidth).toBe(cue.textWidth);
    expect(cue.box.width - cue.glyph.width - cue.textWidth).toBeGreaterThan(2);
    expect(cue.box.width - cue.glyph.width - cue.textWidth).toBeLessThan(4);
  }
});

test('on a rollout card a long Needs me reason has the first line, the state cues the next, and the verdict a line only where the card has room', async ({ visual: { page } }) => {
  const card = await rolloutCard(page, reported);
  await apply(page, [{ type: 'attention.set', id: 'rollout', source: 'validation', reason: 'input', note: 'The canary error rate doubled after the deploy' }]);
  const reason = card.locator('.item-indicators .card-reason');
  for (const [height, verdict] of [[200, true], [84, false], [60, false]] as const) {
    await resize(page, card, height);
    await expect(reason).toContainText('The canary');
    const row = await measure(card);
    expectReadable(row);
    const note = 'The canary error rate doubled after the deploy', words = row.reason!.text.replace(/…$/u, '');
    expect(row.reason!.text.startsWith(note) || row.reason!.text.endsWith('…') && note.startsWith(words) && note[words.length] === ' ', `${height}: "${row.reason!.text}" is whole or ends at a whole word`).toBe(true);
    expect(row.reason!.shown, `${height}: the reason is not cut`).toBeGreaterThanOrEqual(row.reason!.needed);
    expect(row.cues.slice(0, 2).map(cue => cue.text), `${height}: the state cues are whole on their line`).toEqual(['Queued', 'Auto deploy']);
    expect(row.cues[0].box.top, `${height}: the state cues are under the reason`).toBeGreaterThanOrEqual(row.reason!.box.bottom);
    expect(row.cues.map(cue => cue.name).includes('Validated · Claude'), `${height}: the verdict shows only with room`).toBe(verdict);
    // Shortened or not, hover and screen readers get the whole sentence: the text a screen reader reads is the whole of it.
    await expect(reason).toHaveAttribute('title', /^The canary error rate doubled after the deploy( · .+)?$/u);
    const read = (await reason.ariaSnapshot()).replace(/^- text: /u, '').trim();
    expect(read, `${height}: the reason as read`).toMatch(/^The canary error rate doubled after the deploy( · .+)?$/u);
    if (height === 200) expect(row.reason!.text, 'the reason is drawn shortened at this width').toMatch(/…$/u);
  }
});

test('the verdict comes back when the row moves up inside a card of the same size, and goes when it moves down', async ({ visual: { page } }) => {
  const card = await rolloutCard(page, reported);
  await apply(page, [{ type: 'attention.set', id: 'rollout', source: 'gate', reason: 'input', note: 'Canary needs approval' }]);
  const pips = (count: number) => ({ type: 'node.update' as const, id: 'rollout', pips: { pips: Array.from({ length: count }, (_, index) => ({ tone: index ? 'waiting' : 'done', style: index ? 'hollow' : 'solid' })), label: `1 of ${count} deployed` } });
  const verdictShown = async () => (await measure(card)).cues.some(cue => cue.name === 'Validated · Claude');
  // How far the verdict's box, drawn or not, ends past the card's inner edge.
  const verdictPast = () => card.evaluate(element => { const box = element.getBoundingClientRect(), scale = box.height / (element as HTMLElement).offsetHeight; return element.querySelector('[data-indicator=rollout-validated]')!.getBoundingClientRect().bottom - (box.bottom - parseFloat(getComputedStyle(element).borderBottomWidth) * scale); });
  // A large card where two pips leave the verdict room and enough pips to wrap onto a second line push it past the edge.
  let height = 0;
  for (let tried = 200; tried >= 132 && !height; tried -= 2) {
    await resize(page, card, tried);
    await apply(page, [pips(2)]);
    await expect(card.locator('.card-pips i')).toHaveCount(2);
    const few = await verdictPast();
    await apply(page, [pips(24)]);
    await expect(card.locator('.card-pips i')).toHaveCount(24);
    if (few <= 0 && await verdictPast() > .5) height = tried;
  }
  expect(height, 'a height where the wrapped pips push the verdict past the edge').toBeGreaterThan(0);
  await expect.poll(verdictShown, 'with the pips on two lines the verdict is left out').toBe(false);
  expectReadable(await measure(card));
  // Nothing the row is fitted from changes, and the card keeps its size: only the row's place in the card moves.
  await apply(page, [pips(2)]);
  await expect(card.locator('.card-pips i')).toHaveCount(2);
  await expect(card).toHaveCSS('height', `${height}px`);
  await expect.poll(verdictShown, 'with the pips on one line the row moves up and the verdict has room').toBe(true);
  expectReadable(await measure(card));
  await apply(page, [pips(24)]);
  await expect.poll(verdictShown, 'with the pips on two lines again the verdict is left out again').toBe(false);
  expectReadable(await measure(card));
});

test('a jobs summary that loses its words shows its clock glyph, not a lone dot', async ({ visual: { page } }) => {
  const card = await rolloutCard(page, [
    { id: 'rollout-state', label: 'Waiting on protection rules for production', icon: 'clock', tone: 'amber', showLabel: true },
    { id: 'rollout-jobs', label: 'gate 3m', icon: 'clock', tone: 'blue' },
    reported[2],
  ]);
  await resize(page, card, 200);
  const jobs = card.locator('[data-indicator="rollout-jobs"]');
  await expect(jobs).toHaveAttribute('data-short', 'glyph');
  expectReadable(await measure(card));
  expect(await jobs.evaluate(element => getComputedStyle(element, '::before').content)).toBe('none');
  await expect(jobs).toHaveAccessibleName('gate 3m');
});

test('a ticket keeps its reference whole and fits its cues after it', async ({ visual: { page } }) => {
  await apply(page, [{ type: 'node.update', id: 'ticket', indicators: [
    { id: 'state', label: 'Waiting on protection rules for production', icon: 'clock', tone: 'amber', showLabel: true },
    { id: 'comments', label: '3 unseen comments', icon: 'message-square', tone: 'blue' },
  ] }]);
  await page.getByRole('slider', { name: 'Map zoom' }).fill('1');
  const card = page.locator('article.map-card[data-item-id="ticket"]'), reference = card.locator('.item-indicators .card-reference');
  await expect(reference).toHaveText('BIL-128');
  expectReadable(await measure(card));
  const widths = await reference.evaluate(element => ({ shown: element.clientWidth, text: element.scrollWidth }));
  expect(widths.shown).toBeGreaterThanOrEqual(widths.text);
});

test('the row fits again when the card narrows and widens and when a font changes its text', async ({ visual: { page } }) => {
  const card = await rolloutCard(page, [{ id: 'rollout-state', label: 'Waiting on reviewers', icon: 'clock', tone: 'amber', showLabel: true }, reported[1]]);
  await resize(page, card, 200);
  await expect.poll(async () => (await measure(card)).cues.map(cue => cue.text)).toEqual(['Waiting on reviewers', 'Auto deploy']);
  // Only the card's width changes: no input of the row does, so only the shared observer can tell it to fit again.
  await apply(page, [{ type: 'node.resize', id: 'rollout', dimensions: { width: 180, height: 200 } }]);
  await expect(card).toHaveCSS('width', '180px');
  await expect.poll(async () => (await measure(card)).cues.some(cue => cue.form !== undefined)).toBe(true);
  expectReadable(await measure(card));
  await apply(page, [{ type: 'node.resize', id: 'rollout', dimensions: { width: 240, height: 200 } }]);
  await expect.poll(async () => (await measure(card)).cues.map(cue => cue.text)).toEqual(['Waiting on reviewers', 'Auto deploy']);
  // A larger face on the same row: only the font listener can tell the row to fit again.
  await page.addStyleTag({ content: '.item-indicators { font-size: 16px !important; }' });
  await page.evaluate(() => document.fonts.dispatchEvent(new Event('loadingdone')));
  expectReadable(await measure(card));
});

test('the Needs me reason leads the row whole and the cues after it are whole, words or glyphs', async ({ visual: { page } }) => {
  const card = await rolloutCard(page, reported);
  await resize(page, card, 200);
  await apply(page, [{ type: 'attention.set', id: 'rollout', source: 'gate', reason: 'input', note: 'Canary needs approval' }]);
  const reason = card.locator('.item-indicators .card-reason');
  await expect(reason).toContainText('Canary needs approval');
  const row = await measure(card);
  expectReadable(row);
  expect(row.reason!.shown).toBeGreaterThanOrEqual(row.reason!.needed);
  expect(row.cues.slice(0, 2).map(cue => cue.text)).toEqual(['Queued', 'Auto deploy']);
});
