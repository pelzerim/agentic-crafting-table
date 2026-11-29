import { test, expect, _electron as electron } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INSTANCE_PROFILE_DEFAULT, commandConfigurationIn } from '../../packages/remote-boxes/account-defaults.ts';
import { LIST_PRICE_REGION } from '../../packages/remote-boxes/prices.ts';
import { BOX_SIZES } from '../../packages/remote-boxes/sizes.ts';

// No step here reaches a cloud provider: the account is only saved, and nothing is created, started or listed by tag.
test('Settings → Remote boxes keeps the account as typed and the agents\' limits; an agent on a box carries the on-box mark', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-remote-boxes-'));
  const app = await electron.launch({ args: ['.'], env: { ...process.env, ...commandConfigurationIn(directory), ACT_TEST_DATA_DIR: directory } });
  try {
    const page = await app.firstWindow();
    await expect(page.getByText('Desktop connected')).toBeVisible();
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('treeitem', { name: 'Remote boxes', exact: true }).click();
    const settings = page.getByRole('dialog', { name: 'Settings' });
    await expect(settings.getByLabel('Box profile')).toHaveValue('default');
    await expect(settings.getByLabel('Box region')).toHaveValue('');
    await expect(settings.getByLabel('Box instance profile')).toHaveValue(INSTANCE_PROFILE_DEFAULT);
    expect(await page.evaluate(() => window.craftingTable.runtimeRun({ action: 'box.boxes', nodeId: 'boxes', arguments: { operation: 'configuration' } as never }))).not.toHaveProperty('profile');
    await expect(settings.getByLabel('Largest size for agents').getByRole('option')).toHaveCount(5);
    await expect(settings.getByText('No boxes')).toBeVisible();
    await expect(settings.getByLabel('Largest size for agents')).toHaveValue('xlarge');
    await expect(settings.getByLabel('Default box price')).toHaveValue('spot');
    await settings.getByLabel('Box profile').fill('test-profile');
    await settings.getByLabel('Box region').fill('xx-test-1');
    await settings.getByLabel('Box instance profile').fill('box-runner');
    await settings.getByRole('button', { name: 'Save account' }).click();
    await settings.getByLabel('Largest size for agents').selectOption('large');
    await expect.poll(() => page.evaluate(() => window.craftingTable.runtimeRun({ action: 'box.boxes', nodeId: 'boxes', arguments: { operation: 'configuration' } as never })))
      .toMatchObject({ profile: 'test-profile', region: 'xx-test-1', instanceProfile: 'box-runner', agentLimits: { largestSize: 'large', largestDiskGb: 200, longestIdleHours: 2 } });
    await page.keyboard.press('Escape');

    await page.evaluate(async () => {
      const { state } = await window.craftingTable.workspaceRead();
      await window.craftingTable.workspaceApply({ commandId: crypto.randomUUID(), actor: { kind: 'user', id: 'test' }, expectedRevision: state.revision, commands: [
        { type: 'item.add', id: 'on-box', resourceId: 'on-box-resource', pluginId: 'agent.session', title: 'Agent on a box', position: { x: 0, y: 0 }, data: { provider: 'claude', sessionId: 'box-session', runsOn: '5d0c6f1e-8a2b-4c3d-9e4f-a1b2c3d4e5f6' } },
        { type: 'item.add', id: 'here', resourceId: 'here-resource', pluginId: 'agent.session', title: 'Agent here', position: { x: 400, y: 0 }, data: { provider: 'claude', sessionId: 'local-session' } },
      ] as never });
    });
    await expect(page.locator('[data-item-id="on-box"]').getByRole('img', { name: 'Runs on a box' })).toBeVisible();
    await expect(page.locator('[data-item-id="here"]').getByRole('img', { name: 'Runs on a box' })).toHaveCount(0);
  } finally { await app.close(); await rm(directory, { recursive: true, force: true }); }
});

// The box record is seeded with no account configured, so a start would fail here without any provider call and leave
// its failure on the record: that is what this test looks for.
test('M4: opening a stopped box\'s agent starts nothing, before and after the app starts again; the view offers Start box', async () => {
  const { SqliteStore } = await import('../../packages/workspace-service/sqlite-store.ts');
  const directory = await mkdtemp(join(tmpdir(), 'craft-remote-boxes-stopped-'));
  const boxId = '5d0c6f1e-8a2b-4c3d-9e4f-a1b2c3d4e5f6', at = new Date(Date.now() - 60 * 60_000).toISOString();
  const store = new SqliteStore(join(directory, 'workspace.sqlite'));
  store.pluginStorage('box').put('boxes', boxId, { id: boxId, itemId: 'on-box', region: 'xx-test-1', size: 'medium', diskGb: 150, idleMinutes: 60, market: 'spot', state: 'stopped', stateSince: at,
    placement: { machineId: 'machine-1', zone: 'xx-test-1a', diskId: 'disk-1', market: 'spot' }, createdAt: at, updatedAt: at } as never);
  store.close();
  const launch = () => electron.launch({ args: ['.'], env: { ...process.env, ...commandConfigurationIn(directory), ACT_TEST_DATA_DIR: directory } });
  const record = (page: import('@playwright/test').Page) => page.evaluate(async () => (await window.craftingTable.runtimeRun({ action: 'box.boxes', nodeId: 'boxes', arguments: { operation: 'list' } as never }) as Record<string, unknown>[])[0]);
  let app = await launch();
  try {
    let page = await app.firstWindow();
    await expect(page.getByText('Desktop connected')).toBeVisible();
    await page.evaluate(async boxId => {
      const { state } = await window.craftingTable.workspaceRead();
      await window.craftingTable.workspaceApply({ commandId: crypto.randomUUID(), actor: { kind: 'user', id: 'test' }, expectedRevision: state.revision, commands: [
        { type: 'item.add', id: 'on-box', resourceId: 'on-box-resource', pluginId: 'agent.session', title: 'Agent on a box', position: { x: 0, y: 0 }, data: { provider: 'claude', sessionId: 'box-session', runsOn: boxId } }] as never });
    }, boxId);
    await page.locator('[data-item-id="on-box"]').dblclick();
    const view = page.locator('[data-expanded-item-id="on-box"]');
    await expect(view.getByRole('button', { name: 'Start box' })).toBeVisible();
    await page.waitForTimeout(1500);
    expect(await record(page)).toMatchObject({ state: 'stopped' });
    expect(await record(page)).not.toHaveProperty('failed');
    await app.close(); app = await launch(); page = await app.firstWindow();
    await expect(page.getByText('Desktop connected')).toBeVisible();
    // The app restores the map, not an open item; neither the restored map nor its periodic read starts the box.
    await expect(page.locator('[data-item-id="on-box"]')).toContainText('Start box in its view');
    await page.waitForTimeout(1500);
    expect(await record(page)).not.toHaveProperty('failed');
    await page.locator('[data-item-id="on-box"]').dblclick();
    await expect(page.locator('[data-expanded-item-id="on-box"]').getByRole('button', { name: 'Start box' })).toBeVisible();
    await page.waitForTimeout(1500);
    expect(await record(page)).not.toHaveProperty('failed');
    expect(await record(page)).not.toHaveProperty('operation');
  } finally { await app.close(); await rm(directory, { recursive: true, force: true }); }
});

test('a placed agent whose box is not ready shows its box\'s progress and no terminal, never "Session not found"', async () => {
  const { SqliteStore } = await import('../../packages/workspace-service/sqlite-store.ts');
  const directory = await mkdtemp(join(tmpdir(), 'craft-remote-boxes-waiting-'));
  const boxId = '5d0c6f1e-8a2b-4c3d-9e4f-a1b2c3d4e5f6', at = new Date(Date.now() - 60 * 60_000).toISOString();
  const store = new SqliteStore(join(directory, 'workspace.sqlite'));
  store.pluginStorage('box').put('boxes', boxId, { id: boxId, itemId: 'waiting', region: 'xx-test-1', size: 'small', diskGb: 40, idleMinutes: 30, market: 'spot', state: 'stopped', stateSince: at,
    agent: { request: { requestId: '9a0b1c2d-3e4f-4a5b-8c6d-7e8f9a0b1c2d' } }, transfer: { acceptedHash: 'h' },
    setup: { sessionId: 's', startedAt: at, nodeId: 'setup', result: 'stopped', reason: 'did not start: its first-run screen (the theme)', lastLines: ['Choose the text style that looks best'] },
    placement: { machineId: 'machine-1', zone: 'xx-test-1a', diskId: 'disk-1', market: 'spot' }, createdAt: at, updatedAt: at } as never);
  store.close();
  const app = await electron.launch({ args: ['.'], env: { ...process.env, ...commandConfigurationIn(directory), ACT_TEST_DATA_DIR: directory } });
  try {
    const page = await app.firstWindow();
    await expect(page.getByText('Desktop connected')).toBeVisible();
    await page.evaluate(async boxId => {
      const { state } = await window.craftingTable.workspaceRead();
      await window.craftingTable.workspaceApply({ commandId: crypto.randomUUID(), actor: { kind: 'user', id: 'test' }, expectedRevision: state.revision, commands: [
        { type: 'item.add', id: 'waiting', resourceId: 'waiting-resource', pluginId: 'agent.session', title: 'Waiting agent', position: { x: 0, y: 0 }, data: { provider: 'claude', sessionId: '9a0b1c2d-3e4f-4a5b-8c6d-7e8f9a0b1c2d', runsOn: boxId, awaitingBox: true } }] as never });
    }, boxId);
    await page.locator('[data-item-id="waiting"]').dblclick();
    const view = page.locator('[data-expanded-item-id="waiting"]');
    await expect(view.getByRole('region', { name: 'Waiting for its box' })).toBeVisible();
    await expect(view.getByText('did not start: its first-run screen (the theme)')).toBeVisible();
    await expect(view.getByText('Choose the text style that looks best')).toBeVisible();
    await expect(view.getByRole('button', { name: 'Start box' })).toBeVisible();
    await expect(view.getByRole('button', { name: /transfer list/i })).toHaveCount(0);
    await page.waitForTimeout(1500);
    await expect(view.getByText('Session not found')).toHaveCount(0);
    await expect(view.locator('.xterm')).toHaveCount(0);
  } finally { await app.close(); await rm(directory, { recursive: true, force: true }); }
});

// The box record and its setup agent's item are seeded; no step starts a session or reaches a cloud provider. A setup agent
// recorded at work when the app starts is ended by it as given up: its session went with the app.
test('BOX-SETUP-AGENT-04, -07, -08: Settings offers the subnets and what happens when setting up fails; a setup agent left at work ends at start and is shown and hidden from its box', async () => {
  const { SqliteStore } = await import('../../packages/workspace-service/sqlite-store.ts');
  const directory = await mkdtemp(join(tmpdir(), 'craft-remote-boxes-setup-agent-'));
  const boxId = '5d0c6f1e-8a2b-4c3d-9e4f-a1b2c3d4e5f6', at = new Date().toISOString(), error = 'NoDefaultNetwork: The account has no default network in this region.';
  const store = new SqliteStore(join(directory, 'workspace.sqlite'));
  store.pluginStorage('box').put('boxes', boxId, { id: boxId, itemId: 'waiting', region: 'xx-test-1', size: 'small', diskGb: 40, idleMinutes: 30, market: 'spot', state: 'creating', stateSince: at,
    agent: { request: { requestId: '9a0b1c2d-3e4f-4a5b-8c6d-7e8f9a0b1c2d' } }, failed: { kind: 'create', input: {} }, error, lastFailure: { kind: 'create', step: 'network', error, at, count: 1 },
    boxSetupAgent: { nodeId: 'box-setup', requestId: '1b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e', resourceId: 'box-setup-resource', sessionId: '1b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e', startedAt: at,
      failure: { kind: 'create', step: 'network', error }, handedFailure: 1 }, createdAt: at, updatedAt: at } as never);
  store.close();
  const app = await electron.launch({ args: ['.'], env: { ...process.env, ...commandConfigurationIn(directory), ACT_TEST_DATA_DIR: directory } });
  try {
    const page = await app.firstWindow();
    await expect(page.getByText('Desktop connected')).toBeVisible();
    await page.evaluate(async boxId => {
      const { state } = await window.craftingTable.workspaceRead();
      await window.craftingTable.workspaceApply({ commandId: crypto.randomUUID(), actor: { kind: 'user', id: 'test' }, expectedRevision: state.revision, commands: [
        { type: 'item.add', id: 'waiting', resourceId: 'waiting-resource', pluginId: 'agent.session', title: 'Waiting agent', position: { x: 0, y: 0 }, data: { provider: 'claude', sessionId: '9a0b1c2d-3e4f-4a5b-8c6d-7e8f9a0b1c2d', runsOn: boxId, awaitingBox: true } },
        { type: 'item.add', id: 'box-setup', resourceId: 'box-setup-resource', pluginId: 'agent.session', title: 'Box setup agent', position: { x: 3000, y: 2000 }, hidden: { label: 'box setup agent' }, data: { provider: 'claude', sessionId: '1b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e' } },
        // The link the app's launch saves with it (BOX-SETUP-AGENT-08).
        { type: 'link.save', link: { id: '2c3d4e5f-6a7b-4c8d-9e0f-1a2b3c4d5e6f', sourceId: 'waiting', targetId: 'box-setup', kind: 'context', label: 'Box setup', reveal: 'hover' } }] as never });
    }, boxId);
    await expect(page.locator('[data-item-id="waiting"]')).toContainText('Box create failed');
    await expect(page.locator('[data-item-id="box-setup"]')).toHaveCount(0);
    await page.locator('[data-item-id="waiting"]').dblclick();
    const view = page.locator('[data-expanded-item-id="waiting"]');
    await expect(view.getByText('The setup agent tried: the app started again')).toBeVisible();
    await view.getByRole('button', { name: 'Show box setup agent' }).click();
    await expect(view.getByRole('button', { name: 'Hide box setup agent' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-item-id="box-setup"]')).toBeVisible();
    // Shown beside the agent it sets the box up for, in the column to its right starting on its row, with their link.
    const { nodes, links } = (await page.evaluate(() => window.craftingTable.workspaceRead())).state as { nodes: { id: string; position: { x: number; y: number } }[]; links: { sourceId: string; targetId: string; label: string }[] };
    const waiting = nodes.find(node => node.id === 'waiting')!.position, setup = nodes.find(node => node.id === 'box-setup')!.position;
    expect(setup.x).toBeGreaterThan(waiting.x); expect(setup.x - waiting.x).toBeLessThan(1200); expect(Math.abs(setup.y - waiting.y)).toBeLessThan(400);
    expect(links.some(link => link.sourceId === 'waiting' && link.targetId === 'box-setup' && link.label === 'Box setup')).toBe(true);

    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('treeitem', { name: 'Remote boxes', exact: true }).click();
    const settings = page.getByRole('dialog', { name: 'Settings' });
    await expect(settings.getByLabel('When setting up a box fails')).toHaveValue('setup-agent');
    await expect(settings.getByLabel('Box subnets')).toHaveValue('');
    const row = settings.locator(`[data-box-id="${boxId}"]`);
    await expect(row).toContainText('The setup agent tried: the app started again');
    await row.getByRole('button', { name: 'Hide box setup agent' }).click();
    await expect(row.getByRole('button', { name: 'Show box setup agent' })).toBeVisible();
    await settings.getByLabel('Box subnets').fill('subnet-0000000a, subnet-0000000b');
    await settings.getByLabel('Box subnets').blur();
    await settings.getByLabel('When setting up a box fails').selectOption('tell-me');
    await expect.poll(() => page.evaluate(() => window.craftingTable.runtimeRun({ action: 'box.boxes', nodeId: 'boxes', arguments: { operation: 'configuration' } as never })))
      .toMatchObject({ subnetIds: ['subnet-0000000a', 'subnet-0000000b'], whenSetupFails: 'tell-me' });
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-item-id="box-setup"]')).toHaveCount(0);
  } finally { await app.close(); await rm(directory, { recursive: true, force: true }); }
});

// Skills and the instructions file are read from a fixture home folder, never the person's; nothing reaches a provider.
test('BOX-SETUP-02, BOX-SETTINGS-01: What goes to a box offers every skill ticked (one added later too), the instructions file unticked and the repository ticked, and keeps the choices', async () => {
  const { mkdir, writeFile } = await import('node:fs/promises');
  const directory = await mkdtemp(join(tmpdir(), 'craft-remote-boxes-transfer-')), home = join(directory, 'home'), skills = join(home, '.claude', 'skills');
  for (const name of ['alpha', 'beta']) { await mkdir(join(skills, name), { recursive: true }); await writeFile(join(skills, name, 'SKILL.md'), `# ${name}\n`); }
  await writeFile(join(home, '.claude', 'CLAUDE.md'), '# Instructions\n');
  const app = await electron.launch({ args: ['.'], env: { ...process.env, ...commandConfigurationIn(directory), ACT_TEST_DATA_DIR: directory, HOME: home } });
  const configuration = (page: import('@playwright/test').Page) => page.evaluate(() => window.craftingTable.runtimeRun({ action: 'box.boxes', nodeId: 'boxes', arguments: { operation: 'configuration' } as never }));
  try {
    const page = await app.firstWindow();
    await expect(page.getByText('Desktop connected')).toBeVisible();
    const open = async () => { await page.getByRole('button', { name: 'Settings', exact: true }).click(); await page.getByRole('treeitem', { name: 'Remote boxes', exact: true }).click(); return page.getByRole('dialog', { name: 'Settings' }); };
    let settings = await open();
    await expect(settings.getByLabel('Send skill alpha')).toBeChecked();
    await expect(settings.getByLabel('Send skill beta')).toBeChecked();
    await expect(settings.getByLabel('Send the instructions file')).not.toBeChecked();
    await expect(settings.getByLabel('Send the repository')).toBeChecked();
    await expect(settings.getByText(join(skills, 'alpha'))).toBeVisible();
    await settings.getByLabel('Send skill beta').uncheck();
    await expect.poll(() => configuration(page)).toMatchObject({ transfer: { uncheckedSkills: ['beta'], instructions: false, repository: true } });
    await page.keyboard.press('Escape');
    await mkdir(join(skills, 'gamma'), { recursive: true }); await writeFile(join(skills, 'gamma', 'SKILL.md'), '# gamma\n');
    settings = await open();
    await expect(settings.getByLabel('Send skill gamma')).toBeChecked();
    await expect(settings.getByLabel('Send skill beta')).not.toBeChecked();
    await settings.getByRole('button', { name: 'Settings → Secrets' }).click();
    await expect(settings.getByLabel('Send the repository')).toBeHidden();
  } finally { await app.close(); await rm(directory, { recursive: true, force: true }); }
});

/** Whether the terminal's rows fill its host up to less than one row, and the remainder under the last row is the terminal's
 * own ground (the theme's background), never the stock black. */
async function terminalFill(view: import('@playwright/test').Locator) {
  return view.locator('.terminal-surface').evaluate(element => {
    // The rows' extent is xterm's scrollable element; one row's height is one line of its accessibility tree.
    const host = element.querySelector('.terminal-host')!.getBoundingClientRect(), rows = element.querySelector('.xterm-scrollable-element')!.getBoundingClientRect();
    const cell = element.querySelector('.xterm-accessibility-tree > div')!.getBoundingClientRect().height, gap = host.bottom - rows.bottom;
    const ground = (selector: string) => getComputedStyle(element.querySelector(selector)!).backgroundColor;
    return { filled: gap >= 0 && gap < cell, ground: ground('.xterm-viewport') === ground('.xterm-scrollable-element') && ground('.xterm-viewport') !== 'rgb(0, 0, 0)' };
  });
}

// A launched agent on a stopped box with a met setup; nothing starts and no provider is reached.
test('BOX-MAP-04: a met setup\'s box health is hidden above the terminal until Session → Show box health, and Hide box health hides it again; a stopped setup still shows', async () => {
  const { SqliteStore } = await import('../../packages/workspace-service/sqlite-store.ts');
  const directory = await mkdtemp(join(tmpdir(), 'craft-remote-boxes-health-'));
  const boxId = '5d0c6f1e-8a2b-4c3d-9e4f-a1b2c3d4e5f6', otherId = '6e1d7f2a-9b3c-4d4e-8f5a-b2c3d4e5f6a7', at = new Date(Date.now() - 60 * 60_000).toISOString();
  const doctor = ['ok supervisor', 'ok terminal', 'ok agent-cli'];
  const store = new SqliteStore(join(directory, 'workspace.sqlite'));
  for (const [id, itemId, result] of [[boxId, 'on-box', 'met'], [otherId, 'other', 'stopped']] as const)
    store.pluginStorage('box').put('boxes', id, { id, itemId, region: 'xx-test-1', size: 'small', diskGb: 40, idleMinutes: 30, market: 'spot', state: 'stopped', stateSince: at,
      agent: { request: { requestId: '9a0b1c2d-3e4f-4a5b-8c6d-7e8f9a0b1c2d' }, launchedAt: at }, setup: { sessionId: 's', startedAt: at, result, doctor },
      placement: { machineId: 'machine-1', zone: 'xx-test-1a', diskId: 'disk-1', market: 'spot' }, createdAt: at, updatedAt: at } as never);
  store.close();
  const app = await electron.launch({ args: ['.'], env: { ...process.env, ...commandConfigurationIn(directory), ACT_TEST_DATA_DIR: directory } });
  try {
    const page = await app.firstWindow();
    await expect(page.getByText('Desktop connected')).toBeVisible();
    await page.evaluate(async ([boxId, otherId]) => {
      const { state } = await window.craftingTable.workspaceRead();
      await window.craftingTable.workspaceApply({ commandId: crypto.randomUUID(), actor: { kind: 'user', id: 'test' }, expectedRevision: state.revision, commands: [
        { type: 'item.add', id: 'on-box', resourceId: 'on-box-resource', pluginId: 'agent.session', title: 'Agent on a box', position: { x: 0, y: 0 }, data: { provider: 'claude', sessionId: 'box-session', runsOn: boxId } },
        { type: 'item.add', id: 'other', resourceId: 'other-resource', pluginId: 'agent.session', title: 'Other agent', position: { x: 600, y: 0 }, data: { provider: 'claude', sessionId: 'other-session', runsOn: otherId } }] as never });
    }, [boxId, otherId]);
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.locator('[data-item-id="on-box"]').dblclick();
    const view = page.locator('[data-expanded-item-id="on-box"]');
    await expect(view.getByRole('button', { name: 'Start box' })).toBeVisible();
    await expect(view.getByText('Box set up · 3 of 3 ok')).toHaveCount(0);
    await expect.poll(() => terminalFill(view)).toEqual({ filled: true, ground: true });
    await view.getByRole('button', { name: 'Agent session menu' }).click();
    await page.getByRole('menuitem', { name: 'Show box health' }).click();
    await expect(view.getByText('Box set up · 3 of 3 ok')).toBeVisible();
    await expect(view.getByText('ok agent-cli')).toBeVisible();
    await expect.poll(() => terminalFill(view)).toEqual({ filled: true, ground: true });
    await view.getByRole('button', { name: 'Agent session menu' }).click();
    await page.getByRole('menuitem', { name: 'Hide box health' }).click();
    await expect(view.getByText('Box set up · 3 of 3 ok')).toHaveCount(0);
    await expect.poll(() => terminalFill(view)).toEqual({ filled: true, ground: true });
    await page.keyboard.press('Escape');
    await page.locator('[data-item-id="other"]').dblclick();
    await expect(page.locator('[data-expanded-item-id="other"]').getByText('Box setup stopped')).toBeVisible();
  } finally { await app.close(); await rm(directory, { recursive: true, force: true }); }
});

// A seeded stopped box with a cost history; no price is read (no account is configured) and no provider is reached.
test('BOX-COST-05: the opened box agent\'s header and the box\'s row in Settings show what the box costs a month and so far', async () => {
  const { SqliteStore } = await import('../../packages/workspace-service/sqlite-store.ts');
  const directory = await mkdtemp(join(tmpdir(), 'craft-remote-boxes-cost-'));
  const boxId = '5d0c6f1e-8a2b-4c3d-9e4f-a1b2c3d4e5f6', since = '2026-11-20T08:00:00.000Z', at = new Date(Date.now() - 60 * 60_000).toISOString();
  const store = new SqliteStore(join(directory, 'workspace.sqlite'));
  store.pluginStorage('box').put('boxes', boxId, { id: boxId, itemId: 'on-box', region: LIST_PRICE_REGION, size: 'small', diskGb: 100, idleMinutes: 30, market: 'spot', state: 'stopped', stateSince: at,
    agent: { request: { requestId: '9a0b1c2d-3e4f-4a5b-8c6d-7e8f9a0b1c2d' }, launchedAt: at },
    cost: { since, foldedUsd: 0, stretches: [{ start: since, end: '2026-11-20T18:00:00.000Z', type: BOX_SIZES.small.types[0], kind: 'spot now', hourly: 0.05 }], disk: [{ at: since, gb: 100 }] },
    placement: { machineId: 'machine-1', zone: `${LIST_PRICE_REGION}a`, diskId: 'disk-1', market: 'spot', type: BOX_SIZES.small.types[0] }, createdAt: since, updatedAt: at } as never);
  store.close();
  const app = await electron.launch({ args: ['.'], env: { ...process.env, ...commandConfigurationIn(directory), ACT_TEST_DATA_DIR: directory } });
  try {
    const page = await app.firstWindow();
    await expect(page.getByText('Desktop connected')).toBeVisible();
    await page.evaluate(async boxId => {
      const { state } = await window.craftingTable.workspaceRead();
      await window.craftingTable.workspaceApply({ commandId: crypto.randomUUID(), actor: { kind: 'user', id: 'test' }, expectedRevision: state.revision, commands: [
        { type: 'item.add', id: 'on-box', resourceId: 'on-box-resource', pluginId: 'agent.session', title: 'Agent on a box', position: { x: 0, y: 0 }, data: { provider: 'claude', sessionId: 'box-session', runsOn: boxId } }] as never });
    }, boxId);
    await expect(page.locator('[data-item-id="on-box"]')).not.toContainText('/mo');
    await page.locator('[data-item-id="on-box"]').dblclick();
    const cost = page.locator('[data-expanded-item-id="on-box"] .terminal-cost');
    // The disk alone a month: 100 GB at the list price; so far ten spot hours at $0.05 and a week of the disk.
    await expect(cost).toHaveText(/^≈ \$8\.00\/mo stopped · \$\d+\.\d\d so far$/);
    await expect(cost).toHaveAttribute('title', /disk 100 GB at \$8\.00\/month \(list price estimate\)[\s\S]*counted since 20 Nov 2026[\s\S]*data transfer and taxes are left out/);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('treeitem', { name: 'Remote boxes', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Settings' }).locator(`[data-box-id="${boxId}"]`)).toContainText(/≈ \$8\.00\/mo stopped · \$\d+\.\d\d so far/);
  } finally { await app.close(); await rm(directory, { recursive: true, force: true }); }
});

// Seeded stopped boxes and their agents; no account is configured, so a box operation the choice asks for is begun and fails
// at once without reaching a provider, and its failure names the operation.
test('BOX-MAP-05: taking a box agent off the map asks what happens to its box; the choice asks for that operation, Escape cancels the whole action', async () => {
  const { SqliteStore } = await import('../../packages/workspace-service/sqlite-store.ts');
  const directory = await mkdtemp(join(tmpdir(), 'craft-remote-boxes-leaving-'));
  const ids = { a: '5d0c6f1e-8a2b-4c3d-9e4f-a1b2c3d4e5f6', b: '6e1d7f2a-9b3c-4d4e-8f5a-b2c3d4e5f6a7' }, at = new Date(Date.now() - 60 * 60_000).toISOString();
  const store = new SqliteStore(join(directory, 'workspace.sqlite'));
  for (const [item, id] of Object.entries(ids)) store.pluginStorage('box').put('boxes', id, { id, itemId: item, region: 'xx-test-1', size: 'small', diskGb: 40, idleMinutes: 30, market: 'spot', state: 'stopped', stateSince: at,
    agent: { request: { requestId: '9a0b1c2d-3e4f-4a5b-8c6d-7e8f9a0b1c2d' }, launchedAt: at }, placement: { machineId: `machine-${item}`, zone: 'xx-test-1a', diskId: `disk-${item}`, market: 'spot', type: BOX_SIZES.small.types[0] }, createdAt: at, updatedAt: at } as never);
  store.close();
  const app = await electron.launch({ args: ['.'], env: { ...process.env, ...commandConfigurationIn(directory), ACT_TEST_DATA_DIR: directory } });
  const record = (page: import('@playwright/test').Page, id: string) => page.evaluate(async id => (await window.craftingTable.runtimeRun({ action: 'box.boxes', nodeId: 'boxes', arguments: { operation: 'list' } as never }) as { id: string; lastFailure?: { kind: string }; itemId: string }[]).find(box => box.id === id), id);
  try {
    const page = await app.firstWindow();
    await expect(page.getByText('Desktop connected')).toBeVisible();
    await page.evaluate(async ids => {
      const { state } = await window.craftingTable.workspaceRead();
      await window.craftingTable.workspaceApply({ commandId: crypto.randomUUID(), actor: { kind: 'user', id: 'test' }, expectedRevision: state.revision, commands: Object.entries(ids).map(([item, id], index) =>
        ({ type: 'item.add', id: item, resourceId: `${item}-resource`, pluginId: 'agent.session', title: `Agent ${item}`, position: { x: index * 600, y: 0 }, data: { provider: 'claude', sessionId: `session-${item}`, runsOn: id, ...(item === 'b' ? { goal: { state: 'running' } } : {}) } })) as never });
    }, ids);
    const question = page.getByRole('alertdialog', { name: 'What happens to the box' });
    // Undermap, Stop box.
    await page.getByRole('article', { name: 'Agent a', exact: true }).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Send to Undermap', exact: true }).click();
    await expect(question).toContainText('Its box keeps running until it stops itself, and its disk costs until the box is terminated.');
    await expect(question.getByRole('button', { name: 'Stop box' })).toBeFocused();
    await question.getByRole('button', { name: 'Stop box' }).click();
    await expect(page.getByRole('article', { name: 'Agent a', exact: true })).toHaveCount(0);
    await expect.poll(async () => (await record(page, ids.a))?.lastFailure?.kind).toBe('stop');
    // Escape cancels the whole action; then Keep running sends it below and asks nothing of the box.
    const below = async () => { await page.getByRole('article', { name: 'Agent b', exact: true }).click({ button: 'right' }); await page.getByRole('menuitem', { name: 'Send to Undermap', exact: true }).click(); };
    await below();
    await expect(question).toContainText('a goal is running on it and continues if the box keeps running');
    await page.keyboard.press('Escape');
    await expect(question).toHaveCount(0);
    await expect(page.getByRole('article', { name: 'Agent b', exact: true })).toBeVisible();
    await below();
    await question.getByRole('button', { name: 'Keep running' }).click();
    await expect(page.getByRole('article', { name: 'Agent b', exact: true })).toHaveCount(0);
    expect((await record(page, ids.b))?.lastFailure).toBeUndefined();
    // Archived from the Undermap (already off the map: nothing to ask), then deleted from the archive: asked again, and
    // Terminate goes through the existing confirmation.
    await page.getByRole('button', { name: 'Go to Undermap', exact: true }).click();
    await page.getByRole('article', { name: 'Agent b', exact: true }).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Archive', exact: true }).click();
    await expect(question).toHaveCount(0);
    await page.getByRole('button', { name: 'Back to the map', exact: true }).click();
    await page.mouse.click(100, 650, { button: 'right' });
    await page.getByRole('menuitem', { name: 'Open archive', exact: true }).click();
    await page.getByRole('button', { name: 'More actions for Agent b', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Delete Agent b', exact: true }).click();
    await page.getByRole('group', { name: 'Delete permanently', exact: true }).getByRole('button', { name: 'Delete permanently', exact: true }).click();
    await question.getByRole('button', { name: 'Terminate box…' }).click();
    const confirm = question.getByRole('group', { name: 'Terminate box' });
    await expect(confirm).toContainText('cannot be undone');
    await confirm.getByRole('button', { name: 'Terminate box' }).click();
    await expect.poll(async () => (await record(page, ids.b))?.lastFailure?.kind).toBe('terminate');
  } finally { await app.close(); await rm(directory, { recursive: true, force: true }); }
});

test('BOX-COST-06: a box stopped for longer than the setting has its reminder on its row in Settings, with Terminate box… and Keep', async () => {
  const { SqliteStore } = await import('../../packages/workspace-service/sqlite-store.ts');
  const directory = await mkdtemp(join(tmpdir(), 'craft-remote-boxes-reminder-'));
  const boxId = '5d0c6f1e-8a2b-4c3d-9e4f-a1b2c3d4e5f6', at = new Date(Date.now() - 9 * 24 * 60 * 60_000 - 60_000).toISOString();
  const store = new SqliteStore(join(directory, 'workspace.sqlite'));
  store.pluginStorage('box').put('boxes', boxId, { id: boxId, itemId: 'none', region: LIST_PRICE_REGION, size: 'small', diskGb: 100, idleMinutes: 30, market: 'spot', state: 'stopped', stateSince: at,
    placement: { machineId: 'machine-1', zone: `${LIST_PRICE_REGION}a`, diskId: 'disk-1', market: 'spot', type: BOX_SIZES.small.types[0] }, createdAt: at, updatedAt: at } as never);
  store.close();
  const app = await electron.launch({ args: ['.'], env: { ...process.env, ...commandConfigurationIn(directory), ACT_TEST_DATA_DIR: directory } });
  try {
    const page = await app.firstWindow();
    await expect(page.getByText('Desktop connected')).toBeVisible();
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('treeitem', { name: 'Remote boxes', exact: true }).click();
    const settings = page.getByRole('dialog', { name: 'Settings' });
    await expect(settings.getByLabel('Remind me about a box stopped for days')).toHaveValue('7');
    const row = settings.locator(`[data-box-id="${boxId}"]`);
    await expect(row).toContainText(`Box ${boxId.slice(0, 8)} has been stopped for 9 days; its disk costs about $8.00 a month. Terminate it or keep it.`);
    await expect(row.getByRole('button', { name: 'Terminate box…' })).toBeVisible();
    await row.getByRole('button', { name: 'Keep', exact: true }).click();
    await expect(row).not.toContainText('has been stopped for');
  } finally { await app.close(); await rm(directory, { recursive: true, force: true }); }
});

// Seeded boxes, no provider reached: a box agent's card has its three clouds under it on the cloud layer.
test('BOX-MAP-06: a box agent\'s card has three clouds under it, a local agent none, a stopped box the thinned form, and the setting switches them off', async () => {
  const { SqliteStore } = await import('../../packages/workspace-service/sqlite-store.ts');
  const directory = await mkdtemp(join(tmpdir(), 'craft-remote-boxes-clouds-'));
  const ids = { running: '5d0c6f1e-8a2b-4c3d-9e4f-a1b2c3d4e5f6', stopped: '6e1d7f2a-9b3c-4d4e-8f5a-b2c3d4e5f6a7' }, at = new Date(Date.now() - 60 * 60_000).toISOString();
  const store = new SqliteStore(join(directory, 'workspace.sqlite'));
  for (const [item, id] of Object.entries(ids)) store.pluginStorage('box').put('boxes', id, { id, itemId: item, region: 'xx-test-1', size: 'small', diskGb: 40, idleMinutes: 30, market: 'spot', state: item === 'stopped' ? 'stopped' : 'not connected', stateSince: at,
    agent: { request: { requestId: '9a0b1c2d-3e4f-4a5b-8c6d-7e8f9a0b1c2d' }, launchedAt: at }, createdAt: at, updatedAt: at } as never);
  store.close();
  const app = await electron.launch({ args: ['.'], env: { ...process.env, ...commandConfigurationIn(directory), ACT_TEST_DATA_DIR: directory } });
  try {
    const page = await app.firstWindow();
    await expect(page.getByText('Desktop connected')).toBeVisible();
    await page.evaluate(async ids => {
      const { state } = await window.craftingTable.workspaceRead();
      await window.craftingTable.workspaceApply({ commandId: crypto.randomUUID(), actor: { kind: 'user', id: 'test' }, expectedRevision: state.revision, commands: [
        ...Object.entries(ids).map(([item, id], index) => ({ type: 'item.add', id: item, resourceId: `${item}-resource`, pluginId: 'agent.session', title: `Agent ${item}`, position: { x: index * 600, y: 0 }, data: { provider: 'claude', sessionId: `session-${item}`, runsOn: id } })),
        { type: 'item.add', id: 'here', resourceId: 'here-resource', pluginId: 'agent.session', title: 'Agent here', position: { x: 0, y: 400 }, data: { provider: 'claude', sessionId: 'local-session' } }] as never });
    }, ids);
    const clouds = page.locator('svg.box-clouds');
    await expect(clouds.locator('[data-cloud-item="running"]')).toHaveAttribute('data-cloud-look', 'running');
    await expect(clouds.locator('[data-cloud-item="stopped"]')).toHaveAttribute('data-cloud-look', 'stopped');
    await expect(clouds.locator('[data-cloud-item="here"]')).toHaveCount(0);
    // Three clouds under the card: the layer sits below the cards, and its cells reach no further than 24 px past it.
    const geometry = await page.evaluate(() => {
      const group = document.querySelector('svg.box-clouds [data-cloud-item="running"]') as SVGGElement, card = document.querySelector('[data-item-id="running"]')!.getBoundingClientRect();
      const box = group.getBoundingClientRect(), layer = getComputedStyle(group.ownerSVGElement!).zIndex;
      const hit = document.elementFromPoint(card.left + 4, card.bottom + 6);
      return { layer, beyond: Math.max(card.left - box.left, card.top - box.top, box.right - card.right, box.bottom - card.bottom), zoom: card.width / (document.querySelector('[data-item-id="running"]') as HTMLElement).offsetWidth, cloudTakesPointer: Boolean(hit?.closest('svg.box-clouds')) };
    });
    expect(geometry.layer).toBe('-3');
    expect(geometry.beyond).toBeLessThanOrEqual(26 * geometry.zoom);
    expect(geometry.cloudTakesPointer).toBe(false);
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('treeitem', { name: 'Map', exact: true }).click();
    const settings = page.getByRole('dialog', { name: 'Settings' });
    await expect(settings.getByRole('switch', { name: 'Clouds at agents that run on a box' })).toBeChecked();
    await settings.getByRole('switch', { name: 'Clouds at agents that run on a box' }).click();
    await settings.getByRole('button', { name: 'Save settings' }).click();
    await expect(page.locator('svg.box-clouds')).toHaveCount(0);
  } finally { await app.close(); await rm(directory, { recursive: true, force: true }); }
});
