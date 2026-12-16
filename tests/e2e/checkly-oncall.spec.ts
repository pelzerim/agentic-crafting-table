import { openProjectPicker } from './project-picker.ts';
import { test, expect, _electron as electron } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import electronPath from 'electron';
import { startWorkspaceService } from '../../packages/workspace-service/server.ts';
import { connectSupervisor } from '../../packages/session-runtime/client.ts';
import { scriptedClaude } from './rollout-harness.ts';
import { ACME, CHECKOUT, INCIDENT, burstGroup, oncallProviders } from '../fixtures/checkly-oncall.ts';
import { writeFile } from 'node:fs/promises';
import { exitWithoutShutdown } from './exit-without-shutdown.ts';
import { resize } from './visual-fixture.ts';

test('the On-call item places alert and incident cards, tells their state, opens three views, and the person acknowledges and resolves', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-oncall-')), providers = oncallProviders();
  const service = await startWorkspaceService(directory, undefined, undefined, providers);
  const app = await electron.launch({ args: ['.', '--force-device-scale-factor=1'], env: { ...process.env, ACT_TEST_DATA_DIR: directory, TZ: 'UTC' } });
  try {
    const page = await app.firstWindow(); await resize(app, page, 1440, 900); await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.getByRole('button', { name: 'Create your first project' }).click(); await page.getByLabel('Title', { exact: true }).fill('Ops'); await page.getByRole('button', { name: 'Create project', exact: true }).click();
    await openProjectPicker(page, 'Ops');
    const form = page.getByRole('form', { name: 'New item' });
    await form.getByRole('button', { name: 'All', exact: true }).click();
    await form.getByRole('button', { name: 'On-call', exact: true }).click();
    await expect(form.getByLabel('Account', { exact: true }).locator('option:checked')).toHaveText('Acme');
    await form.getByRole('button', { name: 'Add On-call', exact: true }).click();

    const read = async () => (await page.evaluate(() => window.craftingTable.workspaceRead())).state;
    const titled = async (title: string) => (await read()).nodes.find(node => node.title === title);
    const nodeOf = async (groupId: string) => { const state = await read(), resource = state.resources.find(entry => entry.data.groupId === groupId)!; return state.nodes.find(node => node.resourceId === resource.id)!; };
    const shift = page.getByRole('article', { name: 'On-call · Acme', exact: true });
    await expect(shift).toBeVisible();
    await expect.poll(async () => (await titled('On-call · Acme'))?.summary).toMatch(/^On call until .* · Platform primary$/);
    expect((await titled('On-call · Acme'))?.indicators?.map(cue => cue.label)).toEqual(['1 firing', '1 acknowledged', '1 incident', 'Database: nobody on call']);
    await expect(shift).toHaveAttribute('data-fill', 'info');
    await expect(shift.locator('svg.pixel-icon[data-icon="raccoon-mask"]')).toBeVisible();
    await expect(shift).toContainText('1 firing');

    const checkout = page.getByRole('article', { name: 'Checkout API latency above 2 s', exact: true }), disk = page.getByRole('article', { name: 'Disk usage above 85 % on db-2', exact: true });
    const queue = page.getByRole('article', { name: 'Queue backlog growing', exact: true }), incident = page.getByRole('article', { name: 'INC-12 Checkout degraded', exact: true });
    for (const card of [checkout, disk, queue, incident]) await expect(card).toBeVisible({ timeout: 15_000 });
    await expect(checkout).toHaveAttribute('data-fill', 'error'); await expect(checkout).toContainText('P1');
    await expect(disk).toHaveAttribute('data-fill', 'info'); await expect(queue).toHaveAttribute('data-fill', 'info'); await expect(incident).toHaveAttribute('data-fill', 'info');
    await expect.poll(async () => (await titled('Checkout API latency above 2 s'))?.summary).toMatch(/^Firing since \d\d:\d\d · Checkout API$/);
    expect((await titled('Checkout API latency above 2 s'))?.indicators?.map(cue => cue.label)).toEqual(['P1', 'INC-12', '2 alerts']);
    await expect.poll(async () => (await titled('Disk usage above 85 % on db-2'))?.summary).toMatch(/^Acknowledged \d\d:\d\d · Webhook$/);
    await expect.poll(async () => (await titled('Queue backlog growing'))?.summary).toMatch(/^Snoozed until .* · Queue worker \+1$/);
    await expect.poll(async () => (await titled('INC-12 Checkout degraded'))?.summary).toBe('Investigating · Major · lead Mira Okafor');
    await expect(shift.locator('.card-summary')).toHaveText(/^On call until .* · Platform primary$/);
    await expect(checkout.locator('.card-summary')).toHaveText(/^Firing since \d\d:\d\d · Checkout API$/);
    await expect(incident.locator('.card-summary')).toHaveText('Investigating · Major · lead Mira Okafor');
    for (const card of [shift, checkout, disk, queue, incident]) {
      const parts = await card.evaluate(element => ['.card-label strong', '.card-summary', '.item-indicators'].map(selector => { const box = element.querySelector(selector)!.getBoundingClientRect(); return { top: box.top, bottom: box.bottom, height: box.height }; }));
      const face = (await card.boundingBox())!;
      for (const [index, part] of parts.entries()) {
        expect(part.height, `part ${index} is drawn`).toBeGreaterThan(8);
        if (index) expect(part.top, `part ${index} starts below the one above it`).toBeGreaterThanOrEqual(parts[index - 1].bottom - 0.5);
      }
      expect(parts.at(-1)!.bottom, 'the cues fit on the card').toBeLessThanOrEqual(face.y + face.height);
    }
    const column = await Promise.all([checkout, disk, queue].map(async card => (await card.boundingBox())!));
    for (let index = 1; index < column.length; index++) {
      const above = column[index - 1], gap = column[index].y - (above.y + above.height);
      expect(column[index].x, 'one column').toBeCloseTo(above.x, 0);
      expect(gap, `alert card ${index} sits right under the one above`).toBeGreaterThan(0);
      expect(gap, `alert card ${index} sits right under the one above`).toBeLessThan(above.height / 2);
    }
    const state = await read(), shiftNode = state.nodes.find(node => node.title === 'On-call · Acme')!;
    for (const title of ['Checkout API latency above 2 s', 'INC-12 Checkout degraded']) {
      const card = state.nodes.find(node => node.title === title)!;
      expect(state.links.some(link => link.sourceId === shiftNode.id && link.targetId === card.id), title).toBe(true);
    }

    await expect.poll(async () => (await nodeOf(CHECKOUT)).attentionSources?.['provider:checkly-oncall.alert']).toBe('input');
    await expect(checkout.locator('.card-reason')).toContainText('P1 alert firing');
    await expect(checkout.locator('.card-summary'), 'a Needs me reason does not hide the state').toHaveText(/^Firing since \d\d:\d\d · Checkout API$/);
    const events = async () => (await read()).nodes.filter(node => node.attentionSources?.['provider:checkly-oncall.alert']).length;
    expect(await events()).toBe(1);

    await shift.click();
    const view = page.locator('.item-view:visible');
    for (const heading of ['You', 'Open alerts', 'Open incidents', 'On call now', 'Your next shifts']) await expect(view.getByRole('heading', { name: heading, exact: true })).toBeVisible();
    await expect(view).toContainText('Nobody on call');
    await expect(view.getByRole('region', { name: 'Your next shifts' })).toContainText('Platform primary');
    const baselines = await view.locator('.oncall-row').evaluateAll(rows => rows.flatMap(row => {
      const parts = [...row.querySelectorAll(':scope > .oncall-lead, :scope > .oncall-row-title, :scope > .oncall-row-line, .oncall-row-text > *')];
      if (parts.length < 2) return [];
      const first = parts[0].getBoundingClientRect().top;
      const marks = parts.filter(part => Math.abs(part.getBoundingClientRect().top - first) < 12).map(part => {
        const mark = document.createElement('span'); mark.style.display = 'inline-block'; part.append(mark);
        const at = mark.getBoundingClientRect().bottom; mark.remove(); return at;
      });
      return [Math.max(...marks) - Math.min(...marks)];
    }));
    expect(baselines.length, 'rows with a title and a small line').toBeGreaterThan(0);
    for (const spread of baselines) expect(spread, 'the small text stands on the title\'s baseline').toBeLessThan(1);
    await view.getByRole('button', { name: 'Open: Checkout API latency above 2 s', exact: true }).click();
    await expect(view.locator('.view-chip')).toHaveText('Firing');
    await expect(view.getByRole('region', { name: 'Alerts in this group' })).toContainText('Checkout API p95 above 2 s');
    await expect(view.getByRole('region', { name: 'Timeline' })).toContainText('Runbook linked · Jonas Weller');
    await expect(view.getByRole('region', { name: 'Incident' })).toContainText('INC-12');
    await expect(view.locator('.oncall-action[data-irreversible]')).toHaveText(['Escalate now…', 'Resolve…']);
    await expect(view.locator('.oncall-action[data-primary]')).toHaveText('Acknowledge');
    const acknowledge = view.locator('.card-heading').getByRole('button', { name: 'Acknowledge', exact: true });
    await expect(acknowledge).toBeVisible(); await expect(view.locator('.card-heading').getByRole('button', { name: 'Snooze…', exact: true })).toBeVisible();
    const glyph = (await view.locator('.card-heading > .item-glyph').boundingBox())!, heading = (await view.locator('.card-heading .frame-title strong').boundingBox())!;
    expect(heading.x - (glyph.x + glyph.width), 'the title sits next to the icon').toBeLessThan(24);
    const act = async (name: string) => {
      const button = view.locator('.card-heading .oncall-action:not([data-view-overflow])', { hasText: name });
      if (await button.isVisible()) { await button.click(); return; }
      await view.getByRole('button', { name: 'More actions', exact: true }).click(); await page.getByRole('menuitem', { name, exact: true }).click();
    };

    await acknowledge.click();
    await expect(checkout).toHaveAttribute('data-fill', 'info');
    await expect.poll(async () => (await titled('Checkout API latency above 2 s'))?.summary).toMatch(/^Acknowledged \d\d:\d\d/);
    await expect.poll(() => providers.calls.filter(call => call.method === 'POST').map(call => call.path)).toEqual([`/v1/alert-groups/${CHECKOUT}/acknowledge`]);
    await expect.poll(async () => (await nodeOf(CHECKOUT)).attentionSources?.['provider:checkly-oncall.alert']).toBeUndefined();
    expect(await events()).toBe(0);

    await act('Resolve…');
    const confirm = page.getByRole('menu', { name: 'Resolve…', exact: true });
    await expect(confirm).toContainText('Resolve this alert group? It closes every alert still firing in it.');
    await expect(confirm.getByRole('menuitem')).toHaveText(['Keep open', 'Resolve']);
    expect(providers.calls.filter(call => call.path.endsWith('/resolve'))).toEqual([]);
    await confirm.getByRole('menuitem', { name: 'Resolve', exact: true }).click();
    await expect.poll(async () => (await titled('Checkout API latency above 2 s'))?.summary).toMatch(/^Resolved \d\d:\d\d/);
    await expect.poll(() => providers.calls.filter(call => call.method === 'POST').map(call => call.path)).toEqual([`/v1/alert-groups/${CHECKOUT}/acknowledge`, `/v1/alert-groups/${CHECKOUT}/resolve`]);
    await expect.poll(async () => (await titled('Checkout API latency above 2 s'))?.cardFill).toBeUndefined();
    await expect(checkout).toHaveAttribute('data-completed', 'true'); await expect(checkout).not.toHaveAttribute('data-fill');

    const title = (await view.getByRole('region', { name: 'Incident' }).getByText('Checkout degraded', { exact: true }).boundingBox())!;
    await page.mouse.click(title.x + 8, title.y + title.height / 2);
    await expect(view.locator('.view-chip')).toHaveText('Investigating');
    await expect(view.getByRole('region', { name: 'Updates' })).toContainText('Looking at the payment gateway.');
    await expect(view.getByRole('region', { name: 'Responders' })).toContainText(/Jonas Weller\s*Communications/);
    await expect(view.getByRole('link', { name: 'Slack #inc-12-checkout', exact: true })).toHaveAttribute('href', 'https://acme.slack.example/archives/C0FIXTURE');
    await expect(view).toContainText('Status page incident: Slow checkout');

    await page.getByRole('button', { name: 'Back to project', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Settings' }), alertsOnMap = dialog.getByRole('combobox', { name: 'Alerts on the map', exact: true });
    const onCallSettings = async () => {
      await page.getByRole('button', { name: 'Settings', exact: true }).click();
      await dialog.getByRole('treeitem', { name: 'Items', exact: true }).locator(':scope > .settings-tree-row').click();
      await dialog.getByRole('treeitem', { name: 'On-call', exact: true }).click();
    };
    await onCallSettings();
    await expect(alertsOnMap).toHaveValue('paging');
    await expect(alertsOnMap.locator('option')).toHaveText(['That page me', 'Every open alert', 'None, list only']);
    await alertsOnMap.selectOption('none');
    await dialog.getByRole('button', { name: 'Save settings', exact: true }).click(); await expect(dialog).toHaveCount(0);
    await onCallSettings();
    await expect(alertsOnMap, 'the choice is kept after reopening').toHaveValue('none');
    await dialog.getByRole('button', { name: 'Close settings', exact: true }).click(); await expect(dialog).toHaveCount(0);
  } finally { await exitWithoutShutdown(app); await service.close(); await rm(directory, { recursive: true, force: true }); }
});

test('an alert that pages me is investigated by a hidden agent: findings with a fix PR, a flaky verdict that keeps asking, and Investigate again', async () => {
  test.setTimeout(150_000);
  const directory = await mkdtemp(join(tmpdir(), 'craft-oncall-investigation-')), providers = oncallProviders(), restoreClaude = await scriptedClaude(directory);
  execFileSync('git', ['init', '-q', directory]); execFileSync('git', ['-C', directory, 'remote', 'add', 'origin', 'https://github.com/acme/shop.git']);
  const runtime = { directory: join(directory, 'runtime'), executable: electronPath as unknown as string, entrypoint: resolve('dist/session-supervisor.cjs'), electronRuntime: true };
  const service = await startWorkspaceService(directory, undefined, runtime, providers);
  const settings = service.store.readSettings();
  service.store.writeSettings({ expectedRevision: settings.revision, value: { ...settings.value, plugins: { ...settings.value.plugins, 'checkly-oncall': { investigationDirectory: directory } } } });
  const app = await electron.launch({ args: ['.', '--force-device-scale-factor=1'], env: { ...process.env, ACT_TEST_DATA_DIR: directory, TZ: 'UTC' } });
  try {
    const page = await app.firstWindow(); await resize(app, page, 1440, 900); await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.getByRole('button', { name: 'Create your first project' }).click(); await page.getByLabel('Title', { exact: true }).fill('Ops'); await page.getByRole('button', { name: 'Create project', exact: true }).click();
    await openProjectPicker(page, 'Ops');
    const form = page.getByRole('form', { name: 'New item' });
    await form.getByRole('button', { name: 'All', exact: true }).click();
    await form.getByRole('button', { name: 'On-call', exact: true }).click();
    await form.getByRole('button', { name: 'Add On-call', exact: true }).click();
    const read = async () => (await page.evaluate(() => window.craftingTable.workspaceRead())).state;
    const nodeOf = async (groupId: string) => { const state = await read(), resource = state.resources.find(entry => entry.data.groupId === groupId)!; return state.nodes.find(node => node.resourceId === resource.id)!; };
    const cues = async () => (await nodeOf(CHECKOUT)).indicators?.map(cue => cue.label);
    const checkout = page.getByRole('article', { name: 'Checkout API latency above 2 s', exact: true });
    await expect(checkout).toBeVisible({ timeout: 15_000 });

    await expect.poll(cues, { timeout: 45_000 }).toEqual(['P1', 'Cause found', 'Fix PR', 'INC-12']);
    const alertId = (await nodeOf(CHECKOUT)).id, agents = (await read()).nodes.filter(node => node.hiddenAt && node.hiddenFor === alertId);
    expect(agents.map(node => node.hideLabel), 'one hidden agent, off the map').toEqual(['Investigating Checkout API latency above 2 s']);
    await expect(page.getByRole('article', { name: /^Investigating / })).toHaveCount(0);
    await expect(checkout.locator('.card-reason')).toContainText('P1 firing · fix PR ready');
    expect((await nodeOf(CHECKOUT)).attentionSources?.['provider:checkly-oncall.alert'], 'the findings do not stop it asking').toBe('input');
    const face = (await checkout.boundingBox())!, row = (await checkout.locator('.item-indicators').boundingBox())!;
    expect(row.y + row.height, 'the cue row fits on the card').toBeLessThanOrEqual(face.y + face.height);
    expect(providers.calls.filter(call => call.method !== 'GET'), 'the investigation changed nothing at Checkly').toEqual([]);

    await checkout.dblclick();
    const view = page.locator('.item-view:visible'), panel = view.getByRole('region', { name: 'Investigation', exact: true });
    await expect(panel.locator('.oncall-verdict')).toHaveText('Cause found');
    await expect(panel).toContainText('high confidence · Claude');
    await expect(panel).toContainText('The payment gateway answered slowly after the 11:40 deploy of acme/shop');
    await expect(panel.getByRole('link', { name: 'acme/shop#812', exact: true })).toHaveAttribute('href', 'https://github.com/acme/shop/pull/812');
    await expect(panel).toContainText('Threshold, hold time and priority fit');
    await expect(panel.locator('.oncall-history-bar')).toHaveCount(30);
    await expect(panel).toContainText('It could not acknowledge, snooze, escalate or resolve anything');
    const top = await view.locator('.oncall-section').first().getAttribute('aria-label');
    expect(top, 'the panel comes first').toBe('Investigation');

    await panel.getByRole('button', { name: 'Investigate again', exact: true }).click();
    await expect(panel.locator('.oncall-verdict').first()).toHaveText(/Waiting to investigate|Investigating|Likely flaky/);
    await expect.poll(cues, { timeout: 45_000 }).toEqual(['P1', 'Likely flaky', 'INC-12', '2 alerts']);
    await view.getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect(panel.locator('.oncall-verdict')).toHaveText('Likely flaky');
    await expect(panel).toContainText('A flaky verdict does not quiet the alert.');
    await expect(panel.locator('.oncall-settings')).toContainText('Hold time');
    expect((await nodeOf(CHECKOUT)).attentionSources?.['provider:checkly-oncall.alert'], 'a flaky verdict keeps it asking').toBe('input');
    await expect(checkout.locator('.card-reason')).toContainText('P1 alert firing');
    expect((await read()).nodes.filter(node => node.hiddenAt && node.hideLabel?.startsWith('Investigating ')).length, 'each run had its own agent').toBe(2);
    expect(providers.calls.filter(call => call.method !== 'GET')).toEqual([]);
  } finally {
    await exitWithoutShutdown(app); await service.close(); restoreClaude();
    const supervisor = await connectSupervisor(runtime.directory).catch(() => undefined);
    await supervisor?.call('admin.shutdown').catch(() => {}); supervisor?.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('twelve alerts of an outage that page me at once share one Needs me entry and one investigation, with what it does not explain', async () => {
  test.setTimeout(150_000);
  const directory = await mkdtemp(join(tmpdir(), 'craft-oncall-together-')), providers = oncallProviders(), restoreClaude = await scriptedClaude(directory);
  providers.burst(12, { incident: true });
  execFileSync('git', ['init', '-q', directory]); execFileSync('git', ['-C', directory, 'remote', 'add', 'origin', 'https://github.com/acme/shop.git']);
  const runtime = { directory: join(directory, 'runtime'), executable: electronPath as unknown as string, entrypoint: resolve('dist/session-supervisor.cjs'), electronRuntime: true };
  const service = await startWorkspaceService(directory, undefined, runtime, providers);
  const settings = service.store.readSettings();
  service.store.writeSettings({ expectedRevision: settings.revision, value: { ...settings.value, plugins: { ...settings.value.plugins, 'checkly-oncall': { investigationDirectory: directory } } } });
  const app = await electron.launch({ args: ['.', '--force-device-scale-factor=1'], env: { ...process.env, ACT_TEST_DATA_DIR: directory, TZ: 'UTC' } });
  try {
    const page = await app.firstWindow(); await resize(app, page, 1440, 900); await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.getByRole('button', { name: 'Create your first project' }).click(); await page.getByLabel('Title', { exact: true }).fill('Ops'); await page.getByRole('button', { name: 'Create project', exact: true }).click();
    await openProjectPicker(page, 'Ops');
    const form = page.getByRole('form', { name: 'New item' });
    await form.getByRole('button', { name: 'All', exact: true }).click();
    await form.getByRole('button', { name: 'On-call', exact: true }).click();
    await form.getByRole('button', { name: 'Add On-call', exact: true }).click();
    const read = async () => (await page.evaluate(() => window.craftingTable.workspaceRead())).state;
    const nodeOf = async (groupId: string) => { const state = await read(), resource = state.resources.find(entry => entry.data.groupId === groupId); return state.nodes.find(node => node.resourceId === resource?.id); };
    const asking = async () => (await read()).nodes.filter(node => Object.values(node.attentionSources ?? {}).includes('input')).map(node => node.id);
    const card = (id: string) => page.locator(`.react-flow__node[data-id="${id}"] article`);
    const onCall = page.getByRole('article', { name: 'On-call · Acme', exact: true }), shiftId = (await read()).nodes.find(node => node.title === 'On-call · Acme')!.id;
    const outage = page.getByRole('article', { name: 'INC-13 Shop outage', exact: true });
    await expect(outage).toBeVisible({ timeout: 20_000 });
    await expect.poll(async () => (await read()).nodes.filter(node => node.resourceId && (node.title ?? '').length && !node.hiddenAt).length, { timeout: 20_000 }).toBeGreaterThan(10);
    const leadId = (await nodeOf(burstGroup(7)))!.id, title = 'Shop API p95 above 2 s';
    await expect.poll(async () => (await read()).nodes.filter(node => /^Firing since/.test(node.summary ?? '')).length, { timeout: 20_000 }).toBeGreaterThanOrEqual(12);
    await expect.poll(asking, { timeout: 20_000 }).toEqual([shiftId]);
    const lead = card(leadId);
    await expect(onCall.locator('.card-reason')).toContainText('13 alerts firing · P1');
    await page.getByRole('button', { name: 'Needs me: 1', exact: true }).click();
    const list = page.getByRole('dialog', { name: 'Needs me', exact: true });
    await expect(list.locator('.attention-tier .attention-row'), 'one open entry after the cards were placed and read').toHaveCount(1);
    await expect(list.locator('.attention-tier')).toContainText('On-call · Acme');
    const earlier = list.getByRole('group', { name: 'Earlier', exact: true });
    expect(await earlier.count() === 0 || !/On-call · Acme|alerts firing|Firing/.test(await earlier.innerText()), 'nothing about the burst under Earlier').toBe(true);
    await page.keyboard.press('Escape');

    await expect.poll(async () => (await read()).nodes.filter(node => node.hiddenAt && node.hideLabel?.startsWith('Investigating ')).map(node => node.hideLabel), { timeout: 45_000 }).toEqual([`Investigating ${title}`]);
    await lead.dblclick();
    const view = page.locator('.item-view:visible'), panel = view.getByRole('region', { name: 'Investigation', exact: true });
    await expect(panel).toContainText(/Investigated together: \d+ alerts · INC-13 Shop outage/);
    await expect(panel.locator('.oncall-verdict')).toHaveText('Investigating');

    await writeFile(join(directory, 'fixture-report-together'), '');
    await expect.poll(async () => (await nodeOf(burstGroup(7)))?.indicators?.map(cue => cue.label)[1], { timeout: 45_000 }).toBe('Cause found');
    await view.getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect(panel.locator('.oncall-verdict')).toHaveText('Cause found');
    await expect(panel).toContainText(/Explains (\d+) of \d+/);
    await expect(panel.getByRole('heading', { name: /^Explains / })).toBeVisible();
    await expect(panel.locator('.oncall-list .oncall-row')).toHaveCount(2);
    await expect(panel.locator('.oncall-summary').locator('xpath=following-sibling::*[1]')).toContainText(/^Explains /);

    await page.getByRole('button', { name: 'Back to project', exact: true }).click();
    await onCall.dblclick();
    const together = view.getByRole('region', { name: 'Open alerts', exact: true }).locator('.oncall-row').first();
    await expect(together).toContainText(/^Investigated together: \d+ alerts · INC-13 Shop outage/);
    await expect(together).toContainText('Cause found');
    await together.getByRole('button', { name: /^Open: Investigated together/ }).click();
    await expect(panel.locator('.oncall-verdict')).toHaveText('Cause found');

    const member = (await nodeOf(burstGroup(1)))!;
    expect(member.indicators?.map(cue => cue.label)[1], 'another alert shows the verdict that covers it').toMatch(/^(Cause found|Not explained)$/);
    await page.getByRole('button', { name: 'Back to project', exact: true }).click();
    await card(member.id).dblclick();
    await expect(panel).toContainText(`Investigated together with other alerts, from ${title}`);
    await expect(panel.getByRole('button', { name: 'Open that alert', exact: true })).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Investigate with an agent', exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Back to project', exact: true }).click();
    await outage.dblclick();
    await expect(view.locator('.oncall-section').first()).toHaveAttribute('aria-label', 'Investigation');
    await expect(panel).toContainText(/Explains \d+ of \d+/);
    expect((await read()).nodes.filter(node => node.hiddenAt && node.hideLabel?.startsWith('Investigating ')).length, 'one agent for all of them').toBe(1);
    expect(providers.calls.filter(call => call.method !== 'GET'), 'nothing changed at Checkly').toEqual([]);
    await expect(panel).not.toContainText(/\b(set|lead)\b/i);
  } finally {
    await exitWithoutShutdown(app); await service.close(); restoreClaude();
    const supervisor = await connectSupervisor(runtime.directory).catch(() => undefined);
    await supervisor?.call('admin.shutdown').catch(() => {}); supervisor?.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('the first step of How to connect links the page where user API keys are made and opens it in the browser', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-oncall-steps-'));
  const app = await electron.launch({ args: ['.', '--force-device-scale-factor=1'], env: { ...process.env, ACT_TEST_DATA_DIR: directory, TZ: 'UTC' } });
  try {
    const page = await app.firstWindow(); await resize(app, page, 1440, 900);
    await app.evaluate(({ shell }) => { (globalThis as any).openedUrls = []; shell.openExternal = async url => { (globalThis as any).openedUrls.push(url); }; });
    await page.getByRole('button', { name: 'Create your first project' }).click(); await page.getByLabel('Title', { exact: true }).fill('Ops'); await page.getByRole('button', { name: 'Create project', exact: true }).click();
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    const provider = page.locator('[data-provider=checkly-oncall]');
    await provider.getByRole('button', { name: 'How to connect', exact: true }).click();
    await expect(provider.locator('.settings-list-title strong')).toHaveText('Checkly');
    await expect(provider.getByRole('button', { name: 'Connect Checkly', exact: true })).toBeVisible();
    const step = provider.locator('.settings-steps li').first();
    await expect(step).toHaveText('In Checkly, open User settings → API keys and create a user API key. Acting on alerts also needs the alerts:respond permission, and declaring an incident the response-incidents:create permission.');
    await step.getByRole('link', { name: 'User settings → API keys', exact: true }).click();
    await expect.poll(() => app.evaluate(() => (globalThis as any).openedUrls)).toEqual(['https://app.checklyhq.com/settings/user/api-keys']);
    await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
  } finally { await app.close(); await rm(directory, { recursive: true, force: true }); }
});

test('each item opens its own page on the web, from its menu and from its open view', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-oncall-links-')), providers = oncallProviders();
  const service = await startWorkspaceService(directory, undefined, undefined, providers);
  const app = await electron.launch({ args: ['.', '--force-device-scale-factor=1'], env: { ...process.env, ACT_TEST_DATA_DIR: directory, TZ: 'UTC' } });
  try {
    const page = await app.firstWindow(); await resize(app, page, 1440, 900); await page.emulateMedia({ reducedMotion: 'reduce' });
    await app.evaluate(({ shell }) => { (globalThis as any).openedUrls = []; shell.openExternal = async url => { (globalThis as any).openedUrls.push(url); }; });
    await page.getByRole('button', { name: 'Create your first project' }).click(); await page.getByLabel('Title', { exact: true }).fill('Ops'); await page.getByRole('button', { name: 'Create project', exact: true }).click();
    await openProjectPicker(page, 'Ops');
    const form = page.getByRole('form', { name: 'New item' });
    await form.getByRole('button', { name: 'All', exact: true }).click();
    await form.getByRole('button', { name: 'On-call', exact: true }).click();
    await form.getByRole('button', { name: 'Add On-call', exact: true }).click();
    const opened = () => app.evaluate(() => (globalThis as any).openedUrls.splice(0));
    for (const [name, template] of [['On-call · Acme', 'https://app.checklyhq.com/accounts/{accountId}/incident-response/alerts'], ['Checkout API latency above 2 s', 'https://app.checklyhq.com/accounts/{accountId}/incident-response/alerts/{groupId}'], ['INC-12 Checkout degraded', 'https://app.checklyhq.com/accounts/{accountId}/incident-response/incidents/{incidentId}']] as const) {
      const url = template.replace('{accountId}', ACME).replace('{groupId}', CHECKOUT).replace('{incidentId}', INCIDENT);
      const card = page.getByRole('article', { name, exact: true });
      await expect(card).toBeVisible({ timeout: 15_000 });
      await expect.poll(async () => { const state = (await page.evaluate(() => window.craftingTable.workspaceRead())).state, node = state.nodes.find(entry => entry.title === name); return state.resources.find(entry => entry.id === node?.resourceId)?.data.accountId; }, { timeout: 15_000 }).toBe(ACME);
      await card.click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'Open on Checkly', exact: true }).click();
      await expect.poll(opened).toEqual([url]);
      await card.dblclick();
      await page.getByRole('link', { name: 'Open in Checkly', exact: true }).click();
      await expect.poll(opened).toEqual([url]);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('link', { name: 'Open in Checkly', exact: true })).toHaveCount(0);
    }
  } finally { await app.close(); await service.close(); await rm(directory, { recursive: true, force: true }); }
});

test('Declare incident from the On-call item’s menu and its header: a severity, a required name, one request', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-oncall-declare-')), providers = oncallProviders();
  const service = await startWorkspaceService(directory, undefined, undefined, providers);
  const app = await electron.launch({ args: ['.', '--force-device-scale-factor=1'], env: { ...process.env, ACT_TEST_DATA_DIR: directory, TZ: 'UTC' } });
  try {
    const page = await app.firstWindow(); await resize(app, page, 1440, 900); await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.getByRole('button', { name: 'Create your first project' }).click(); await page.getByLabel('Title', { exact: true }).fill('Ops'); await page.getByRole('button', { name: 'Create project', exact: true }).click();
    await openProjectPicker(page, 'Ops');
    const form = page.getByRole('form', { name: 'New item' });
    await form.getByRole('button', { name: 'All', exact: true }).click();
    await form.getByRole('button', { name: 'On-call', exact: true }).click();
    await form.getByRole('button', { name: 'Add On-call', exact: true }).click();
    const shift = page.getByRole('article', { name: 'On-call · Acme', exact: true });
    await expect(shift).toBeVisible();
    const posts = () => providers.calls.filter(call => call.method === 'POST').map(call => [call.path, call.body]);

    await shift.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Declare incident', exact: true }).hover();
    const submenu = page.getByRole('menu', { name: 'Declare incident', exact: true });
    await expect(submenu.getByRole('menuitem')).toHaveText(['Critical', 'Major', 'Medium', 'Minor']);
    await submenu.getByRole('menuitem', { name: 'Major', exact: true }).click();
    const confirm = submenu.getByRole('group', { name: 'Major', exact: true });
    await expect(confirm).toContainText('Declare a major incident? It is recorded under your name.');
    await expect(confirm.getByRole('textbox', { name: 'Name' })).toBeFocused();
    await expect(confirm.getByRole('menuitem')).toHaveText(['Don’t declare', 'Declare incident']);
    await expect(confirm.getByRole('menuitem', { name: 'Declare incident', exact: true })).toBeDisabled();
    await confirm.getByRole('textbox', { name: 'Name' }).fill('Checkout down');
    await confirm.getByRole('menuitem', { name: 'Declare incident', exact: true }).click();
    await expect.poll(posts).toEqual([['/v1/response-incidents', { name: 'Checkout down', severity: 'MAJOR' }]]);

    await shift.dblclick();
    const declare = page.getByRole('button', { name: 'Declare incident', exact: true });
    await expect(page.locator('.oncall-shift')).toContainText('Checkout down', { timeout: 20_000 });
    await declare.click();
    const menu = page.getByRole('menu', { name: 'Declare incident', exact: true });
    await menu.getByRole('menuitem', { name: 'Minor', exact: true }).click();
    const box = menu.getByRole('group', { name: 'Minor', exact: true });
    await expect(box.getByRole('menuitem', { name: 'Declare incident', exact: true })).toBeDisabled();
    await box.getByRole('menuitem', { name: 'Don’t declare', exact: true }).click();
    expect(posts()).toHaveLength(1);
  } finally { await app.close(); await service.close(); await rm(directory, { recursive: true, force: true }); }
});
