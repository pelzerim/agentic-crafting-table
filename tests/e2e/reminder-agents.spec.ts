import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { test } from './visual-fixture.ts';
import { WEEKDAYS } from '../../packages/core/reminders.ts';
import type { Reminder, ReminderRun } from '../../packages/core/reminders.ts';

// MAP-REMINDERS-AGENT. The app runs with TZ=UTC on the real clock. No agent reminder here has a time today,
// so none comes due while the test runs and no agent starts.
const today = WEEKDAYS[(new Date().getUTCDay() + 6) % 7], notToday = WEEKDAYS.filter(day => day !== today);
const DAY_WORDS = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' } as const;
const DAY = 86_400_000, slot = (daysAgo: number) => Date.now() - daysAgo * DAY;
const standup: Reminder = { id: 'standup', label: 'Standup prep', enabled: true, rules: [{ days: notToday, time: '08:30' }],
  action: { kind: 'agent', provider: 'claude', model: 'opus', cwd: '/tmp', prompt: 'Prepare my standup notes from yesterday.', projectId: 'billing', catchUpHours: 2 } };
const runs: ReminderRun[] = [
  { id: 'run-3', reminderId: 'standup', slotAt: slot(1), at: slot(1), outcome: 'started', nodeId: 'agent' },
  { id: 'run-2', reminderId: 'standup', slotAt: slot(2), at: slot(2), outcome: 'failed', detail: 'Claude is turned off.' },
  { id: 'run-1', reminderId: 'standup', slotAt: slot(3), at: slot(3), outcome: 'missed' },
];

const sheet = (page: Page) => page.getByRole('dialog', { name: 'Reminders', exact: true });
const row = (page: Page, id: string) => page.locator(`.reminders-row[data-reminder-id="${id}"]`);

test.describe('with a reminder that starts an agent', () => {
  test.use({ reminders: [[standup], { scope: 'test' }], reminderRuns: [runs, { scope: 'test' }] });

  test('its row says when it starts and lists its runs; the editor holds the agent, project, folder and prompt', async ({ visual: { page } }) => {
    await page.keyboard.press('3');
    await expect(sheet(page)).toBeVisible();
    await expect(row(page, 'standup').locator('.reminders-agent-mark')).toBeVisible();
    await expect(row(page, 'standup').locator('.reminders-state > span')).toHaveText('Not today');
    await expect(row(page, 'standup').getByRole('button', { name: /^Mark/ })).toHaveCount(0);
    await row(page, 'standup').locator('.reminders-runs summary').click();
    const history = row(page, 'standup').getByRole('list', { name: 'Runs of Standup prep' });
    await expect(history.getByRole('listitem')).toHaveCount(3);
    await expect(history.getByRole('listitem').nth(0)).toHaveText(/ · Started$/);
    await expect(history.getByRole('button', { name: /Started$/ })).toHaveAttribute('title', 'Open this session');
    await expect(history.getByRole('listitem').nth(1)).toHaveText(/ · Failed: Claude is turned off\.$/);
    await expect(history.getByRole('listitem').nth(2)).toHaveText(/ · Missed$/);
    await page.screenshot({ path: 'test-results/pr/reminder-agent-runs.png' });

    await row(page, 'standup').getByRole('button', { name: 'Edit Standup prep' }).click();
    const editor = sheet(page).getByRole('group', { name: 'Edit Standup prep' });
    await expect(editor.getByRole('switch', { name: 'Start an agent at this time' })).toBeChecked();
    const agent = editor.getByRole('group', { name: 'Agent to start' });
    await expect(agent.getByLabel('Project')).toHaveValue('billing');
    await expect(agent.getByRole('combobox', { name: 'Working folder' })).toHaveValue('/tmp');
    await expect(agent.getByLabel('Prompt')).toHaveValue('Prepare my standup notes from yesterday.');
    await expect(agent.getByLabel('Catch-up hours')).toHaveValue('2');
    await page.screenshot({ path: 'test-results/pr/reminder-agent-editor.png' });
    await editor.getByRole('button', { name: 'Cancel' }).click();
  });

  test('a new reminder starts an agent once its prompt and folder are filled; switching it off makes it a notice again', async ({ visual: { page } }) => {
    await page.keyboard.press('3');
    await sheet(page).getByRole('button', { name: '+ Add a reminder' }).click();
    const editor = sheet(page).getByRole('group', { name: 'New reminder' });
    await editor.getByRole('textbox', { name: 'Name' }).fill('Weekly review');
    await editor.getByRole('button', { name: 'Daily' }).click();
    await editor.getByRole('button', { name: DAY_WORDS[today], exact: true }).click();
    await expect(editor.getByRole('button', { name: DAY_WORDS[today], exact: true })).toHaveAttribute('aria-pressed', 'false');
    await editor.getByRole('switch', { name: 'Start an agent at this time' }).check();
    const agent = editor.getByRole('group', { name: 'Agent to start' });
    await expect(agent.getByLabel('Project')).toHaveValue('billing');
    await expect(agent.getByRole('combobox', { name: 'Working folder' })).toHaveValue('/tmp', { timeout: 1000 });
    await editor.getByRole('button', { name: 'Save' }).click();
    await expect(sheet(page).getByRole('alert')).toHaveText('Write the prompt the agent starts with.');
    await agent.getByLabel('Prompt').fill('Write my weekly review.');
    await editor.getByRole('button', { name: 'Save' }).click();
    const added = page.locator('.reminders-row').filter({ hasText: 'Weekly review' });
    await expect(added.locator('.reminders-agent-mark')).toBeVisible();

    await added.getByRole('button', { name: 'Edit Weekly review' }).click();
    const again = sheet(page).getByRole('group', { name: 'Edit Weekly review' });
    await expect(again.getByLabel('Prompt')).toHaveValue('Write my weekly review.');
    await again.getByRole('switch', { name: 'Start an agent at this time' }).uncheck();
    await again.getByRole('button', { name: 'Save' }).click();
    await expect(added.locator('.reminders-agent-mark')).toHaveCount(0);
  });
});
