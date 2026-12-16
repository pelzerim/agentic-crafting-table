import { test, expect, _electron as electron } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { startWorkspaceService } from '../../packages/workspace-service/server.ts';
import { rolloutFixture } from '../fixtures/rollout.ts';
import { scrollbarArgs } from './visual-fixture.ts';
import { openProjectPicker } from './project-picker.ts';
import { exitWithoutShutdown } from './exit-without-shutdown.ts';

test('Rollout imports a job URL, syncs map approval/failure/completion, renders all regions and retains observations after restart', async () => {
  test.setTimeout(60_000);
  const directory = await mkdtemp(join(tmpdir(), 'craft-rollout-view-')), providers = rolloutFixture();
  let service = await startWorkspaceService(directory, undefined, undefined, providers);
  let app = await electron.launch({ args: ['.', ...scrollbarArgs], env: { ...process.env, ACT_TEST_DATA_DIR: directory } });
  const tick = async () => { const db = new DatabaseSync(service.store.file); db.exec('UPDATE resource_cache SET checked_at=0'); db.close(); await service.resources.poll(); };
  try {
    let page = await app.firstWindow();
    await page.getByRole('button', { name: 'Create your first project' }).click();
    await page.getByLabel('Title', { exact: true }).fill('Billing release'); await page.getByRole('button', { name: 'Create project', exact: true }).click();
    await openProjectPicker(page, 'Billing release'); await page.getByRole('button', { name: 'From URL', exact: true }).click();
    await page.getByLabel('Item URL').fill('https://github.com/fixture/web/actions/runs/101/job/202');
    await page.getByRole('button', { name: 'Watch rollout', exact: true }).click();
    await expect(page.getByRole('form', { name: 'New item' })).toHaveCount(0);
    const node = (await service.control.read()).nodes.find(n => n.resourceId)!;
    const card = () => page.locator(`[data-item-id="${node.id}"]`);
    await expect(card().locator('[data-indicator="rollout-state"]')).toHaveAttribute('aria-label', 'Ongoing');
    await card().click();
    await expect(page.locator('.rollout-state')).toHaveText('Ongoing');
    await page.getByRole('button', { name: 'Show the jobs rail', exact: true }).click();
    await expect(page.getByRole('list', { name: 'Rollout jobs' }).getByRole('listitem')).toHaveCount(3);
    await expect(page.locator('.view-meta')).toContainText('pinned run'); await expect(page.locator('.rv-empty-hint')).toHaveText(/^(Click a job to filter|Ask an agent to validate)/);
    await expect(page.getByRole('link', { name: 'Open in GitHub', exact: true })).toHaveAttribute('href', 'https://github.com/fixture/web/actions/runs/101');
    await page.getByRole('button', { name: 'Back to project', exact: true }).click();
    providers.run.status = 'waiting'; providers.gates = [{ environment: { id: 1, name: 'production' }, wait_timer: 0, current_user_can_approve: true, reviewers: [{ type: 'Team' }] }];
    providers.jobs[1].status = 'waiting'; await tick();
    await expect(card().locator('[data-indicator="rollout-state"]')).toHaveAttribute('aria-label', 'Waiting approval');
    await expect(page.getByRole('button', { name: 'Needs me: 1', exact: true })).toBeVisible();
    const attention = await page.evaluate(() => { const probe = document.createElement('i'); probe.style.color = 'var(--act-attention)'; document.body.append(probe); const color = getComputedStyle(probe).color; probe.remove(); return color; });
    await expect(card().locator('[data-indicator="rollout-state"]'), 'a gate waiting for you takes the Needs me amber').toHaveCSS('color', attention);
    await expect(card()).toHaveScreenshot('rollout-approval-card.png');
    await card().click(); await expect(page.locator('.rv-gate .rv-name')).toHaveText('production · approval gate');
    // Viewing a rollout does not acknowledge it; only continuing or Mark as seen does.
    await expect(page.getByRole('button', { name: 'Needs me: 1', exact: true })).toBeVisible();
    await expect(page.locator('[data-expanded-item-id]:visible')).toHaveScreenshot('rollout-approval-detail.png', { mask: [page.locator('.view-freshness'), page.locator('.rv-time'), page.locator('.rv-rail-summary')] });
    const waitingJob = page.locator('.rv-job[data-state="waiting"]');
    await expect(waitingJob.getByRole('button', { name: 'Approve…', exact: true })).toBeVisible();
    await waitingJob.getByRole('button', { name: 'Approve…', exact: true }).click();
    await expect(page.getByRole('menu', { name: 'Approve deployment', exact: true }).getByRole('menuitem', { name: 'Don’t approve', exact: true })).toBeFocused();
    await page.keyboard.press('Escape');
    const eventTime = page.locator('.rv-event > .rv-time').first();
    expect(await eventTime.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
    await expect(eventTime).toHaveAttribute('title', /\d{4}/);
    // The gate row keeps its Approve; the status chip and timeline row jump to it.
    const approval = page.getByRole('menu', { name: 'Approve deployment', exact: true }), approve = page.locator('.rv-gate .rv-approve');
    await expect(page.locator('.rv-approve')).toHaveCount(2); await expect(approve).toHaveAttribute('data-irreversible', '');
    // A saved copy GitHub could not refresh keeps its approval; GitHub decides on confirm.
    providers.fail(500); await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect(page.locator('.view-freshness')).toHaveText(/^Saved copy · /, { timeout: 20_000 });
    await expect(page.locator('.rv-approve')).toHaveCount(2);
    await page.getByRole('button', { name: 'Actions', exact: true }).click();
    await expect(page.getByRole('menu', { name: 'Actions', exact: true }).getByRole('menuitem', { name: 'Approve', exact: true })).toBeEnabled();
    await page.keyboard.press('Escape'); providers.fail(200);
    await expect(page.locator('.rollout-state')).not.toHaveAttribute('aria-haspopup');
    await page.locator('.rollout-state').click(); await expect(approve).toBeFocused(); await expect(approval).toHaveCount(0);
    await page.locator('.rv-feed').getByRole('button', { name: 'Go to approval', exact: true }).click(); await expect(approve).toBeFocused(); await expect(approval).toHaveCount(0);
    // Approving asks twice with the safe choice focused, then continues the rollout.
    await approve.click();
    await expect(approval.locator('.resource-choice-prompt')).toHaveText('Approve production for run #28?');
    await expect(approval.getByRole('menuitem', { name: 'Don’t approve', exact: true })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(approval).toHaveCount(0); expect(providers.approvals).toHaveLength(0);
    await approve.click();
    await approval.getByRole('menuitem', { name: 'Confirm', exact: true }).click();
    await expect(approval.getByRole('group', { name: 'Confirm', exact: true })).toContainText('Approve production for run #28? This can’t be undone from here.');
    await expect(approval.getByRole('menuitem', { name: 'Back', exact: true })).toBeFocused();
    expect(providers.approvals).toHaveLength(0);
    await approval.getByRole('menuitem', { name: 'Confirm approval', exact: true }).click();
    await expect(page.locator('.rollout-state')).toHaveText('Ongoing', { timeout: 20_000 });
    await expect(page.locator('.rollout-state')).toBeDisabled();
    expect(providers.approvals).toEqual([{ path: '/repos/fixture/web/actions/runs/101/pending_deployments', environmentIds: [1] }]);
    await expect(page.getByRole('button', { name: 'Needs me: 1', exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Back to project', exact: true }).click();
    providers.run.status = 'completed'; providers.run.conclusion = 'failure'; providers.jobs[1] = { ...providers.jobs[1], status: 'completed', conclusion: 'failure' }; await tick();
    await expect(card().locator('[data-indicator="rollout-state"]')).toHaveAttribute('aria-label', 'Failed');
    await expect(page.getByRole('button', { name: 'Needs me: 1', exact: true })).toBeVisible();
    providers.run.run_attempt = 2; providers.run.conclusion = 'success'; providers.jobs = providers.jobs.map(j => ({ ...j, status: 'completed', conclusion: 'success' })); await tick();
    await expect(card().locator('[data-indicator="rollout-state"]')).toHaveAttribute('aria-label', 'Passed');
    await expect(page.locator('.act-toast')).toContainText('Web / Release');
    await card().click(); await expect(page.locator('.view-meta')).toContainText('attempt 2');
    // A passed rollout is Finished: listed in Needs me, not counted.
    await expect(page.getByRole('button', { name: 'Needs me', exact: true })).toHaveAttribute('title', 'Needs me · 1 finished (went well) · Right-click to hold open');
    await page.getByRole('button', { name: 'Needs me', exact: true }).click();
    await page.getByRole('button', { name: /^Dismiss .* from Needs me$/ }).click();
    await expect(page.getByRole('button', { name: 'Needs me', exact: true })).toHaveAttribute('title', 'Needs me · nothing needs me · Right-click to hold open');
    await page.getByRole('button', { name: 'Close needs me', exact: true }).click();
    providers.fail(401); await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect(page.locator('.rollout-error')).toContainText('Couldn’t refresh from GitHub.'); await expect(page.locator('.view-freshness')).toHaveText(/^Saved copy · /);
    await expect(page.locator('.rollout-state')).toHaveText('Passed');
    await exitWithoutShutdown(app); await service.close(); service = await startWorkspaceService(directory, undefined, undefined, providers);
    app = await electron.launch({ args: ['.', ...scrollbarArgs], env: { ...process.env, ACT_TEST_DATA_DIR: directory } }); page = await app.firstWindow();
    await card().click();
    await expect(page.locator('.rollout-state')).toHaveText('Passed');
    await expect(page.locator('.rollout-error')).toContainText('Couldn’t refresh from GitHub.'); await expect(page.locator('.view-freshness')).toHaveText(/^Saved copy · /);
    expect((await service.control.read()).resources).toHaveLength(1);
  } finally { await app.close(); await service.close(); await rm(directory, { recursive: true, force: true }); }
});

test('a rollout opened again shows what the app already has at once, while GitHub is still being read', async () => {
  test.setTimeout(60_000);
  const directory = await mkdtemp(join(tmpdir(), 'craft-rollout-reopen-')), providers = rolloutFixture();
  const service = await startWorkspaceService(directory, undefined, undefined, providers);
  const app = await electron.launch({ args: ['.', ...scrollbarArgs], env: { ...process.env, ACT_TEST_DATA_DIR: directory } });
  try {
    const page = await app.firstWindow();
    await page.getByRole('button', { name: 'Create your first project' }).click();
    await page.getByLabel('Title', { exact: true }).fill('Billing release'); await page.getByRole('button', { name: 'Create project', exact: true }).click();
    await openProjectPicker(page, 'Billing release'); await page.getByRole('button', { name: 'From URL', exact: true }).click();
    await page.getByLabel('Item URL').fill('https://github.com/fixture/web/actions/runs/101/job/202');
    await page.getByRole('button', { name: 'Watch rollout', exact: true }).click();
    const node = await expect.poll(async () => (await service.control.read()).nodes.find(n => n.resourceId)).toBeTruthy().then(async () => (await service.control.read()).nodes.find(n => n.resourceId)!);
    const card = page.locator(`[data-item-id="${node.id}"]`);
    await expect(card.locator('[data-indicator="rollout-state"]')).toHaveAttribute('aria-label', 'Ongoing');
    // The saved copy is older than a minute and GitHub does not answer: the first open after a restart, or a slow network.
    const db = new DatabaseSync(service.store.file); db.exec('UPDATE resource_cache SET checked_at=0'); db.close();
    const release = providers.hold();
    try {
      await card.click();
      await expect(page.locator('.rollout-state')).toHaveText('Ongoing', { timeout: 2000 });
      await page.getByRole('button', { name: 'Show the jobs rail', exact: true }).click();
      await expect(page.getByRole('list', { name: 'Rollout jobs' }).getByRole('listitem')).toHaveCount(3, { timeout: 2000 });
    } finally { release(); }
    await expect(page.locator('.rollout-state')).toHaveText('Ongoing');
  } finally { await exitWithoutShutdown(app); await service.close(); await rm(directory, { recursive: true, force: true }); }
});

test('right-click Approve > Confirm approves the confirmed gates without opening the rollout', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-rollout-menu-')), providers = rolloutFixture();
  providers.run.status = 'waiting'; providers.jobs[1].status = 'waiting';
  providers.gates = [{ environment: { id: 1, name: 'production' }, wait_timer: 0, current_user_can_approve: true, reviewers: [{ type: 'Team' }] }];
  const service = await startWorkspaceService(directory, undefined, undefined, providers);
  const app = await electron.launch({ args: ['.', ...scrollbarArgs], env: { ...process.env, ACT_TEST_DATA_DIR: directory } });
  try {
    await service.control.dispatch({ commandId: 'add', expectedRevision: 0, actor: { kind: 'user', id: 'test' }, commands: [{ type: 'item.add', id: 'rollout', resourceId: 'rollout-resource', pluginId: 'github.rollout', title: 'Rollout', position: { x: 0, y: 0 }, data: { owner: 'fixture', repo: 'web', runId: 101 } }] });
    await service.resources.poll();
    const page = await app.firstWindow(), card = page.locator('[data-item-id="rollout"]');
    await expect(card.locator('[data-indicator="rollout-state"]')).toHaveAttribute('aria-label', 'Waiting approval');
    await card.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Approve…', exact: true }).hover();
    const submenu = page.getByRole('menu', { name: 'Approve…', exact: true });
    await expect(submenu.getByRole('menuitem', { name: 'Approve production for run #28?', exact: true })).toBeDisabled();
    await expect(submenu.getByRole('menuitem').first()).toHaveText('Don’t approve');
    await submenu.getByRole('menuitem', { name: 'Confirm', exact: true }).click();
    const confirm = submenu.getByRole('group', { name: 'Confirm', exact: true });
    await expect(confirm).toContainText('Approve production for run #28? This can’t be undone from here.');
    expect(providers.approvals).toHaveLength(0);
    await confirm.getByRole('menuitem', { name: 'Confirm', exact: true }).click();
    await expect(card.locator('[data-indicator="rollout-state"]')).toHaveAttribute('aria-label', 'Ongoing', { timeout: 20_000 });
    expect(providers.approvals).toHaveLength(1);
    providers.run.status = 'waiting'; providers.gates = [{ environment: { id: 2, name: 'production-b' }, wait_timer: 0, current_user_can_approve: false, reviewers: [{ type: 'Team' }] }];
    await card.click({ button: 'right' }); await page.getByRole('menuitem', { name: 'Approve…', exact: true }).hover();
    await expect(submenu.getByRole('menuitem', { name: 'Nothing in this rollout is waiting for your approval.', exact: true })).toBeDisabled();
    expect(providers.approvals).toHaveLength(1);
  } finally { await app.close(); await service.close(); await rm(directory, { recursive: true, force: true }); }
});

test('a queued rollout shows the runs ahead of it as a ladder, labels its card and keeps what it waited behind on the timeline', async () => {
  test.setTimeout(60_000);
  const directory = await mkdtemp(join(tmpdir(), 'craft-rollout-queue-')), providers = rolloutFixture(), ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
  const other = (id: number, status: string, created: number, sha: string) => ({ ...providers.run, id, run_number: id - 70, display_title: `Run ${id}`, status, head_sha: sha.repeat(40), created_at: ago(created), run_started_at: ago(created), updated_at: ago(created), actor: { login: `pusher${id}` } });
  providers.run = { ...providers.run, status: 'queued', created_at: ago(6), run_started_at: ago(6) }; providers.jobs = [];
  providers.queue.runs = [other(99, 'in_progress', 20, 'b'), other(100, 'queued', 11, 'c')];
  providers.queue.jobs[99] = Array.from({ length: 8 }, (_, i) => ({ id: 900 + i, run_id: 99, name: `deploy-shard-${i}`, status: i < 5 ? 'completed' : i === 5 ? 'in_progress' : 'queued', conclusion: i < 5 ? 'success' : null, started_at: i <= 5 ? ago(13) : null, completed_at: i < 5 ? ago(12) : null }));
  const pull = (number: number, title: string, merged: number) => [{ number, title, html_url: `https://github.com/fixture/web/pull/${number}`, merged_at: ago(merged), user: { login: 'author' } }];
  providers.queue.pulls = { ['b'.repeat(40)]: pull(21, 'Round invoice totals', 18), ['c'.repeat(40)]: pull(23, 'Add thumbnail health check', 11), ['a'.repeat(40)]: pull(24, 'Detect rollouts on merged PRs', 6) };
  providers.queue.merged = { 21: { merged_by: { login: 'octo-a' } }, 23: { merged_by: { login: 'octo-b' } }, 24: { merged_by: { login: 'fixture-user' } } };
  providers.queue.successes = [20, 24, 22, 30, 21].map((length, i) => ({ ...other(80 + i, 'completed', 60 + length, 'e'), conclusion: 'success', updated_at: ago(60) }));
  const service = await startWorkspaceService(directory, undefined, undefined, providers);
  const app = await electron.launch({ args: ['.', ...scrollbarArgs], env: { ...process.env, ACT_TEST_DATA_DIR: directory } });
  const tick = async () => { const db = new DatabaseSync(service.store.file); db.exec('UPDATE resource_cache SET checked_at=0'); db.close(); await service.resources.poll(); };
  try {
    await service.control.dispatch({ commandId: 'add', expectedRevision: 0, actor: { kind: 'user', id: 'test' }, commands: [{ type: 'item.add', id: 'rollout', resourceId: 'rollout-resource', pluginId: 'github.rollout', title: 'Rollout', position: { x: 0, y: 0 }, data: { owner: 'fixture', repo: 'web', runId: 101 } }] });
    await service.resources.poll();
    const page = await app.firstWindow(), card = page.locator('[data-item-id="rollout"]');
    await expect(card.locator('[data-indicator="rollout-state"]')).toHaveAttribute('aria-label', 'Queued · 2 ahead · next: octo-a #21');
    await expect(card.locator('.attention-indicator')).toHaveCount(0);
    await card.click();
    const ladder = page.getByRole('region', { name: 'Rollout queue', exact: true }), rungs = ladder.getByRole('listitem');
    await expect(ladder.getByRole('heading', { name: '2 rollouts ahead of you' })).toBeVisible();
    await expect(ladder.locator('.rv-queue-sub')).toHaveText(/^Same workflow on main · you start in ~\d+ min$/);
    await expect(rungs).toHaveCount(3);
    await expect(rungs.nth(0)).toContainText('Round invoice totals #21'); await expect(rungs.nth(0)).toContainText('merged by octo-a');
    await expect(rungs.nth(0)).toContainText('Running · 5/8 jobs · deploy-shard-5');
    await expect(rungs.nth(0).getByRole('link', { name: 'Open run', exact: true })).toHaveAttribute('href', 'https://github.com/fixture/web/actions/runs/99');
    await expect(rungs.nth(1)).toContainText('merged by octo-b');
    await expect(rungs.nth(1).getByRole('link', { name: 'Open PR', exact: true })).toHaveAttribute('href', 'https://github.com/fixture/web/pull/23');
    await expect(rungs.nth(2)).toHaveAttribute('data-state', 'you'); await expect(rungs.nth(2)).toContainText('Detect rollouts on merged PRs #24');
    await expect(page.getByRole('list', { name: 'Rollout jobs' })).toBeHidden();
    await expect(ladder.locator('.rv-queue-hint')).toContainText('once your run starts this becomes the timeline');
    await expect(page.locator('[data-expanded-item-id]:visible')).toHaveScreenshot('rollout-queue-ladder.png', { mask: [page.locator('.view-freshness')] });
    providers.queue.runs[0] = { ...providers.queue.runs[0], status: 'waiting', updated_at: ago(41) };
    providers.queue.gates[99] = [{ environment: { id: 1, name: 'production' }, wait_timer: 0, current_user_can_approve: false, reviewers: [{ type: 'Team' }] }];
    await tick(); await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect(page.locator('.rollout-state')).toHaveText('Queued · blocker stuck');
    await expect(rungs.nth(0)).toHaveAttribute('data-state', 'stuck'); await expect(rungs.nth(0)).toContainText('Waiting approval for production · 41 min');
    await expect(ladder.locator('.rv-queue-sub')).toHaveText('#21 is waiting for approval and holding the queue');
    await expect(ladder).toHaveScreenshot('rollout-queue-stuck.png');
    expect((await service.control.read()).nodes.find(node => node.id === 'rollout')?.attention).toBe('none');
    await page.getByRole('button', { name: 'Back to project', exact: true }).click();
    await expect(card.locator('.attention-indicator')).toHaveCount(0);
    await expect(card.locator('[data-indicator="rollout-state"]')).toHaveAttribute('aria-label', 'Queued · behind stuck #21 (octo-a)');
    providers.queue.runs = []; providers.run = { ...providers.run, status: 'in_progress' };
    providers.jobs = [{ id: 201, run_id: 101, name: 'deploy-staging / region-a', status: 'in_progress', conclusion: null, started_at: new Date().toISOString() }]; await tick();
    await card.click();
    await expect(ladder).toBeHidden();
    await expect(page.getByRole('list', { name: 'Rollout timeline' })).toContainText(/Queued behind #21 \(octo-a\), #23 \(octo-b\) · started after waiting \d+ min/);
  } finally { await app.close(); await service.close(); await rm(directory, { recursive: true, force: true }); }
});
