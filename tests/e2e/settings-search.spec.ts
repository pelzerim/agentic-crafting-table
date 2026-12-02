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
