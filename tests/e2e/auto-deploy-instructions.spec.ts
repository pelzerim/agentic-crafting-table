import { test, expect, _electron as electron } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startWorkspaceService } from '../../packages/workspace-service/server.ts';
import { githubFixture } from '../fixtures/github.ts';
import { rolloutFixture } from '../fixtures/rollout.ts';
import { scrollbarArgs } from './visual-fixture.ts';
import { prActions } from './pr-actions.ts';
import { rolloutHarness } from './rollout-harness.ts';
import { discoveredLinkId } from '../../packages/workspace-service/resources.ts';
import { rolloutDiscoveryKey } from '../../packages/provider-runtime/github-status.ts';

test('Tell every validation: under Speed in both forms of the Auto deploy settings window, saved with Start and with Save, its count near the limit', async () => {
  test.setTimeout(90_000);
  const providers = githubFixture();
  providers.mergeSettings = { ...providers.mergeSettings, review: 'APPROVED', rollup: 'PENDING' };
  const directory = await mkdtemp(join(tmpdir(), 'craft-auto-deploy-instructions-')), service = await startWorkspaceService(directory, undefined, undefined, providers);
  await service.control.dispatch({ commandId: 'add', expectedRevision: 0, actor: { kind: 'user', id: 'test' }, commands: [{ type: 'item.add', id: 'pr', resourceId: 'pr-resource', pluginId: 'github.pull-request', title: 'PR', position: { x: 0, y: 0 }, data: { owner: 'fixture', repo: 'billing', number: 42 } }] });
  await service.resources.poll();
  const app = await electron.launch({ args: ['.', ...scrollbarArgs], env: { ...process.env, ACT_TEST_DATA_DIR: directory } });
  const stored = async () => (await service.control.read()).resources.find(resource => resource.id === 'pr-resource')?.data.validationInstructions;
  try {
    const page = await app.firstWindow(), frame = page.locator('[data-expanded-item-id=pr]'), actions = prActions(page, frame);
    await page.locator('[data-item-id="pr"]').click();
    await expect(page.locator('.view-header .view-chip')).toHaveText('Open');

    await actions.pick('Auto deploy…');
    const start = page.getByRole('dialog', { name: 'Auto deploy', exact: true });
    const field = start.getByRole('textbox', { name: 'Tell every validation', exact: true });
    await expect(field).toBeVisible();
    await expect(field).toHaveValue('');
    await expect(field).toHaveAttribute('maxlength', '2000');
    await expect(field).toHaveAccessibleDescription(`Added to every validation of this pull request's rollouts as information from you. It never changes what counts as a pass.`);
    const speedBox = (await start.getByRole('radiogroup', { name: 'Speed' }).boundingBox())!, fieldBox = (await field.boundingBox())!;
    expect(fieldBox.y).toBeGreaterThan(speedBox.y + speedBox.height - 1);
    const count = start.locator('.auto-deploy-settings-count');
    await expect(count).toBeHidden();
    await field.fill('x'.repeat(1850));
    await expect(count).toHaveText('1,850 / 2,000');
    await field.fill('  Check the EU region first.\nThe queue may lag for 5 minutes.  ');
    await expect(count).toBeHidden();
    // Tab reaches the field from the speed and leaves it for the buttons.
    await start.getByRole('radio', { name: /^Normal/ }).focus();
    await page.keyboard.press('Tab');
    await expect(field).toBeFocused();
    await start.getByRole('button', { name: 'Start auto deploy', exact: true }).click();
    await expect(start).toBeHidden();
    expect(await stored()).toBe('Check the EU region first.\nThe queue may lag for 5 minutes.');

    await actions.pick('Auto deploy · on');
    await page.getByRole('menu', { name: 'Auto deploy', exact: true }).getByRole('menuitem', { name: 'Auto deploy settings…', exact: true }).click();
    const settings = page.getByRole('dialog', { name: 'Auto deploy settings', exact: true });
    const saved = settings.getByRole('textbox', { name: 'Tell every validation', exact: true });
    await expect(saved).toHaveValue('Check the EU region first.\nThe queue may lag for 5 minutes.');
    await saved.fill('Check the US region first.');
    await settings.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(settings).toBeHidden();
    expect(await stored()).toBe('Check the US region first.');
    await expect(frame.locator('.view-header .pr-validation-speed')).toHaveValue('normal');

    await actions.pick('Auto deploy · on');
    await page.getByRole('menu', { name: 'Auto deploy', exact: true }).getByRole('menuitem', { name: 'Auto deploy settings…', exact: true }).click();
    await settings.getByRole('textbox', { name: 'Tell every validation', exact: true }).fill('');
    await settings.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(settings).toBeHidden();
    expect(await stored()).toBeUndefined();
  } finally {
    await app.close();
    await service.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('a validation is told the pull request\'s text and says so where validations are listed, the full text in its tooltip', async () => {
  test.setTimeout(120_000);
  const h = await rolloutHarness(rolloutFixture(), ['claude'], agent => [
    { type: 'item.add', id: 'rollout', resourceId: 'rollout-r', pluginId: 'github.rollout', title: 'Rollout', projectId: 'project', position: { x: 260, y: 200 }, data: { owner: 'fixture', repo: 'web', runId: 101 } },
    { type: 'item.add', id: 'pr', resourceId: 'pr-r', pluginId: 'github.pull-request', title: 'Ship the reading list', projectId: 'project', position: { x: 260, y: 420 },
      data: { owner: 'fixture', repo: 'web', number: 42, autoValidate: false, validationInstructions: 'Check the EU region first.' } },
    { type: 'link.save', link: { id: discoveredLinkId('pr-r', rolloutDiscoveryKey(101)), sourceId: 'pr', targetId: 'rollout', kind: 'reference', label: '' } },
    agent('claude', 'Claude · validator', 60),
    { type: 'link.save', link: { id: 'rollout-claude', sourceId: 'rollout', targetId: 'claude', kind: 'context', label: '' } },
  ]);
  try {
    const { page } = h, card = page.locator('.rollout-detail .rv-card[aria-label^="V1 · "]');
    await page.locator('[data-item-id="rollout"]').click();
    await page.evaluate(() => window.craftingTable.runtimeRun({ action: 'rollout.validation' as 'agent.resume', nodeId: 'rollout', arguments: { operation: 'trigger', sourceResourceId: 'rollout-r', value: 'claude', requestId: crypto.randomUUID() } }));
    await expect.poll(() => h.output('claude'), { timeout: 15_000 }).toContain('validationId "V1"');
    // The scripted agent echoes each line it received after RECEIVED:.
    const asked = await h.output('claude');
    expect(asked).toContain(`RECEIVED:Additional information from the person for this rollout's validations.`);
    expect(asked).toContain('RECEIVED:From pull request #42:');
    expect(asked).toContain('RECEIVED:> Check the EU region first.');
    const tag = card.locator('.rv-card-head .rv-tag', { hasText: 'with instructions' });
    await expect(tag).toBeVisible();
    await expect(tag).toHaveAttribute('title', 'Told by the person:\n#42: Check the EU region first.');
  } finally { await h.close(); }
});
