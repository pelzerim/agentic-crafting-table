import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { test } from './visual-fixture.ts';
import type { WorkspaceCommand } from '../../packages/core/control.ts';

async function apply(page: Page, commands: WorkspaceCommand[]) {
  await page.evaluate(async encoded => { const commands = JSON.parse(encoded) as WorkspaceCommand[]; const { state } = await window.craftingTable.workspaceRead(); await window.craftingTable.workspaceApply({ commandId: crypto.randomUUID(), expectedRevision: state.revision, actor: { kind: 'provider', id: 'outcome-fixture' }, commands }); }, JSON.stringify(commands));
}
const token = (page: Page, name: string) => page.evaluate(name => { const probe = document.createElement('i'); probe.style.color = `var(${name})`; document.body.append(probe); const color = getComputedStyle(probe).color; probe.remove(); return color; }, name);
/** WCAG contrast of an element's text against the first opaque background behind it; `color(srgb …)` channels are 0–1. */
const contrast = (locator: ReturnType<Page['locator']>) => locator.evaluate(element => {
  const rgb = (value: string) => { const channels = (value.match(/[\d.]+/g) ?? []).map(Number); return value.startsWith('color(') ? [...channels.slice(0, 3).map(channel => channel * 255), ...channels.slice(3)] : channels; };
  const background = (node: Element | null): number[] => {
    for (let current = node; current; current = current.parentElement) { const [r, g, b, a = 1] = rgb(getComputedStyle(current).backgroundColor); if (a > 0) return [r, g, b]; }
    return [255, 255, 255];
  };
  const luminance = (channels: number[]) => { const [r, g, b] = channels.map(value => { const c = value / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const [a, b] = [luminance(rgb(getComputedStyle(element).color).slice(0, 3)), luminance(background(element))].sort((x, y) => y - x);
  return Math.round((a + 0.05) / (b + 0.05) * 100) / 100;
});

const frame = (locator: ReturnType<Page['locator']>) => locator.evaluate(element => getComputedStyle(element, '::after').backgroundColor);
const thickFrame = (locator: ReturnType<Page['locator']>) => locator.evaluate(element => getComputedStyle(element, '::after').getPropertyValue('-webkit-mask-box-image-source').includes('stroke-width%3D%222%22'));
const ring = (locator: ReturnType<Page['locator']>) => locator.evaluate(element => getComputedStyle(element).boxShadow);
/** WCAG contrast between two computed colours. */
const ratio = (page: Page, foreground: string, background: string) => page.evaluate(([foreground, background]) => {
  const rgb = (value: string) => { const channels = (value.match(/[\d.]+/g) ?? []).map(Number); return value.startsWith('color(') ? channels.slice(0, 3).map(channel => channel * 255) : channels.slice(0, 3); };
  const luminance = (channels: number[]) => { const [r, g, b] = channels.map(value => { const c = value / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const [a, b] = [luminance(rgb(foreground)), luminance(rgb(background))].sort((x, y) => y - x);
  return Math.round((a + 0.05) / (b + 0.05) * 100) / 100;
}, [foreground, background]);

test('Needs me rows and map cards colour the tier mark and reason words by outcome; so does the card frame', async ({ visual: { page } }) => {
  await apply(page, [
    { type: 'attention.set', id: 'ticket', source: 'rollout', reason: 'finished', note: 'Rollout finished' },
    { type: 'attention.set', id: 'brief', source: 'rollout', reason: 'finished', note: 'Rollout cancelled', outcome: 'neutral' },
    { type: 'attention.set', id: 'pr', source: 'checks', reason: 'checks-failing', note: 'Checks failing' },
  ]);
  const [green, red, amber, dim] = await Promise.all(['--act-outcome-good', '--act-outcome-bad', '--act-attention', '--act-attention-finished'].map(name => token(page, name)));
  await page.getByRole('button', { name: /^Needs me: \d+$/ }).click();
  const list = page.getByRole('dialog', { name: 'Needs me', exact: true });
  const row = (title: string) => list.getByRole('button', { name: `Open ${title}`, exact: true });
  const colour = async (locator: ReturnType<Page['locator']>) => locator.evaluate(element => getComputedStyle(element).color);

  const finished = row('BIL-128 · Plan changes');
  await expect(finished.locator('.tier-mark')).toHaveAttribute('data-outcome', 'good');
  expect(await colour(finished.locator('.tier-mark'))).toBe(green);
  expect(await colour(finished.locator('.attention-phrase', { hasText: 'Rollout finished' }))).toBe(green);
  await expect(finished).toHaveAccessibleDescription('Finished: Rollout finished');

  const cancelled = row('Billing experience');
  await expect(cancelled.locator('.tier-mark')).toHaveAttribute('data-outcome', 'neutral');
  expect(await colour(cancelled.locator('.tier-mark'))).toBe(dim);
  expect(await colour(cancelled.locator('.attention-phrase'))).toBe(dim);

  // Two reasons in My turn: each phrase keeps its own tone, the mark takes the worse one.
  const pr = row('Plan switcher');
  await expect(pr.locator('.attention-phrase')).toHaveText(['Checks failing', 'Ready for your review']);
  expect(await colour(pr.locator('.attention-phrase').nth(0))).toBe(red);
  expect(await colour(pr.locator('.attention-phrase').nth(1))).toBe(amber);
  expect(await colour(pr.locator('.tier-mark'))).toBe(red);
  await expect(pr).toHaveAccessibleDescription('My turn: Checks failing · Ready for your review');
  // The separator keeps its spaces: the gap between two phrases is wider than the dot alone.
  const [first, second] = [(await pr.locator('.attention-phrase').nth(0).boundingBox())!, (await pr.locator('.attention-phrase').nth(1).boundingBox())!];
  expect(second.x - (first.x + first.width)).toBeGreaterThanOrEqual(8);

  expect(await colour(page.locator('.needs-me-button .needs-me-shape'))).not.toBe(red);
  await page.keyboard.press('Escape');

  const card = page.locator('article.map-card[data-item-id="ticket"]');
  expect(await colour(card.locator('.attention-indicator .tier-mark'))).toBe(green);
  await expect(card.locator('.card-reason')).toHaveAttribute('data-outcome', 'good');
  expect(await colour(card.locator('.card-reason'))).toBe(green);
  await expect(card.locator('.attention-indicator')).toHaveAttribute('aria-label', 'Finished: Rollout finished');
  const prCard = page.locator('article.map-card[data-item-id="pr"]');
  expect(await colour(prCard.locator('.attention-indicator .tier-mark'))).toBe(red);
  // The frame takes the outcome of the mark: amber while the turn is neutral, red once a check fails.
  await apply(page, [{ type: 'attention.set', id: 'pr', source: 'checks', reason: null }]);
  expect(await frame(prCard)).toBe(amber);
  await apply(page, [{ type: 'attention.set', id: 'pr', source: 'checks', reason: 'checks-failing', note: 'Checks failing' }]);
  await expect(prCard.locator('.attention-indicator .tier-mark')).toHaveAttribute('data-outcome', 'bad');
  expect(await frame(prCard)).toBe(red);
  expect(await frame(card)).toBe(green);
});

test('every card in Needs me wears a frame in its outcome: Asking me and what went well 2px, My turn and Finished otherwise 1px, in both themes', async ({ visual: { page } }) => {
  const card = page.locator('article.map-card[data-item-id="brief"]');
  const reasons = { asking: 'input', turn: 'review', finished: 'finished' } as const;
  const neutral = { asking: '--act-attention-asking', turn: '--act-attention', finished: '--act-attention-finished' } as const;
  const measured: Record<string, number> = {}, plain = await frame(card);
  for (const theme of ['dark', 'light']) {
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    const [ground, face] = await Promise.all(['--act-bg', '--act-raised'].map(name => token(page, name)));
    for (const tier of ['asking', 'turn', 'finished'] as const) {
      for (const outcome of ['good', 'neutral', 'bad'] as const) {
        const where = `${theme} ${tier} ${outcome}`;
        await apply(page, [{ type: 'attention.set', id: 'brief', source: 'frame', reason: reasons[tier], note: where, outcome }]);
        await expect(card, where).toHaveAttribute('data-tier', tier);
        await expect(card.locator('.attention-indicator .tier-mark'), where).toHaveAttribute('data-outcome', outcome);
        const expected = await token(page, outcome === 'good' ? '--act-outcome-good' : outcome === 'bad' ? '--act-outcome-bad' : neutral[tier]);
        expect(await frame(card), where).toBe(expected);
        expect(await card.locator('.attention-indicator .tier-mark').evaluate(element => getComputedStyle(element).color), `${where} mark`).toBe(expected);
        expect(await thickFrame(card), `${where} width`).toBe(tier === 'asking' || outcome === 'good');
        await card.hover();
        expect(await frame(card), `${where} hovered`).toBe(expected);
        await page.mouse.move(5, 400);
        if (outcome !== 'neutral') for (const [against, colour] of [['card', face], ['map', ground]]) measured[`${where} against the ${against}`] = await ratio(page, expected, colour);
        await apply(page, [{ type: 'attention.set', id: 'brief', source: 'frame', reason: null }]);
      }
    }
  }
  for (const [where, ratio] of Object.entries(measured)) expect(ratio, where).toBeGreaterThanOrEqual(3);
  // Seen, the item leaves Needs me and its card wears its plain edge again.
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await apply(page, [{ type: 'attention.set', id: 'brief', source: 'frame', reason: 'finished', note: 'Seen already', eventId: 'seen-1', seen: true }]);
  await expect(card).not.toHaveAttribute('data-tier', /.+/);
  expect(await frame(card)).toBe(plain);
});

test('a far-zoom icon wears its tier frame as a ring in the outcome colour, Finished included', async ({ visual: { page } }) => {
  const card = page.locator('article.map-card[data-item-id="brief"]');
  await apply(page, [{ type: 'node.attach', id: 'brief', projectId: null }]);
  await page.getByRole('slider', { name: 'Map zoom' }).fill('0.45');
  await expect(card).toHaveClass(/compact/);
  await expect(card).not.toHaveAttribute('data-takeover', /.+/);
  const zoom = Number(await card.evaluate(element => getComputedStyle(element).getPropertyValue('--map-zoom')));
  for (const theme of ['dark', 'light']) {
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    for (const [reason, outcome, tone, width] of [['finished', 'good', '--act-outcome-good', 2], ['review', 'bad', '--act-outcome-bad', 1], ['input', 'bad', '--act-outcome-bad', 2], ['finished', 'neutral', '--act-attention-finished', 1]] as const) {
      const where = `${theme} ${reason} ${outcome}`;
      await apply(page, [{ type: 'attention.set', id: 'brief', source: 'frame', reason, note: reason, outcome }]);
      await expect(card.locator('.attention-indicator .tier-mark'), where).toHaveAttribute('data-outcome', outcome);
      const shadow = await ring(card);
      expect(shadow, where).toContain(await token(page, tone));
      expect(Number(shadow.match(/([\d.]+)px inset/)![1]), `${where} width`).toBeCloseTo(width / zoom, 1);
      await apply(page, [{ type: 'attention.set', id: 'brief', source: 'frame', reason: null }]);
    }
  }
});

test('in the Undermap a far-zoom icon wears its tier ring over the Undermap drop and wash', async ({ visual: { page } }) => {
  const card = page.locator('article.map-card[data-item-id="brief"]');
  // Without dashboards the far Undermap shows icons rather than plates.
  await page.evaluate(async () => { const saved = await window.craftingTable.settingsRead(); await window.craftingTable.settingsWrite({ expectedRevision: saved.revision, value: { ...saved.value, mapDashboards: { ...saved.value.mapDashboards, enabled: false } } }); });
  await apply(page, [{ type: 'node.below', id: 'brief' }]);
  await page.getByRole('button', { name: 'Go to Undermap', exact: true }).click();
  await expect(page.locator('.map-area')).toHaveAttribute('data-layer', 'below');
  await expect(card).toBeVisible();
  await page.getByRole('slider', { name: 'Map zoom' }).fill('0.45');
  await expect(card).toHaveClass(/compact/);
  await expect(card).not.toHaveAttribute('data-takeover', /.+/);
  const zoom = Number(await card.evaluate(element => getComputedStyle(element).getPropertyValue('--map-zoom')));
  for (const theme of ['dark', 'light']) {
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    const [drop, wash] = await Promise.all(['--act-undermap-card-drop', '--act-undermap-card-wash'].map(name => token(page, name)));
    for (const [reason, outcome, tone, width] of [['finished', 'good', '--act-outcome-good', 2], ['input', 'bad', '--act-outcome-bad', 2], ['finished', 'neutral', '--act-attention-finished', 1]] as const) {
      const where = `${theme} ${reason} ${outcome}`;
      await apply(page, [{ type: 'attention.set', id: 'brief', source: 'frame', reason, note: reason, outcome }]);
      await expect(card.locator('.attention-indicator .tier-mark'), where).toHaveAttribute('data-outcome', outcome);
      const shadow = await ring(card);
      for (const colour of [await token(page, tone), drop, wash]) expect(shadow, where).toContain(colour);
      expect(Number(shadow.match(/([\d.]+)px inset/)![1]), `${where} width`).toBeCloseTo(width / zoom, 1);
      await apply(page, [{ type: 'attention.set', id: 'brief', source: 'frame', reason: null }]);
    }
    // A session lost to a restart keeps its grey ring over the drop and wash too.
    await apply(page, [{ type: 'node.update', id: 'brief', activity: 'unknown', pose: 'ended' }]);
    await expect(card, `${theme} lost`).toHaveAttribute('data-session-lost', 'true');
    for (const colour of [await token(page, '--act-session-lost-edge'), drop, wash]) expect(await ring(card), `${theme} lost`).toContain(colour);
    await apply(page, [{ type: 'node.update', id: 'brief', activity: 'idle', pose: 'none' }]);
  }
});

test('a note in Needs me keeps its frame in the outcome colour on light and dark paper, readable against its keyline and the map in both themes', async ({ visual: { page } }) => {
  await apply(page, [
    { type: 'item.add', id: 'light-note', resourceId: 'light-note-resource', pluginId: 'workspace.note', data: { text: 'Light note', paper: 'mint' }, projectId: 'billing', position: { x: 1000, y: 600 } },
    { type: 'item.add', id: 'dark-note', resourceId: 'dark-note-resource', pluginId: 'workspace.note', data: { text: 'Dark note', paper: '#3366cc' }, projectId: 'billing', position: { x: 1240, y: 600 } },
  ]);
  const notes = { light: page.locator('article.map-card[data-item-id="light-note"]'), dark: page.locator('article.map-card[data-item-id="dark-note"]') };
  const keyline = (locator: ReturnType<Page['locator']>) => locator.evaluate(element => getComputedStyle(element, '::before').backgroundColor);
  const measured: Record<string, number> = {};
  for (const theme of ['dark', 'light']) {
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    await expect(notes.light).not.toHaveAttribute('data-paper-tone', 'dark');
    await expect(notes.dark).toHaveAttribute('data-paper-tone', 'dark');
    const ground = await token(page, '--act-bg');
    for (const [paper, note] of Object.entries(notes)) {
      for (const [reason, outcome, tone] of [['finished', 'good', '--act-outcome-good'], ['review', 'bad', '--act-outcome-bad'], ['input', 'bad', '--act-outcome-bad'], ['review', 'neutral', '--act-attention'], ['finished', 'neutral', '--act-attention-finished']] as const) {
        const id = (await note.getAttribute('data-item-id'))!, where = `${theme} ${paper} paper ${reason} ${outcome}`;
        await apply(page, [{ type: 'attention.set', id, source: 'frame', reason, note: where, outcome }]);
        await expect(note.locator('.attention-indicator .tier-mark'), where).toHaveAttribute('data-outcome', outcome);
        const expected = await token(page, tone);
        expect(await frame(note), `${where} at rest`).toBe(expected);
        expect(await thickFrame(note), `${where} width`).toBe(reason === 'input' || outcome === 'good');
        const inside = await keyline(note);
        expect(inside, `${where} keyline`).toBe(await token(page, '--act-needs-me-keyline'));
        measured[`${where} against its keyline`] = await ratio(page, expected, inside);
        measured[`${where} against the map`] = await ratio(page, expected, ground);
        await note.hover();
        expect(await frame(note), `${where} hovered`).toBe(expected);
        expect(await keyline(note), `${where} hovered keyline`).toBe(inside);
        await page.mouse.move(5, 400);
        await apply(page, [{ type: 'attention.set', id, source: 'frame', reason: null }]);
      }
    }
  }
  for (const [where, value] of Object.entries(measured)) expect(value, where).toBeGreaterThanOrEqual(3);
});
test('attention raised already seen is not a Needs me row; it is listed under Earlier', async ({ visual: { page } }) => {
  await apply(page, [{ type: 'attention.set', id: 'brief', source: 'completion', reason: 'finished', note: 'Review ready', eventId: 'run-1', seen: true }]);
  await page.getByRole('button', { name: 'Needs me: 2', exact: true }).click();
  const list = page.getByRole('dialog', { name: 'Needs me', exact: true }), earlier = list.getByRole('group', { name: 'Earlier', exact: true });
  await expect(list.getByRole('button', { name: 'Open Billing experience', exact: true })).toHaveCount(0);
  await expect(earlier.getByRole('button', { name: 'Open earlier Billing experience', exact: true }).locator('span')).toHaveText('· Review ready');
});

test('green and red reason words keep at least 4.5:1 against their row and card in both themes', async ({ visual: { page } }) => {
  await apply(page, [
    { type: 'attention.set', id: 'ticket', source: 'rollout', reason: 'finished', note: 'Rollout finished' },
    { type: 'attention.set', id: 'brief', source: 'rollout', reason: 'error', note: 'Rollout failed' },
  ]);
  const list = page.getByRole('dialog', { name: 'Needs me', exact: true });
  const measured: Record<string, number> = {};
  for (const theme of ['dark', 'light']) {
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    if (!(await list.isVisible())) await page.getByRole('button', { name: /^Needs me: \d+$/ }).click();
    for (const [title, words] of [['BIL-128 · Plan changes', 'Rollout finished'], ['Billing experience', 'Rollout failed']]) {
      measured[`${theme} row ${words}`] = await contrast(list.getByRole('button', { name: `Open ${title}`, exact: true }).locator('.attention-phrase', { hasText: words }));
      await list.getByRole('button', { name: `Open ${title}`, exact: true }).hover();
      measured[`${theme} hovered row ${words}`] = await contrast(list.getByRole('button', { name: `Open ${title}`, exact: true }).locator('.attention-phrase', { hasText: words }));
    }
    await page.keyboard.press('Escape');
    const reason = page.locator('article.map-card[data-item-id="ticket"] .card-reason');
    await expect(reason).toHaveText(/^Rollout finished/); measured[`${theme} card Rollout finished`] = await contrast(reason);
    await apply(page, [{ type: 'attention.set', id: 'ticket', source: 'gate', reason: 'error', note: 'Rollout failed' }]);
    await expect(reason).toHaveText(/^Rollout failed/); measured[`${theme} card Rollout failed`] = await contrast(reason);
    await apply(page, [{ type: 'attention.set', id: 'ticket', source: 'gate', reason: null }]);
  }
  for (const [where, ratio] of Object.entries(measured)) expect(ratio, where).toBeGreaterThanOrEqual(4.5);
});

test(`the Atlas tooltip names an item's reason in its outcome; its tier words keep the amber`, async ({ visual: { page } }) => {
  await apply(page, [
    { type: 'attention.set', id: 'ticket', source: 'rollout', reason: 'finished', note: 'Rollout finished' },
    { type: 'attention.set', id: 'pr', source: 'checks', reason: 'checks-failing', note: 'Checks failing' },
  ]);
  const colour = (locator: ReturnType<Page['locator']>) => locator.evaluate(element => getComputedStyle(element).color);
  const tip = page.locator('.atlas-tooltip');
  for (const theme of ['dark', 'light']) {
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    for (const [id, words, outcome] of [['ticket', 'Finished: Rollout finished', '--act-outcome-good'], ['pr', 'My turn: Checks failing', '--act-outcome-bad'], ['agent', 'Asking me: Waiting for your input', '--act-attention-asking']]) {
      await page.locator(`.atlas [data-locator-id="${id}"]`).hover();
      await expect(tip.locator('[data-tone=needs]')).toHaveText(words);
      expect(await colour(tip.locator('.attention-phrase')), words).toBe(await token(page, outcome));
      if (outcome !== '--act-attention-asking') expect(await contrast(tip.locator('.attention-phrase')), `${theme} ${words}`).toBeGreaterThanOrEqual(4.5);
    }
    expect(await colour(tip.locator('[data-tone=needs]'))).toBe(await token(page, '--act-attention-asking'));
    await page.mouse.move(4, 4);
  }
});

test.describe('beside the sheet', () => {
  test.use({ mapCorner: 'projects' });
  const outcomes: WorkspaceCommand[] = [
    { type: 'attention.set', id: 'ticket', source: 'rollout', reason: 'finished', note: 'Rollout finished' },
    { type: 'attention.set', id: 'pr', source: 'checks', reason: 'checks-failing', note: 'Checks failing' },
  ];
  const colour = (locator: ReturnType<Page['locator']>) => locator.evaluate(element => getComputedStyle(element).color);
  /** The PR shows in its dashboard's PR line, whose cells open the hover preview. */
  const prLine = async (page: Page) => {
      await apply(page, [{ type: 'node.update', id: 'pr', indicators: [{ id: 'state', label: 'Open', tone: 'green', icon: 'git-pull-request', stage: 'ready' }] }]);
      await page.evaluate(async () => { const saved = await window.craftingTable.settingsRead(); await window.craftingTable.settingsWrite({ expectedRevision: saved.revision, value: { ...saved.value, mapDashboards: { ...saved.value.mapDashboards, sections: { ...saved.value.mapDashboards.sections, pipelines: true } } } }); });
  };

  test('the project column rows and tooltip, a dashboard row and the open frame bar colour the mark and reason by outcome', async ({ visual: { page } }) => {
    await apply(page, outcomes);
    const [green, red, dim] = await Promise.all(['--act-outcome-good', '--act-outcome-bad', '--act-ink-dim'].map(name => token(page, name)));
    const amber = await token(page, '--act-attention'), asking = await token(page, '--act-attention-asking');

    // Folded column: the tooltip lists the same rows.
    await page.locator('[data-project-icon="billing"]').hover();
    const tip = page.getByRole('tooltip');
    const tipRow = (text: string) => tip.locator('.project-column-tip-row', { hasText: text });
    expect(await colour(tipRow('Rollout finished').locator('.tier-mark'))).toBe(green);
    expect(await colour(tipRow('Rollout finished').locator('.attention-phrase'))).toBe(green);
    expect(await colour(tipRow('Checks failing').locator('.tier-mark'))).toBe(red);
    expect(await colour(tipRow('Checks failing').locator('.attention-phrase'))).toBe(red);
    expect(await colour(tipRow('Waiting for your input').locator('.tier-mark'))).toBe(asking);
    await page.mouse.move(4, 4);

    // Below the threshold the project is its dashboard.
    await page.getByRole('slider', { name: 'Map zoom' }).fill('0.6');
    const board = page.locator('[data-dashboard="billing"]'), dashRow = (id: string) => board.locator(`.dashboard-row[data-row="${id}"]`);
    await expect(dashRow('ticket')).toBeVisible();
    expect(await colour(dashRow('ticket').locator('.tier-mark'))).toBe(green);
    expect(await colour(dashRow('ticket').locator('.attention-phrase'))).toBe(green);
    expect(await colour(dashRow('pr').locator('.tier-mark'))).toBe(red);
    expect(await colour(dashRow('pr').locator('.attention-phrase'))).toBe(red);
    expect(await colour(dashRow('agent').locator('.tier-mark'))).toBe(asking);
    expect(await colour(dashRow('agent').locator('.attention-phrase'))).toBe(asking);
    // The hover preview of a pull request in the PR line: each reason its own phrase, the mark the worst.
    await prLine(page);
    await board.locator('[data-cell="pr"]').hover();
    const preview = page.locator('.dashboard-preview[data-preview="pr"] .dashboard-preview-attention');
    await expect(preview.locator('.attention-phrase')).toHaveText(['Checks failing', 'Ready for your review']);
    expect(await colour(preview.locator('.attention-phrase').nth(0))).toBe(red);
    expect(await colour(preview.locator('.attention-phrase').nth(1))).toBe(amber);
    expect(await colour(preview.locator('.tier-mark'))).toBe(red);
    await page.mouse.move(4, 4);
    await page.getByRole('slider', { name: 'Map zoom' }).fill('0.8');

    // The open item's frame bar: the mark and the reason carry the outcome, the tier name keeps its amber.
    const open = async (title: string) => { await page.keyboard.press('Escape'); await page.getByRole('article', { name: title, exact: true }).click(); };
    await open('BIL-128 · Plan changes');
    const bar = page.locator('.item-needs');
    await expect(bar).toHaveText('Finished · Rollout finished');
    expect(await colour(bar.locator('.tier-mark'))).toBe(green);
    expect(await colour(bar.locator('.attention-phrase'))).toBe(green);
    expect(await colour(bar.locator('b'))).toBe(await token(page, '--act-attention-finished'));
    await open('Plan switcher');
    expect(await colour(bar.locator('.tier-mark'))).toBe(red);
    expect(await colour(bar.locator('.attention-phrase'))).toBe(red);
    expect(await colour(bar.locator('b'))).toBe(amber);
    await open('Claude · implementation');
    expect(await colour(bar.locator('.tier-mark'))).toBe(asking);
    expect(await colour(bar.locator('.attention-phrase'))).toBe(asking);
    await page.keyboard.press('Escape');

    await page.keyboard.press('m');
    const panel = page.getByRole('region', { name: 'Projects', exact: true });
    const row = (id: string) => panel.locator(`[data-need-row="${id}"]`);
    await expect(row('ticket').locator('.project-column-reason')).toHaveText(' — Rollout finished');
    expect(await colour(row('ticket').locator('.tier-mark'))).toBe(green);
    expect(await colour(row('ticket').locator('.attention-phrase'))).toBe(green);
    expect(await colour(row('pr').locator('.tier-mark'))).toBe(red);
    expect(await colour(row('pr').locator('.attention-phrase'))).toBe(red);
    expect(await colour(row('agent').locator('.tier-mark'))).toBe(asking);
    expect(await colour(row('agent').locator('.attention-phrase'))).toBe(dim);
    await expect(row('ticket').locator('button.project-column-entry-main')).toHaveAccessibleName(/^BIL-128 · Plan changes: Finished, Rollout finished/);
    // Seen but still waiting keeps its dimmed look.
    await row('pr').hover(); await row('pr').getByRole('button', { name: /Mark .* seen/ }).click();
    await expect(row('pr')).toHaveAttribute('data-seen', 'true');
    expect(await colour(row('pr').locator('.attention-phrase'))).toBe(dim);
    expect(await colour(row('pr').locator('.tier-mark'))).toBe(await token(page, '--act-ink-faint'));
  });

  test('the column icon mark and the column counts take the worst outcome of their tier, readable in both themes', async ({ visual: { page } }) => {
    await apply(page, outcomes);
    const asking = await token(page, '--act-attention-asking');
    const icon = page.locator('[data-project-icon="billing"] .project-icon-mark .tier-mark');
    expect(await colour(icon), 'a bad My turn item leaves the Asking me icon mark amber').toBe(asking);
    const measured: Record<string, number> = {};
    await apply(page, [{ type: 'node.update', id: 'agent', attention: 'error', attentionNote: 'Agent hit an error' }]);
    await expect(icon).toHaveAttribute('data-outcome', 'bad');
    for (const theme of ['dark', 'light']) {
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      const [green, red] = await Promise.all(['--act-outcome-good', '--act-outcome-bad'].map(name => token(page, name)));
      expect(await colour(icon)).toBe(red);
      measured[`${theme} icon mark`] = await ratio(page, await colour(icon), await behind(icon));
      await page.locator('[data-project-icon="billing"]').hover();
      const tip = page.getByRole('tooltip').locator('.project-column-counts');
      for (const [tier, tone] of [['asking', red], ['turn', red], ['finished', green]]) {
        expect(await colour(tip.locator(`.tier-count[data-tier=${tier}]`)), `${theme} tooltip ${tier}`).toBe(tone);
        expect(await colour(tip.locator(`.tier-count[data-tier=${tier}] .tier-mark`)), `${theme} tooltip ${tier} mark`).toBe(tone);
        measured[`${theme} tooltip ${tier} number`] = await contrast(tip.locator(`.tier-count[data-tier=${tier}]`));
      }
      await page.mouse.move(640, 400);
      await page.getByRole('button', { name: 'Unfold projects (M)', exact: true }).click();
      const counts = page.getByRole('region', { name: 'Projects', exact: true }).locator('[data-project-row="billing"] .project-column-counts').first();
      for (const [tier, tone] of [['asking', red], ['turn', red], ['finished', green]]) {
        expect(await colour(counts.locator(`.tier-count[data-tier=${tier}]`)), `${theme} panel ${tier}`).toBe(tone);
        measured[`${theme} panel ${tier} number`] = await contrast(counts.locator(`.tier-count[data-tier=${tier}]`));
      }
      await page.keyboard.press('Escape');
    }
    for (const [where, value] of Object.entries(measured)) expect(value, where).toBeGreaterThanOrEqual(/number/.test(where) ? 4.5 : 3);
  });

  test(`a small dashboard's tier counts and plot chips take the worst outcome of their tier, readable in both themes`, async ({ visual: { page } }) => {
    await apply(page, [...outcomes, { type: 'node.update', id: 'agent', attention: 'error', attentionNote: 'Agent hit an error' }]);
    await page.getByRole('slider', { name: 'Map zoom' }).fill('0.2');
    const board = page.locator('[data-dashboard="billing"]'), tiers = board.locator('.dashboard-tiers'), chip = board.locator('.dashboard-chip b[data-tone=needs]').first();
    await expect(tiers).toBeVisible();
    const measured: Record<string, number> = {};
    for (const theme of ['dark', 'light']) {
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      const [green, red] = await Promise.all(['--act-outcome-good', '--act-outcome-bad'].map(name => token(page, name)));
      for (const [tier, tone] of [['asking', red], ['turn', red], ['finished', green]]) {
        expect(await colour(tiers.locator(`.tier-count[data-tier=${tier}]`)), `${theme} ${tier}`).toBe(tone);
        expect(await colour(tiers.locator(`.tier-count[data-tier=${tier}] .tier-mark`)), `${theme} ${tier} mark`).toBe(tone);
        measured[`${theme} ${tier} number`] = await contrast(tiers.locator(`.tier-count[data-tier=${tier}]`));
      }
      await expect(chip).toHaveAttribute('data-outcome', 'bad');
      expect(await colour(chip)).toBe(red);
      expect(await colour(chip.locator('.tier-mark'))).toBe(red);
      measured[`${theme} plot chip number`] = await contrast(chip);
    }
    for (const [where, value] of Object.entries(measured)) expect(value, where).toBeGreaterThanOrEqual(4.5);
  });

  test(`a dashboard row's edge takes its mark's outcome at rest and on hover, at least 3:1 in both themes`, async ({ visual: { page } }) => {
    await apply(page, outcomes);
    await page.getByRole('slider', { name: 'Map zoom' }).fill('0.6');
    const board = page.locator('[data-dashboard="billing"]'), row = (id: string) => board.locator(`.dashboard-row[data-kind=needs][data-row="${id}"]`);
    const edge = (id: string) => row(id).evaluate(element => getComputedStyle(element).borderTopColor);
    await expect(row('pr')).toHaveAttribute('data-outcome', 'bad');
    const measured: Record<string, number> = {};
    for (const theme of ['dark', 'light']) {
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      const [green, red, amber, edgeBad, edgeNeutral, line] = await Promise.all(['--act-outcome-good', '--act-outcome-bad', '--act-attention', '--act-needs-me-edge-bad', '--act-needs-me-edge', '--act-line'].map(name => token(page, name)));
      await page.mouse.move(4, 4);
      expect(await edge('pr'), `${theme} bad at rest`).toBe(edgeBad);
      expect(await edge('agent'), `${theme} neutral at rest`).toBe(edgeNeutral);
      expect(await edge('ticket'), `${theme} a Finished row keeps no edge of its own`).toBe(line);
      measured[`${theme} bad edge at rest`] = await ratio(page, await edge('pr'), await behind(row('pr')));
      for (const [id, tone] of [['pr', red], ['ticket', green], ['agent', amber]]) {
        await row(id).hover();
        expect(await edge(id), `${theme} ${id} hovered`).toBe(tone);
        if (id !== 'agent') measured[`${theme} ${id} hovered edge`] = await ratio(page, await edge(id), await behind(row(id)));
      }
    }
    for (const [where, value] of Object.entries(measured)) expect(value, where).toBeGreaterThanOrEqual(3);
  });

  test('green and red reasons keep at least 4.5:1 in the column, tooltip, dashboard and frame bar in both themes', async ({ visual: { page } }) => {
    test.setTimeout(120_000);
    await apply(page, [...outcomes, { type: 'attention.set', id: 'brief', source: 'rollout', reason: 'error', note: 'Rollout failed' }]);
    await prLine(page);
    const measured: Record<string, number> = {};
    for (const theme of ['dark', 'light']) {
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      await page.getByRole('slider', { name: 'Map zoom' }).fill('0.8');
      await page.locator('[data-project-icon="billing"]').hover();
      for (const words of ['Rollout finished', 'Checks failing', 'Rollout failed'])
        measured[`${theme} tooltip ${words}`] = await contrast(page.getByRole('tooltip').locator('.project-column-tip-row .attention-phrase', { hasText: words }));
      await page.mouse.move(4, 4);
      await page.getByRole('button', { name: 'Unfold projects (M)', exact: true }).click();
      const panel = page.getByRole('region', { name: 'Projects', exact: true });
      await expect(panel).toBeVisible();
      for (const [id, words] of [['ticket', 'Rollout finished'], ['pr', 'Checks failing'], ['brief', 'Rollout failed']]) {
        measured[`${theme} column ${words}`] = await contrast(panel.locator(`[data-need-row="${id}"] .attention-phrase`));
        await panel.locator(`[data-need-row="${id}"] .project-column-entry-main`).hover();
        measured[`${theme} hovered column ${words}`] = await contrast(panel.locator(`[data-need-row="${id}"] .attention-phrase`));
      }
      await page.keyboard.press('Escape');
      await expect(panel).toBeHidden();
      await page.getByRole('slider', { name: 'Map zoom' }).fill('0.6');
      const board = page.locator('[data-dashboard="billing"]');
      for (const [id, words] of [['ticket', 'Rollout finished'], ['pr', 'Checks failing'], ['brief', 'Rollout failed']]) {
        const phrase = board.locator(`.dashboard-row[data-row="${id}"] .attention-phrase`);
        await expect(phrase).toBeVisible();
        measured[`${theme} dashboard ${words}`] = await contrast(phrase);
        await board.locator(`.dashboard-row[data-row="${id}"]`).hover();
        measured[`${theme} hovered dashboard ${words}`] = await contrast(phrase);
      }
      await page.mouse.move(4, 4);
      await board.locator('[data-cell="pr"]').hover();
      measured[`${theme} preview Checks failing`] = await contrast(page.locator('.dashboard-preview[data-preview="pr"] .attention-phrase', { hasText: 'Checks failing' }));
      await page.mouse.move(4, 4);
      await page.getByRole('slider', { name: 'Map zoom' }).fill('0.8');
      for (const [title, words] of [['BIL-128 · Plan changes', 'Rollout finished'], ['Plan switcher', 'Checks failing'], ['Billing experience', 'Rollout failed']]) {
        await page.keyboard.press('Escape'); await page.getByRole('article', { name: title, exact: true }).click();
        await expect(page.locator('.item-needs .attention-phrase')).toHaveText(words);
        measured[`${theme} frame bar ${words}`] = await contrast(page.locator('.item-needs .attention-phrase'));
      }
      await page.keyboard.press('Escape');
    }
    for (const [where, ratio] of Object.entries(measured)) expect(ratio, where).toBeGreaterThanOrEqual(4.5);
  });
});

const style = (locator: ReturnType<Page['locator']>) => locator.evaluate(element => { const computed = getComputedStyle(element); return { color: computed.color, background: computed.backgroundColor, edge: computed.borderTopColor }; });
/** The first opaque background behind an element. */
const behind = (locator: ReturnType<Page['locator']>) => locator.evaluate(element => {
  for (let current = element.parentElement; current; current = current.parentElement) { const value = getComputedStyle(current).backgroundColor; if (!/rgba\(.*, 0\)$/.test(value) && value !== 'transparent') return value; }
  return 'rgb(255, 255, 255)';
});

test.describe('aggregate marks and row edges', () => {
  const rail = (page: Page) => page.locator('.needs-me-tool .rail-panel-toggle');
  const sheet = (page: Page) => page.getByRole('dialog', { name: 'Needs me', exact: true });
  const colour = async (locator: ReturnType<Page['locator']>) => (await style(locator)).color;
  const open = async (page: Page) => { if (!(await sheet(page).isVisible())) await rail(page).click(); await expect(sheet(page)).toBeVisible(); };
  /** The rail slot at rest: the sheet closed and the pointer away. */
  const resting = async (page: Page) => { if (await sheet(page).isVisible()) await page.keyboard.press('Escape'); await page.mouse.move(640, 400); await expect(sheet(page)).toBeHidden(); };
  const states: Record<string, WorkspaceCommand[]> = {
    // A neutral Asking me item and a bad My turn item: the rail shows Asking me, so it stays amber.
    mixed: [{ type: 'attention.set', id: 'pr', source: 'checks', reason: 'checks-failing', note: 'Checks failing' }, { type: 'attention.set', id: 'ticket', source: 'rollout', reason: 'finished', note: 'Rollout finished' }],
    bad: [{ type: 'node.update', id: 'agent', attention: 'error', attentionNote: 'Agent hit an error' }],
    good: [{ type: 'node.update', id: 'agent', attention: 'none' }, { type: 'node.update', id: 'pr', attention: 'none' }, { type: 'attention.set', id: 'pr', source: 'checks', reason: null }],
  };

  test('the row edge, the group marks, the title chip and the rail take the outcome by the aggregate rule', async ({ visual: { page } }) => {
    const [green, red, amber, asking, finished] = await Promise.all(['--act-outcome-good', '--act-outcome-bad', '--act-attention', '--act-attention-asking', '--act-attention-finished'].map(name => token(page, name)));
    const [fill, edge, fillGood, edgeGood, fillBad, edgeBad] = await Promise.all(['--act-needs-me-fill', '--act-needs-me-edge', '--act-needs-me-fill-good', '--act-needs-me-edge-good', '--act-needs-me-fill-bad', '--act-needs-me-edge-bad'].map(name => token(page, name)));
    const group = (tier: string) => sheet(page).locator(`.attention-tier[data-tier=${tier}] h3`);
    const chip = (tier: string) => sheet(page).locator(`.needs-me-tiers .tier-count[data-tier=${tier}]`);
    const row = (title: string) => sheet(page).getByRole('button', { name: `Open ${title}`, exact: true });

    // Neutral: the fixture's own rows keep every amber.
    await resting(page);
    expect(await colour(rail(page).locator('.needs-me-shape'))).toBe(asking);
    expect(await style(rail(page))).toMatchObject({ background: fill, edge: asking });
    await open(page);
    expect(await colour(group('turn').locator('.tier-mark'))).toBe(amber);
    expect(await colour(chip('turn').locator('.tier-mark'))).toBe(amber);

    await apply(page, states.mixed);
    await expect(row('Plan switcher').locator('.tier-mark')).toHaveAttribute('data-outcome', 'bad');
    await resting(page);
    expect(await colour(rail(page).locator('.needs-me-shape')), 'a bad My turn item leaves the Asking me rail amber').toBe(asking);
    await open(page);
    expect(await colour(group('asking').locator('.tier-mark'))).toBe(asking);
    expect(await colour(group('turn').locator('.tier-mark'))).toBe(red);
    expect(await colour(group('finished').locator('.tier-mark'))).toBe(green);
    expect(await colour(group('turn').locator('span')), 'the group words keep their amber').toBe(amber);
    expect(await colour(chip('asking'))).toBe(asking);
    expect(await colour(chip('turn'))).toBe(red);
    expect(await colour(chip('turn').locator('.tier-mark'))).toBe(red);
    expect(await colour(chip('finished'))).toBe(green);
    await row('Plan switcher').hover();
    expect((await style(row('Plan switcher'))).edge).toBe(red);
    await row('BIL-128 · Plan changes').hover();
    expect((await style(row('BIL-128 · Plan changes'))).edge).toBe(green);
    await row('Claude · implementation').hover();
    expect((await style(row('Claude · implementation'))).edge).toBe(amber);

    await apply(page, states.bad);
    await resting(page);
    await expect(rail(page)).toHaveClass(/needs-me-bad/);
    expect(await colour(rail(page).locator('.needs-me-shape'))).toBe(red);
    expect(await style(rail(page))).toMatchObject({ background: fillBad, edge: edgeBad });
    expect((await style(rail(page).locator('.needs-me-count'))).background).toBe(red);
    await open(page);
    expect(await colour(group('asking').locator('.tier-mark'))).toBe(red);
    expect(await colour(chip('asking'))).toBe(red);

    await apply(page, states.good);
    expect(await colour(group('finished').locator('.tier-mark'))).toBe(green);
    await resting(page);
    await expect(rail(page)).toHaveClass(/needs-me-good/);
    expect(await colour(rail(page).locator('.needs-me-shape'))).toBe(green);
    expect((await style(rail(page))).edge).toBe(edgeGood);
    await apply(page, [{ type: 'attention.set', id: 'brief', source: 'rollout', reason: 'finished', note: 'Rollout cancelled', outcome: 'neutral' }]);
    await expect(rail(page)).not.toHaveClass(/needs-me-good/);
    expect(await colour(rail(page).locator('.needs-me-shape')), 'a neutral Finished item makes the Finished mark neutral').toBe(finished);
    expect((await style(rail(page))).edge).toBe(edge);
    await open(page);
    expect(await colour(group('finished').locator('.tier-mark'))).toBe(finished);
    expect(fillGood).not.toBe(fill);
  });

  test('the Atlas marks, footer counts, overview chips and the project plate take the worst outcome of their tier', async ({ visual: { page } }) => {
    await apply(page, [...states.mixed, ...states.bad]);
    await resting(page);
    const measured: Record<string, number> = {};
    const fill = (locator: ReturnType<Page['locator']>) => locator.evaluate(element => getComputedStyle(element).fill);
    for (const theme of ['dark', 'light']) {
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      const [green, red, deep] = await Promise.all(['--act-outcome-good', '--act-outcome-bad', '--act-deep'].map(name => token(page, name)));
      const atlas = page.locator('.map-locator.atlas');
      const badge = atlas.locator('path.atlas-badge[data-tier=asking]');
      await expect(badge).toHaveAttribute('data-outcome', 'bad');
      expect(await fill(badge)).toBe(red);
      measured[`${theme} atlas mark`] = await ratio(page, await fill(badge), deep);
      const footer = atlas.locator('.atlas-footer .atlas-counts');
      for (const [tier, tone] of [['asking', red], ['turn', red], ['finished', green]]) {
        expect(await colour(footer.locator(`.tier-count[data-tier=${tier}]`)), `${theme} footer ${tier}`).toBe(tone);
        measured[`${theme} footer ${tier} number`] = await contrast(footer.locator(`.tier-count[data-tier=${tier}]`));
      }
      const plate = page.locator('[data-project-label="billing"] .project-counts');
      for (const [tier, tone] of [['asking', red], ['turn', red], ['finished', green]]) {
        expect(await colour(plate.locator(`.tier-count[data-tier=${tier}]`)), `${theme} plate ${tier}`).toBe(tone);
        measured[`${theme} plate ${tier} number`] = await contrast(plate.locator(`.tier-count[data-tier=${tier}]`));
      }
      await page.getByRole('button', { name: 'Open map overview (M)', exact: true }).click();
      const chip = page.locator('.atlas-count-chip[data-kind=needs][data-tier]').first();
      await expect(chip, theme).toHaveAttribute('data-outcome', 'bad');
      expect(await colour(chip)).toBe(red);
      expect(await colour(chip.locator('.tier-mark'))).toBe(red);
      measured[`${theme} overview chip number`] = await contrast(chip);
      await page.keyboard.press('Escape');
      await expect(chip).toBeHidden();
    }
    for (const [where, value] of Object.entries(measured)) expect(value, where).toBeGreaterThanOrEqual(/number/.test(where) ? 4.5 : 3);
  });

  test('the rail title and the tier counts say a green or red tier in words', async ({ visual: { page } }) => {
    await apply(page, [...states.mixed, ...states.bad]);
    await resting(page);
    await expect(rail(page)).toHaveAttribute('title', /^Needs me · 1 asking \(went wrong\) · 1 my turn \(went wrong\) · 1 finished \(went well\)/);
    await open(page);
    await expect(sheet(page).locator('.needs-me-tiers .tier-count[data-tier=asking]')).toHaveText('1 asking (went wrong)');
    await expect(sheet(page).locator('.needs-me-tiers .tier-count[data-tier=finished]')).toHaveText('1 finished (went well)');
    const hidden = sheet(page).locator('.needs-me-tiers .tier-count[data-tier=asking] .tier-count-outcome');
    expect((await hidden.boundingBox())?.width ?? 0, 'the words are for assistive technology; the mark shows the colour').toBeLessThanOrEqual(1);
  });

  test('a pinned slot stays unfilled on hover whatever its outcome', async ({ visual: { page } }) => {
    // A good slot shows Finished, which is quiet and never filled; neutral and bad are the filled ones.
    for (const [name, commands] of [['neutral', []], ['bad', states.bad]] as const) {
      if (commands.length) await apply(page, [...commands]);
      await resting(page);
      await rail(page).click({ button: 'right' });
      await expect(page.locator('.needs-me-tool[data-pinned]'), name).toHaveCount(1);
      await rail(page).hover();
      expect((await style(rail(page))).background, `${name} pinned and hovered`).toBe('rgba(0, 0, 0, 0)');
      await rail(page).click({ button: 'right' });
      await expect(page.locator('.needs-me-tool[data-pinned]')).toHaveCount(0);
    }
  });

  test('aggregate marks and edges keep 3:1 and their numbers 4.5:1 in both themes; the zero rail does not change', async ({ visual: { page } }) => {
    const zero = async () => { const button = rail(page); return { className: await button.getAttribute('class'), ...(await style(button)), marks: await button.locator('.tier-mark').count() }; };
    // Only what the outcome colours is held to the bar here; neutral amber is measured and reported.
    const measured: Record<string, number> = {}, neutral: Record<string, number> = {};
    const record = (where: string, outcome: string | null | undefined, value: number) => { (outcome === 'good' || outcome === 'bad' ? measured : neutral)[where] = value; };
    for (const theme of ['dark', 'light']) {
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      for (const [name, commands] of Object.entries(states)) {
        await apply(page, commands);
        await resting(page);
        const shape = await style(rail(page).locator('.needs-me-shape')), button = await style(rail(page));
        const railBehind = await behind(rail(page)), railOutcome = await rail(page).locator('.needs-me-shape').getAttribute('data-outcome');
        record(`${theme} ${name} rail mark on its fill`, railOutcome, await ratio(page, shape.color, button.background.endsWith(', 0)') ? railBehind : button.background));
        record(`${theme} ${name} rail edge`, railOutcome, await ratio(page, button.edge, railBehind));
        const count = rail(page).locator('.needs-me-count');
        if (await count.count()) { const badge = await style(count); record(`${theme} ${name} rail number`, railOutcome, await ratio(page, badge.color, badge.background)); }
        await open(page);
        for (const tier of ['asking', 'turn', 'finished']) {
          const mark = sheet(page).locator(`.attention-tier[data-tier=${tier}] h3 .tier-mark`);
          if (await mark.count()) record(`${theme} ${name} ${tier} group mark`, await mark.getAttribute('data-outcome'), await ratio(page, (await style(mark)).color, await behind(mark)));
          const chip = sheet(page).locator(`.needs-me-tiers .tier-count[data-tier=${tier}]`);
          if (await chip.count()) record(`${theme} ${name} ${tier} title number`, await chip.getAttribute('data-outcome'), await contrast(chip));
        }
        for (const entry of await sheet(page).locator('.attention-row:not(.attention-earlier .attention-row) .attention-entry').all()) {
          await entry.hover();
          const hovered = await style(entry), title = await entry.getAttribute('aria-label');
          record(`${theme} ${name} ${title} edge`, await entry.evaluate(element => element.parentElement!.getAttribute('data-outcome')), await ratio(page, hovered.edge, await behind(entry)));
        }
      }
      await apply(page, [{ type: 'node.update', id: 'agent', attention: 'input' }, { type: 'node.update', id: 'pr', attention: 'review' }, { type: 'attention.set', id: 'pr', source: 'checks', reason: null }]);
    }
    await test.info().attach('neutral-contrast', { body: JSON.stringify(neutral, null, 1), contentType: 'application/json' });
    expect(Object.keys(measured).length).toBeGreaterThan(10);
    for (const [where, value] of Object.entries(measured)) expect(value, where).toBeGreaterThanOrEqual(/number/.test(where) ? 4.5 : 3);
    // The zero state: no item waits, so the rail is the plain mark it always was.
    await resting(page);
    await apply(page, [...states.good, { type: 'attention.set', id: 'ticket', source: 'rollout', reason: null }]);
    await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
    await expect(rail(page)).toHaveClass(/needs-me-quiet/);
    expect(await zero()).toEqual({ className: expect.not.stringMatching(/needs-me-(good|bad|tier)/), color: await token(page, '--act-ink'), background: 'rgba(0, 0, 0, 0)', edge: expect.any(String), marks: 0 });
  });
});
