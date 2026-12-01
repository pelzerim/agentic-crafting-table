import { test, expect, _electron as electron } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startWorkspaceService } from '../../packages/workspace-service/server.ts';
import { githubFixture } from '../fixtures/github.ts';
import { scrollbarArgs } from './visual-fixture.ts';
import { prActions } from './pr-actions.ts';

test('Auto deploy: armed from the PR view in its settings window, its status line follows the service, its settings change the speed, Stop ends it, and the map menu offers it', async () => {
  test.setTimeout(90_000);
  const providers = githubFixture();
  providers.mergeSettings = { ...providers.mergeSettings, review: 'APPROVED', rollup: 'PENDING' };
  const directory = await mkdtemp(join(tmpdir(), 'craft-pr-auto-deploy-')), service = await startWorkspaceService(directory, undefined, undefined, providers);
  await service.control.dispatch({ commandId: 'add', expectedRevision: 0, actor: { kind: 'user', id: 'test' }, commands: [{ type: 'item.add', id: 'pr', resourceId: 'pr-resource', pluginId: 'github.pull-request', title: 'PR', position: { x: 0, y: 0 }, data: { owner: 'fixture', repo: 'billing', number: 42 } }] });
  await service.resources.poll();
  const app = await electron.launch({ args: ['.', ...scrollbarArgs], env: { ...process.env, ACT_TEST_DATA_DIR: directory } });
  try {
    const page = await app.firstWindow(), card = page.locator('[data-item-id="pr"]'), frame = page.locator('[data-expanded-item-id=pr]'), actions = prActions(page, frame);
    await card.click();
    await expect(page.locator('.view-header .view-chip')).toHaveText('Open');
    const status = frame.locator('.pr-auto-deploy-status');
    await expect(status).toBeHidden();

    // Escape and Cancel close the window without arming, and focus returns to the Actions menu.
    await actions.pick('Auto deploy…');
    const settingsWindow = page.getByRole('dialog', { name: 'Auto deploy', exact: true });
    await expect(settingsWindow).toBeVisible();
    await expect(settingsWindow).toHaveAttribute('aria-modal', 'true');
    await expect(settingsWindow.getByRole('radio', { name: /^Normal/ })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(settingsWindow).toBeHidden();
    await expect(frame).toBeVisible();
    await expect(actions.button).toBeFocused();
    await actions.pick('Auto deploy…');
    await settingsWindow.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(settingsWindow).toBeHidden();
    expect((await page.evaluate(() => window.craftingTable.runtimeRun({ action: 'github.rollout.autoDeploy' as 'agent.resume', nodeId: 'pr', arguments: { operation: 'status' } })) as { state: string }).state).toBe('off');

    await actions.pick('Auto deploy…');
    await expect(settingsWindow).toContainText('Auto deploy #42 “Make billing plan changes predictable”?');
    await expect(settingsWindow).toContainText('Rebases it onto main when needed, has an agent fix blocking Claude review findings and failing CI, merges it into main once ready');
    await expect(settingsWindow).toContainText('approves the next one only after a pass. Any doubt halts.');
    await expect(settingsWindow.getByRole('radiogroup', { name: 'Phases that already ran' })).toHaveCount(0);
    await expect(settingsWindow.getByRole('radiogroup', { name: 'Speed' }).getByRole('radio')).toHaveCount(3);
    await settingsWindow.getByRole('radio', { name: /^Quick/ }).check();
    expect(providers.merges).toHaveLength(0);
    await settingsWindow.getByRole('button', { name: 'Start auto deploy', exact: true }).click();
    await expect(settingsWindow).toBeHidden();
    await expect(page.locator('.view-header .pr-validation-speed')).toHaveValue('quick');

    await expect(status).toBeVisible();
    await expect(status.locator('.pr-auto-deploy-text')).toHaveText('Auto deploy · waiting for checks');
    await expect(status).toHaveAttribute('data-state', 'armed');
    await expect(status.locator('.pr-auto-deploy-toggle')).toHaveAttribute('aria-expanded', 'true');
    await expect(frame.getByRole('list', { name: 'Auto deploy actions' })).toBeVisible();
    // While armed: Auto deploy settings… beside Stop opens the same window with the speed and Save; the header shows the same value.
    await actions.pick('Auto deploy · on');
    const armedMenu = page.getByRole('menu', { name: 'Auto deploy', exact: true });
    await expect(armedMenu.getByRole('menuitem', { name: 'Stop auto deploy', exact: true })).toBeVisible();
    await armedMenu.getByRole('menuitem', { name: 'Auto deploy settings…', exact: true }).click();
    const settings = page.getByRole('dialog', { name: 'Auto deploy settings', exact: true });
    await expect(settings.getByRole('radio', { name: /^Quick/ })).toBeChecked();
    await settings.getByRole('radio', { name: /^Slow and critical/ }).check();
    await settings.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(settings).toBeHidden();
    await expect(page.locator('.view-header .pr-validation-speed')).toHaveValue('critical');
    expect((await service.control.read()).resources.find(resource => resource.id === 'pr-resource')?.data.validationSpeed).toBe('critical');

    await status.getByRole('button', { name: 'Stop auto deploy', exact: true }).click();
    await expect(status).toBeHidden();
    const record = await page.evaluate(() => window.craftingTable.runtimeRun({ action: 'github.rollout.autoDeploy' as 'agent.resume', nodeId: 'pr', arguments: { operation: 'status' } })) as { state: string };
    expect(record.state).toBe('stopped');

    await page.getByRole('button', { name: 'Back to project', exact: true }).click();
    await card.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Auto deploy', exact: true }).hover();
    const submenu = page.getByRole('menu', { name: 'Auto deploy', exact: true });
    await submenu.getByRole('menuitem', { name: 'Start auto deploy', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Auto deploy', exact: true })).toBeVisible();
    await expect(frame).toBeVisible();
    await page.keyboard.press('Escape');
    expect(providers.merges).toHaveLength(0); expect(providers.titles).toHaveLength(0);
  } finally { await app.close(); await service.close(); await rm(directory, { recursive: true, force: true }); }
});

test('Auto deploy on a draft: the settings window says it marks it ready, one ready write goes to GitHub, and the action list shows it', async () => {
  test.setTimeout(90_000);
  const providers = githubFixture();
  providers.pull = { ...providers.pull, draft: true };
  providers.mergeSettings = { ...providers.mergeSettings, review: 'APPROVED', rollup: 'PENDING' };
  const directory = await mkdtemp(join(tmpdir(), 'craft-pr-auto-deploy-draft-')), service = await startWorkspaceService(directory, undefined, undefined, providers);
  await service.control.dispatch({ commandId: 'add', expectedRevision: 0, actor: { kind: 'user', id: 'test' }, commands: [{ type: 'item.add', id: 'pr', resourceId: 'pr-resource', pluginId: 'github.pull-request', title: 'PR', position: { x: 0, y: 0 }, data: { owner: 'fixture', repo: 'billing', number: 42 } }] });
  await service.resources.poll();
  const app = await electron.launch({ args: ['.', ...scrollbarArgs], env: { ...process.env, ACT_TEST_DATA_DIR: directory } });
  try {
    const page = await app.firstWindow(), frame = page.locator('[data-expanded-item-id=pr]'), actions = prActions(page, frame);
    await page.locator('[data-item-id="pr"]').click();
    await actions.pick('Auto deploy…');
    const settingsWindow = page.getByRole('dialog', { name: 'Auto deploy', exact: true });
    await expect(settingsWindow).toContainText('Marks it ready for review, rebases it onto main when needed');
    await settingsWindow.getByRole('button', { name: 'Start auto deploy', exact: true }).click();

    const status = frame.locator('.pr-auto-deploy-status');
    await expect(status.locator('.pr-auto-deploy-text')).toHaveText('Auto deploy · waiting for checks', { timeout: 20_000 });
    expect(providers.drafts.map(entry => entry.draft)).toEqual([false]);
    await status.getByRole('button', { name: '2 actions of auto deploy', exact: true }).click();
    await expect(frame.locator('.pr-auto-deploy-actions .pr-auto-deploy-action-text')).toHaveText(['Armed by you', 'Marked ready for review']);
    expect(providers.merges).toHaveLength(0);
  } finally { await app.close(); await service.close(); await rm(directory, { recursive: true, force: true }); }
});
