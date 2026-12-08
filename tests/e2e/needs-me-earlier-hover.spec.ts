import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { test } from './visual-fixture.ts';
import type { WorkspaceCommand } from '../../packages/core/control.ts';

const read = (page: Page) => page.evaluate(async () => (await window.craftingTable.workspaceRead()).state);
async function apply(page: Page, commands: WorkspaceCommand[]) {
  await page.evaluate(async encoded => { const commands = JSON.parse(encoded) as WorkspaceCommand[]; const { state } = await window.craftingTable.workspaceRead(); await window.craftingTable.workspaceApply({ commandId: crypto.randomUUID(), expectedRevision: state.revision, actor: { kind: 'provider', id: 'earlier-hover-fixture' }, commands }); }, JSON.stringify(commands));
}
const boxes = (rows: Locator) => rows.evaluateAll(elements => elements.map(element => { const { x, y, width, height } = element.getBoundingClientRect(); return { x, y, width, height }; }));
const centre = async (locator: Locator) => { const box = (await locator.boundingBox())!; return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; };
/** Counts every detail that appears in Earlier from now on, so a row that opens and shuts between two checks is still seen. */
const watchOpenings = (page: Page) => page.evaluate(() => {
  const target = document.querySelector('.attention-earlier')!, seen = window as unknown as { earlierOpenings: number };
  seen.earlierOpenings = 0;
  new MutationObserver(records => { for (const record of records) for (const node of record.addedNodes) if (node instanceof Element && node.matches('.attention-earlier-detail')) seen.earlierOpenings++; }).observe(target, { childList: true, subtree: true });
});
/** The sheet without its right edge, where the overlay scrollbar fades for a while after the setup's scroll. */
async function sheetShot(page: Page, sheet: Locator, mask: Locator[]) {
  const box = (await sheet.boundingBox())!;
  return page.screenshot({ clip: { x: box.x, y: box.y, width: box.width - 16, height: box.height }, mask });
}
const openings = (page: Page) => page.evaluate(() => (window as unknown as { earlierOpenings: number }).earlierOpenings);

/** Eighteen Earlier rows: Plan switcher (live, with a summary), the ticket, then sixteen notes; all loaded, scrolled to the top. */
async function earlierSheet(page: Page) {
  const notes = Array.from({ length: 16 }, (_, i) => `note-${i + 1}`);
  await apply(page, notes.map((id, i) => ({ type: 'item.add' as const, id, resourceId: `${id}-r`, pluginId: 'workspace.note', title: `Note ${i + 1}`, data: { text: 'x' }, projectId: 'billing', position: { x: 2000 + i * 120, y: 2000 } })));
  await apply(page, notes.map(id => ({ type: 'attention.set' as const, id, source: 'completion', reason: 'finished' as const, eventId: 'done', seen: true })));
  await apply(page, [{ type: 'attention.set', id: 'ticket', source: 'provider', reason: 'comment', eventId: 'comment-1' }]);
  await apply(page, [{ type: 'attention.acknowledge', id: 'ticket', versions: { ticket: (await read(page)).nodes.find(node => node.id === 'ticket')!.attentionVersion! } }]);
  await apply(page, [{ type: 'node.update', id: 'pr', summary: 'Waiting for the second approval' }, { type: 'attention.set', id: 'pr', source: 'review', reason: 'review', note: 'Review requested' }]);
  await page.getByRole('button', { name: 'Needs me: 2', exact: true }).click();
  const list = page.getByRole('dialog', { name: 'Needs me', exact: true }), earlier = list.getByRole('group', { name: 'Earlier', exact: true });
  await list.getByRole('button', { name: 'Dismiss Plan switcher from Needs me', exact: true }).click();
  const rows = earlier.locator('.attention-row'), details = earlier.locator('.attention-earlier-detail'), body = list.locator('.rail-panel-body');
  const planName = { name: 'Open earlier Plan switcher', exact: true }, ticketName = { name: 'Open earlier BIL-128 · Plan changes', exact: true };
  await expect(earlier.getByRole('button', planName)).toBeVisible();
  // The last page loads when the list is scrolled to its end.
  await expect(async () => { await body.evaluate(element => { element.scrollTop = element.scrollHeight; }); await expect(rows).toHaveCount(18, { timeout: 500 }); }).toPass();
  await expect(earlier.locator('.attention-more')).toHaveCount(0);
  await body.evaluate(element => { element.scrollTop = 0; });
  await page.mouse.move(4, 4);
  return { list, earlier, rows, details, body,
    plan: earlier.getByRole('button', planName), ticket: earlier.getByRole('button', ticketName),
    planRow: rows.filter({ has: page.getByRole('button', planName) }), ticketRow: rows.filter({ has: page.getByRole('button', ticketName) }) };
}

test('an Earlier row expands in place on hover or focus to show what the item needed and what it is doing now', async ({ visual: { page } }) => {
  const { list, rows, details, body, plan, ticket, planRow, ticketRow } = await earlierSheet(page);

  // At rest every row is its one compact line and nothing is added to the sheet.
  await expect(details).toHaveCount(0);
  const masks = [list.locator('.attention-time'), list.locator('.attention-age')];
  const rest = await boxes(rows), restImage = await sheetShot(page, list, masks);
  await expect(plan).toHaveAccessibleName('Open earlier Plan switcher');

  // Resting on a row opens it; the rows keep their places while it is open.
  await plan.hover();
  const detail = planRow.locator('.attention-earlier-detail');
  await expect(detail).toBeVisible();
  await expect(detail).toContainText('Review requested');
  await expect(detail).toContainText('Waiting for the second approval');
  await expect(detail).toContainText(/Billing redesign · Raised .* · Seen /);
  await expect(details).toHaveCount(1);
  expect(await boxes(rows)).toEqual(rest);
  await expect(plan).toHaveAccessibleName('Open earlier Plan switcher');
  await expect(plan).toHaveAccessibleDescription(/Review requested · Waiting for the second approval · Billing redesign · Raised .* · Seen /);
  await expect(plan).not.toHaveAttribute('title');
  await expect(detail).toHaveAttribute('aria-hidden', 'true');
  await expect(detail).not.toHaveAttribute('aria-live');
  // History keeps its look: the reason words are not recoloured by outcome or tier.
  await expect(detail.locator('.attention-phrase[data-outcome]')).toHaveCount(0);
  await expect(detail.locator('.tier-mark')).toHaveCount(0);
  // The Map buttons of the rows it lies over are hidden; the open row keeps its own.
  await expect(planRow.locator('.attention-actions')).toBeVisible();
  await expect(ticketRow.locator('.attention-actions')).toBeHidden();
  const covered = await rows.evaluateAll(elements => { const detail = document.querySelector('.attention-earlier-detail')!.getBoundingClientRect(); return elements.map(element => { const box = element.getBoundingClientRect(); return box.bottom > detail.top && box.top < detail.bottom; }); });
  expect(covered[1]).toBe(true); expect(covered.slice(1).filter(Boolean).length).toBeLessThanOrEqual(3);
  for (const [index, under] of covered.entries()) if (index > 0) await expect(rows.nth(index).locator('.attention-actions')).toBeVisible({ visible: !under });
  // A row reached by keyboard while the pointer keeps another open shows its Map button, so Tab can reach it.
  await page.keyboard.press('Tab'); await ticket.focus();
  await expect(planRow.locator('.attention-earlier-detail')).toBeVisible();
  await expect(ticketRow.locator('.attention-actions')).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(ticketRow.getByRole('button', { name: 'Go to earlier BIL-128 · Plan changes on map', exact: true })).toBeFocused();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

  // Leaving folds it at once and the sheet is as it was.
  await page.mouse.move(4, 4);
  await expect(details).toHaveCount(0);
  expect(await boxes(rows)).toEqual(rest);
  expect(await sheetShot(page, list, masks)).toEqual(restImage);

  // Passing down the list opens nothing on the way; only the row the pointer rests on opens.
  await watchOpenings(page);
  const first = await centre(rows.nth(0)), last = await centre(rows.nth(8));
  await page.mouse.move(first.x, first.y);
  await page.mouse.move(last.x, last.y, { steps: 8 });
  expect(await openings(page)).toBe(0);
  await expect(rows.nth(8).locator('.attention-earlier-detail')).toBeVisible();
  await expect(details).toHaveCount(1); expect(await openings(page)).toBe(1);
  await page.mouse.move(4, 4);
  await expect(details).toHaveCount(0);

  // Keyboard focus opens the row at once, and only one row is open at a time.
  await page.keyboard.press('Tab'); await plan.focus();
  await expect(detail).toBeVisible();
  await page.keyboard.press('Tab'); await page.keyboard.press('Tab');
  await expect(ticket).toBeFocused();
  await expect(ticketRow.locator('.attention-earlier-detail')).toBeVisible();
  await expect(ticketRow.locator('.attention-earlier-detail')).toContainText('New pull request comments');
  await expect(details).toHaveCount(1);
  await page.keyboard.press('Shift+Tab');
  await expect(details).toHaveCount(1);
  await expect(details.first()).toContainText('Waiting for the second approval');
  await list.getByRole('button', { name: 'Close needs me', exact: true }).focus();
  await expect(details).toHaveCount(0);

  // An archived item keeps only what was stored: its reason, project and times, and that it is archived.
  await apply(page, [{ type: 'node.archive', id: 'ticket' }]);
  await expect(ticket).toContainText('Archived');
  await ticket.hover();
  const archived = ticketRow.locator('.attention-earlier-detail');
  await expect(archived).toBeVisible();
  await expect(archived).toContainText('New pull request comments');
  await expect(archived).toContainText('Archived');
  await expect(archived).toContainText(/Billing redesign · Raised .* · Seen /);
  await expect(archived.locator('.attention-earlier-summary')).toHaveCount(0);
  await page.mouse.move(4, 4);

  // A deleted item says it is gone; its row still opens on hover though it cannot be opened.
  await apply(page, [{ type: 'node.delete', id: 'ticket' }]);
  await expect(ticket).toBeDisabled();
  await ticket.hover();
  const gone = ticketRow.locator('.attention-earlier-detail');
  await expect(gone).toBeVisible();
  await expect(gone).toContainText('Deleted · no longer on your table');
  await expect(gone.locator('.attention-earlier-summary')).toHaveCount(0);
  await page.mouse.move(4, 4);
  expect(await boxes(rows)).toEqual(rest);

  // Near the end of the sheet the detail opens above its row and stays inside the sheet.
  const sheet = (await body.boundingBox())!;
  const lowest = await rows.evaluateAll((elements, bottom) => elements.findLastIndex(element => element.getBoundingClientRect().bottom <= bottom), sheet.y + sheet.height);
  await rows.nth(lowest).locator('.attention-entry').hover();
  const low = rows.nth(lowest).locator('.attention-earlier-detail');
  await expect(low).toHaveAttribute('data-above', '');
  const lowBox = (await low.boundingBox())!;
  expect(lowBox.y).toBeGreaterThanOrEqual(sheet.y); expect(lowBox.y + lowBox.height).toBeLessThanOrEqual(sheet.y + sheet.height);
  expect(await boxes(rows)).toEqual(rest);
  await page.mouse.move(4, 4);

  // A click on an open row opens the item: the line under the pointer never moves.
  await plan.hover();
  await expect(detail).toBeVisible();
  const line = (await plan.boundingBox())!;
  await page.mouse.down();
  expect((await plan.boundingBox())!).toEqual(line);
  await page.mouse.up();
  await expect(page.locator('.map-area')).toHaveAttribute('data-focus', 'pr');
});

test('an Earlier row shows what the agent last said in italics and that the item was marked done', async ({ visual: { page } }) => {
  await apply(page, [{ type: 'node.update', id: 'pr', lastLine: 'Pushed the fix for the flaky check' }, { type: 'node.complete', id: 'pr' }]);
  const { plan, planRow } = await earlierSheet(page);
  await plan.hover();
  const detail = planRow.locator('.attention-earlier-detail');
  await expect(detail.locator('.attention-earlier-summary')).toHaveText('Pushed the fix for the flaky check');
  await expect(detail.locator('.attention-earlier-summary')).toHaveAttribute('data-said', 'true');
  await expect(detail.locator('.attention-earlier-summary')).toHaveCSS('font-style', 'italic');
  await expect(detail).toContainText(/Seen .* · Marked done$/);
});

test('moving the pointer onto another row closes a row opened by keyboard before anything is pressed', async ({ visual: { page } }) => {
  const { details, plan, planRow, ticket } = await earlierSheet(page);
  await page.keyboard.press('Tab'); await plan.focus();
  await expect(planRow.locator('.attention-earlier-detail')).toBeVisible();
  const target = await centre(ticket);
  await page.mouse.move(target.x, target.y);
  await expect(details).toHaveCount(0);
});

test('moving the pointer onto a current row closes an Earlier row opened by keyboard', async ({ visual: { page } }) => {
  const { list, details, plan, planRow } = await earlierSheet(page);
  await page.keyboard.press('Tab'); await plan.focus();
  await expect(planRow.locator('.attention-earlier-detail')).toBeVisible();
  await list.getByRole('button', { name: 'Open Claude · implementation', exact: true }).hover();
  await expect(details).toHaveCount(0);
});

test('an Earlier row of an item in the Undermap says so and still shows what it is doing', async ({ visual: { page } }) => {
  const { plan, planRow } = await earlierSheet(page);
  await apply(page, [{ type: 'node.below', id: 'pr' }]);
  await expect(plan).toContainText('In Undermap');
  await plan.hover();
  const detail = planRow.locator('.attention-earlier-detail');
  await expect(detail).toContainText('In Undermap');
  await expect(detail.locator('.attention-earlier-summary')).toHaveText('Waiting for the second approval');
});

test.describe('light theme', () => {
  test.use({ launchEnv: { ACT_TEST_APPEARANCE: 'light' } });
  test('an open Earlier row reads at 4.5:1 or more in the light theme', async ({ visual: { page } }) => {
    const { plan, planRow } = await earlierSheet(page);
    await plan.hover();
    const detail = planRow.locator('.attention-earlier-detail');
    await expect(detail).toBeVisible();
    const ratios = await detail.evaluate(element => {
      const rgb = (value: string) => (value.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
      const luminance = (channels: number[]) => { const [r, g, b] = channels.map(value => { const c = value / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
      const background = luminance(rgb(getComputedStyle(element).backgroundColor));
      return [...element.children].map(child => { const [a, b] = [luminance(rgb(getComputedStyle(child).color)), background].sort((x, y) => y - x); return (a + 0.05) / (b + 0.05); });
    });
    expect(ratios).toHaveLength(3);
    for (const ratio of ratios) expect(ratio).toBeGreaterThanOrEqual(4.5);
    await expect(detail).toHaveCSS('background-color', 'rgb(223, 231, 225)');
  });
});

test('folding Earlier forgets the row that was open, so unfolding opens none', async ({ visual: { page } }) => {
  const { earlier, details, plan } = await earlierSheet(page);
  await plan.hover();
  await expect(details).toHaveCount(1);
  const fold = earlier.getByRole('button', { name: 'Earlier', exact: true });
  await page.keyboard.press('Tab'); await fold.focus();
  await page.keyboard.press('Enter');
  await expect(fold).toHaveAttribute('aria-expanded', 'false');
  await page.mouse.move(4, 4);
  await page.keyboard.press('Enter');
  await expect(plan).toBeVisible();
  await expect(details).toHaveCount(0);
});

test('a row the pointer has only just reached does not open while the wheel scrolls the list', async ({ visual: { page } }) => {
  const { rows } = await earlierSheet(page);
  const target = await centre(rows.nth(4));
  await page.mouse.move(target.x, target.y);
  await watchOpenings(page);
  for (let turn = 0; turn < 10; turn++) { await page.mouse.wheel(0, 1); await page.waitForTimeout(50); }
  expect(await openings(page)).toBe(0);
});
