import { expect } from '@playwright/test';
import { test } from './visual-fixture.ts';

test('settings search finds a setting by its words and opens it, also inside a closed Advanced disclosure', async ({ visual: { page } }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings' }), field = dialog.getByRole('combobox', { name: 'Search settings' });
  const tree = dialog.getByRole('tree', { name: 'Settings', exact: true }), results = dialog.getByRole('listbox', { name: 'Matching settings' });
  await expect(field).toBeFocused(); // Type at once.
  await page.screenshot({ path: 'test-results/pr/settings-search-idle.png' });

  // ⌘F / Ctrl+F reaches the field from anywhere in the dialog.
  await tree.getByRole('treeitem', { name: 'Connections', exact: true }).focus();
  await page.keyboard.press('ControlOrMeta+f'); await expect(field).toBeFocused();

  // Results take the tree's place, name the setting and where it lives, label matches first.
  await field.fill('grid');
  await expect(tree).toHaveCount(0);
  await expect(results.getByRole('option').first()).toContainText('Snap to grid');
  await expect(results.getByRole('option').first()).toContainText('Map');
  await page.screenshot({ path: 'test-results/pr/settings-search-results.png' });

  // Enter opens the page, marks the row and focuses its control; the tree comes back.
  await page.keyboard.press('Enter');
  await expect(tree.getByRole('treeitem', { name: 'Map', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(field).toHaveValue('');
  const snap = dialog.getByRole('switch', { name: 'Snap to grid' });
  await expect(snap).toBeFocused();
  await expect(dialog.locator('.setting-row[data-search-hit]')).toContainText('Snap to grid');
  await page.screenshot({ path: 'test-results/pr/settings-search-opened.png' });

  // Searching keeps an unsaved draft.
  await snap.click(); await field.fill('sound'); await page.keyboard.press('Escape');
  await expect(snap).toBeChecked(); await expect(dialog.getByText('1 unsaved change · Map')).toBeVisible();
  await snap.click();

  // A setting behind a closed Advanced disclosure opens it.
  await tree.getByRole('treeitem', { name: 'General', exact: true }).click();
  await field.fill('pixel size');
  await results.getByRole('option').filter({ hasText: 'Pixel size' }).first().click();
  await expect(tree.getByRole('treeitem', { name: 'Map', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(dialog.getByRole('button', { name: /^Advanced settings/ }).and(page.locator(':visible'))).toHaveAttribute('aria-expanded', 'true');
  await expect(dialog.locator('.setting-row[data-search-hit]')).toBeVisible();

  // Providers are found by name; sections that mount with their page are found while it is closed.
  await field.fill('slack');
  await results.getByRole('option').filter({ hasText: 'Connections › Providers' }).click();
  await expect(dialog.locator('[data-search-hit]')).toHaveAttribute('data-provider', 'slack');
  for (const name of ['Sessions', 'Terminal recordings', 'Archived items, to-dos, sessions and recordings']) {
    await tree.getByRole('treeitem', { name: 'General', exact: true }).click();
    await field.fill(name);
    await results.getByRole('option').filter({ hasText: 'Data & diagnostics' }).first().click();
    await expect(tree.getByRole('treeitem', { name: 'Data & diagnostics', exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(dialog.locator('[data-search-hit]')).toContainText(name);
    await expect(dialog.locator('[data-search-hit]')).toBeInViewport();
  }

  // Words can come from the place and the description, in any order; no match says so.
  await field.fill('awake screen');
  await expect(results.getByRole('option').first()).toContainText('Keep screen awake');
  await field.fill('zzzz');
  await expect(dialog.getByRole('status').filter({ hasText: 'No setting matches “zzzz”.' })).toBeVisible();
  await page.screenshot({ path: 'test-results/pr/settings-search-empty.png' });

  // Escape first clears the field, then closes the dialog as before.
  await page.keyboard.press('Escape');
  await expect(field).toHaveValue(''); await expect(dialog).toBeVisible(); await expect(tree).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});

test('settings search keeps the selected result in view and under the keyboard, and opens the right one of two equal rows', async ({ visual: { page } }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings' }), field = dialog.getByRole('combobox', { name: 'Search settings' });
  const options = dialog.getByRole('listbox', { name: 'Matching settings' }).getByRole('option'), selected = dialog.locator('.settings-search-results [aria-selected=true]');
  await expect(field).toBeFocused();

  // Results that appear or scroll under a resting pointer do not take the selection; moving the pointer does.
  const sidebar = (await dialog.locator('.settings-sidebar').boundingBox())!;
  await page.mouse.move(sidebar.x + 80, sidebar.y + 200);
  await field.fill('map');
  await expect(options.nth(12)).toBeAttached();
  await page.waitForTimeout(300); // Chromium sends the resting pointer's events a moment after the layout changes.
  await expect(options.first()).toHaveAttribute('aria-selected', 'true');
  for (let index = 1; index <= 12; index++) {
    await page.keyboard.press('ArrowDown'); await page.waitForTimeout(50);
    await expect(options.nth(index)).toHaveAttribute('aria-selected', 'true');
  }
  await page.mouse.move(sidebar.x + 84, sidebar.y + 204);
  await expect(options.nth(12)).toHaveAttribute('aria-selected', 'false');
  await page.mouse.move(2, 2);

  // The field stays above the list and never covers the selected result, also after wrapping around.
  await field.fill(''); await field.fill('map');
  const covered = () => selected.evaluate(option => document.querySelector('.settings-search')!.getBoundingClientRect().bottom - option.getBoundingClientRect().top);
  const count = await options.count();
  await page.keyboard.press('ArrowUp'); await expect(options.last()).toHaveAttribute('aria-selected', 'true');
  for (let index = count - 2; index >= 0; index--) { await page.keyboard.press('ArrowUp'); expect(await covered()).toBeLessThanOrEqual(0); }
  await page.keyboard.press('ArrowUp'); await page.keyboard.press('ArrowDown');
  await expect(options.first()).toHaveAttribute('aria-selected', 'true'); expect(await covered()).toBeLessThanOrEqual(0);

  // Keys that belong to an input method neither open a result nor clear the field.
  await field.fill('snap to grid');
  for (const key of ['Enter', 'Escape']) await field.evaluate((input, key) => { input.dispatchEvent(new KeyboardEvent('keydown', { key, isComposing: true, bubbles: true, cancelable: true })); }, key);
  await expect(field).toHaveValue('snap to grid'); await expect(dialog).toBeVisible();

  // Two rows with the same name in the same section, such as two agents with one title: each result opens its own.
  await field.fill('');
  await dialog.locator('.setting-row').filter({ hasText: 'Snap to grid' }).first().evaluate(row => { const copy = row.cloneNode(true) as HTMLElement; copy.dataset.copy = ''; row.after(copy); });
  await field.fill('snap to grid');
  await options.filter({ hasText: 'Snap to grid' }).nth(1).click();
  await expect(dialog.locator('[data-search-hit]')).toHaveAttribute('data-copy', '');
});

test('settings search focuses the control of a changed setting, not its Reset button', async ({ visual: { page } }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings' }), field = dialog.getByRole('combobox', { name: 'Search settings' });
  const padding = dialog.getByLabel('Neighborhood padding', { exact: true });
  await field.fill('neighborhood padding'); await page.keyboard.press('Enter');
  await expect(padding).toBeFocused();
  await padding.fill('250');
  await expect(dialog.locator('.setting-row', { has: page.getByLabel('Neighborhood padding', { exact: true }) }).getByRole('button', { name: /^Reset to/ })).toBeVisible();

  await field.fill('neighborhood padding'); await page.keyboard.press('Enter');
  await expect(padding).toBeFocused();
  await page.keyboard.press('Space');
  await expect(padding).toHaveValue('250');
});
