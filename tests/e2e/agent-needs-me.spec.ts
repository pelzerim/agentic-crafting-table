import { expect } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import { test } from './visual-fixture.ts';
import type { WorkspaceCommand, WorkspaceState } from '../../packages/core/control.ts';
import { agentRequestCommand } from '../../packages/core/needs-me-request.ts';
import type { AgentRequest } from '../../packages/core/needs-me-request.ts';
import { connectWorkspace } from '../../packages/workspace-service/client.ts';

const read = (page: Page) => page.evaluate(async () => (await window.craftingTable.workspaceRead()).state) as Promise<WorkspaceState>;
/** The desktop always applies as the person; an agent writes through the service like MCP does. */
async function asAgent(app: ElectronApplication, page: Page, id: string, commands: WorkspaceCommand[]) {
  const client = await connectWorkspace(await app.evaluate(() => process.env.ACT_TEST_DATA_DIR!));
  try { await client.call('apply', { commandId: crypto.randomUUID(), expectedRevision: (await read(page)).revision, actor: { kind: 'agent', id }, commands }); } finally { client.close(); }
}
const raise = async (app: ElectronApplication, page: Page, request: AgentRequest) => asAgent(app, page, 'brief', [agentRequestCommand(await read(page), 'brief', request)]);
const token = (page: Page, name: string) => page.evaluate(name => { const probe = document.createElement('i'); probe.style.color = `var(${name})`; document.body.append(probe); const color = getComputedStyle(probe).color; probe.remove(); return color; }, name);
const colour = (locator: ReturnType<Page['locator']>) => locator.evaluate(element => getComputedStyle(element).color);

test('NEEDS-ME-AGENT-REQUEST: an agent request shows its sentence as the reason, amber in My turn and red in Asking me', async ({ visual: { app, page } }) => {
  const [red, amber] = await Promise.all(['--act-outcome-bad', '--act-attention'].map(name => token(page, name)));
  await raise(app, page, { sentence: 'Billing refactor done, ready to review', level: 'review' });
  await page.getByRole('button', { name: /^Needs me: \d+$/ }).click();
  const list = page.getByRole('dialog', { name: 'Needs me', exact: true });
  const row = list.getByRole('button', { name: 'Open Billing experience', exact: true });
  await expect(row).toHaveAccessibleDescription('My turn: Billing refactor done, ready to review');
  expect(await colour(row.locator('.attention-phrase'))).toBe(amber);
  await page.keyboard.press('Escape');
  const card = page.locator('article.map-card[data-item-id="brief"]');
  await expect(card.locator('.attention-indicator')).toHaveAttribute('aria-label', 'My turn: Billing refactor done, ready to review');

  await raise(app, page, { sentence: 'Rollout failed in eu-west', level: 'error' });
  await expect(card.locator('.attention-indicator')).toHaveAttribute('aria-label', 'Asking me: Rollout failed in eu-west');
  expect(await colour(card.locator('.attention-indicator .tier-mark'))).toBe(red);
  await page.getByRole('button', { name: /^Needs me: \d+$/ }).click();
  await expect(row).toHaveAccessibleDescription('Asking me: Rollout failed in eu-west');
  expect(await colour(row.locator('.attention-phrase'))).toBe(red);
  await expect(row.locator('.attention-phrase')).toHaveText(['Rollout failed in eu-west']);
});

test('NEEDS-ME-AGENT-REQUEST: Let agents ask for a sound is in Settings → Notifications and off by default', async ({ visual: { page } }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await dialog.getByRole('treeitem', { name: 'Notifications', exact: true }).click();
  const sound = dialog.getByRole('switch', { name: 'Let agents ask for a sound', exact: true });
  await expect(sound).not.toBeChecked();
  await sound.check();
  await dialog.getByLabel('Show notifications').selectOption('off');
  await expect(sound).toBeDisabled();
  await dialog.getByRole('button', { name: 'Save settings', exact: true }).click();
  await expect.poll(async () => (await page.evaluate(() => window.craftingTable.settingsRead())).value.notifications).toMatchObject({ mode: 'off', agentRequestSound: true });
});

test('NEEDS-ME-AGENT-REQUEST: a hidden validation agent’s urgent request shows in red on its rollout, beside the rollout’s own mark, and its notification opens the rollout', async ({ visual: { app, page } }) => {
  await app.evaluate(({ Notification }) => {
    const fixture = globalThis as typeof globalThis & { notices: Electron.Notification[] };
    fixture.notices = []; Notification.isSupported = () => true;
    Notification.prototype.show = function () { fixture.notices.push(this); this.emit('show'); };
    Notification.prototype.close = function () { this.emit('close'); };
    process.env.ACT_TEST_NOTIFICATIONS = '1';
  });
  const red = await token(page, '--act-outcome-bad'), green = await token(page, '--act-outcome-good');
  const send = (actor: { kind: string; id: string }, commands: unknown[]) => page.evaluate(async ({ actor, commands }) => {
    const { state } = await window.craftingTable.workspaceRead();
    await window.craftingTable.workspaceApply({ commandId: crypto.randomUUID(), expectedRevision: state.revision, actor: actor as never, commands: commands as never });
  }, { actor, commands });
  await send({ kind: 'user', id: 'fixture' }, [
    { type: 'item.add', id: 'rollout', resourceId: 'rollout-r', pluginId: 'github.rollout', title: 'Deploy web', projectId: 'billing', position: { x: 900, y: 200 }, data: { owner: 'fixture', repo: 'web', runId: 101 } },
    { type: 'item.add', id: 'validator', resourceId: 'validator-r', pluginId: 'agent.session', title: 'Validate · Deploy web', projectId: 'billing', position: { x: 900, y: 400 }, hidden: { label: 'validation agent', for: 'rollout' }, data: { provider: 'claude', sessionId: 'visual-validator' } },
    { type: 'attention.set', id: 'rollout', source: 'provider:github.rollout', reason: 'finished', note: 'Rollout finished', outcome: 'good', eventId: 'run-1', seen: true },
  ]);
  const before = await page.getByRole('button', { name: /^Needs me/ }).first().getAttribute('aria-label');
  await asAgent(app, page, 'validator', [agentRequestCommand(await read(page), 'validator', { sentence: 'Error rate up after deploy', level: 'error' })]);
  const card = page.locator('article.map-card[data-item-id="rollout"]');
  await expect(card.locator('.attention-indicator')).toHaveAttribute('aria-label', 'Asking me: Error rate up after deploy · Rollout finished');
  expect(await colour(card.locator('.attention-indicator .tier-mark'))).toBe(red);
  await expect(page.locator('article.map-card[data-item-id="validator"]')).toHaveCount(0);
  const counted = Number(/\d+/.exec(before ?? '')?.[0] ?? 0) + 1;
  await expect(page.getByRole('button', { name: `Needs me: ${counted}`, exact: true })).toBeVisible();
  await expect.poll(() => app.evaluate(() => (globalThis as typeof globalThis & { notices: Electron.Notification[] }).notices.map(n => ({ title: n.title, body: n.body })))).toEqual([{ title: 'Asking me · Deploy web', body: 'Error rate up after deploy' }]);
  await page.getByRole('button', { name: `Needs me: ${counted}`, exact: true }).click();
  const row = page.getByRole('dialog', { name: 'Needs me', exact: true }).getByRole('button', { name: 'Open Deploy web', exact: true });
  await expect(row).toHaveAccessibleDescription('Asking me: Error rate up after deploy · Rollout finished');
  await expect(row.locator('.attention-phrase')).toHaveText(['Error rate up after deploy', 'Rollout finished']);
  expect(await colour(row.locator('.attention-phrase').nth(0))).toBe(red);
  expect(await colour(row.locator('.attention-phrase').nth(1))).toBe(green);
  await page.keyboard.press('Escape');
  await app.evaluate(() => (globalThis as typeof globalThis & { notices: Electron.Notification[] }).notices[0].emit('click'));
  await expect(page.locator('.map-area')).toHaveAttribute('data-focus', 'rollout');
});
