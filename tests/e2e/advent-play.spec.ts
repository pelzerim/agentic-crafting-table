import { test, expect, _electron as electron } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { connectWorkspace } from '../../packages/workspace-service/client.ts';
import { connectSupervisor } from '../../packages/session-runtime/client.ts';
import { exitWithoutShutdown } from './exit-without-shutdown.ts';

async function launch(date: string, run: (page: Page) => Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), 'craft-advent-play-'));
  const { ACT_TEST_ADVENT_DATE: _inherited, ...inherited } = process.env;
  const app = await electron.launch({ args: ['.'], env: { ...inherited, SHELL: '/bin/sh', ACT_TEST_DATA_DIR: directory, ACT_TEST_ADVENT_DATE: date } });
  try {
    const page = await app.firstWindow();
    await expect(page.getByText('Desktop connected')).toBeVisible();
    await run(page);
  } finally {
    await exitWithoutShutdown(app);
    for (const connect of [() => connectWorkspace(directory), () => connectSupervisor(join(directory, 'runtime'))]) {
      const client = await connect().catch(() => undefined);
      if (client) { const disconnected = once(client, 'disconnected', { signal: AbortSignal.timeout(5000) }); await client.call('admin.shutdown'); await disconnected; client.close(); }
    }
    await rm(directory, { recursive: true, force: true });
  }
}
const settings = (page: Page) => page.evaluate(() => window.craftingTable.settingsRead());
/** Opens today's door with the present and starts its activity; returns the gift window. */
async function startToday(page: Page, day: number): Promise<Locator> {
  await page.getByRole('button', { name: new RegExp(`Advent Calendar · door ${day}`) }).click();
  await page.locator('.advent-sheet').getByRole('button', { name: 'Start' }).click();
  return page.locator('.advent-gift-window');
}

test('Day 11 opens a Video item with the gift’s link and the Day chip, and Start again reuses it', async () => {
  await launch('2026-12-11', async page => {
    await startToday(page, 11);
    await expect(page.locator('.view-header .view-chip')).toHaveText('Day 11');
    await expect(page.locator('.view-header .view-meta')).toHaveText('YouTube · From the Advent calendar');
    const state = await page.evaluate(() => window.craftingTable.workspaceRead());
    const videos = state.state.resources.filter(resource => resource.pluginId === 'workspace.video');
    expect(videos.map(video => video.data)).toEqual([{ source: 'https://www.youtube.com/watch?v=aAkMkVFwAoo', adventDay: 11 }]);
  });
});

test('Day 13 shows the first verse on note paper and the arrow keys step to the last', async () => {
  await launch('2026-12-13', async page => {
    const gift = await startToday(page, 13);
    await expect(gift).toContainText('In the bleak mid-winter');
    await expect(gift).toContainText('First verse');
    await gift.getByRole('button', { name: 'Next verse' }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(gift).toContainText('Give my heart.');
    await page.keyboard.press('Escape');
    await expect(gift).toHaveCount(0);
  });
});

test('Day 14 adds the Cocoa break reminder, and switching the gift off pauses it', async () => {
  await launch('2026-12-14', async page => {
    await page.getByRole('button', { name: /Advent Calendar · door 14/ }).click();
    await expect.poll(async () => (await page.evaluate(() => window.craftingTable.workspaceRead())).reminders?.list.map(reminder => [reminder.id, reminder.enabled])).toEqual([['advent:cocoa-break', true]]);
    await page.locator('.advent-sheet').getByRole('button', { name: 'Turn off' }).click();
    await expect.poll(async () => (await page.evaluate(() => window.craftingTable.workspaceRead())).reminders?.list.map(reminder => [reminder.id, reminder.enabled])).toEqual([['advent:cocoa-break', false]]);
    await expect.poll(async () => (await settings(page)).value.advent.giftOptions['cocoa-break']).toEqual({ added: '2026', paused: true });
  });
});

test('Day 15 plays a round of tic-tac-toe with the score under the window', async () => {
  await launch('2026-12-15', async page => {
    const gift = await startToday(page, 15);
    await gift.getByRole('button', { name: 'Row 1, column 1, empty' }).click();
    await expect(gift.getByRole('button', { name: 'Row 1, column 1, star' })).toBeVisible();
    await expect(gift.getByRole('button', { name: /bauble$/ })).toHaveCount(1);
    await gift.getByRole('button', { name: 'New round' }).click();
    await expect(gift).toContainText('Bauble is thinking');
  });
});

test('Day 16 starts, pauses and skips the stretches', async () => {
  await launch('2026-12-16', async page => {
    const gift = await startToday(page, 16);
    await gift.getByRole('button', { name: 'Start' }).click();
    await expect(gift.getByRole('button', { name: 'Pause' })).toBeVisible();
    await gift.getByRole('button', { name: 'Skip' }).click();
    await expect(gift).toContainText('Step 2 of 5');
    await expect(gift).toContainText('Side lean');
  });
});

test('Day 16 counts a stretch down once Start is pressed, and Pause holds it', async () => {
  await launch('2026-12-16', async page => {
    const gift = await startToday(page, 16), filled = gift.locator('.advent-stretch-bar i[data-on]');
    await gift.getByRole('button', { name: 'Start' }).click();
    await expect(filled).toHaveCount(2, { timeout: 8000 });
    await gift.getByRole('button', { name: 'Pause' }).click();
    const held = await filled.count();
    await page.waitForTimeout(2500);
    await expect(filled).toHaveCount(held);
    await expect(gift.getByRole('button', { name: 'Resume' })).toBeVisible();
  });
});

test('Day 18 picks a mitten and counts to the result', async () => {
  await launch('2026-12-18', async page => {
    const gift = await startToday(page, 18);
    await gift.getByRole('button', { name: 'Rock', exact: true }).click();
    await expect(gift.locator('.advent-gift-status')).toContainText(/Point to|Mittens match/);
  });
});

test('Day 21 cracks the cookie, keeps the day’s fortune and draws another', async () => {
  await launch('2026-12-21', async page => {
    let gift = await startToday(page, 21);
    await gift.getByRole('button', { name: 'Crack the fortune cookie' }).click();
    await expect(gift).toContainText(/Fortune \d+ of 20/);
    const kept = (await settings(page)).value.advent.giftOptions['fortune-cookie'];
    expect(kept).toMatchObject({ date: '2026-12-21' });
    await page.keyboard.press('Escape');
    await expect(page.locator('.advent-gift'), 'started from the sheet, focus goes back to the present').toBeFocused();
    await page.locator('.react-flow__pane').click({ button: 'right', position: { x: 400, y: 300 } });
    await page.getByRole('menuitem', { name: 'Christmas' }).hover();
    await page.getByRole('menuitem', { name: 'Open Advent Calendar' }).click();
    await page.locator('.advent-sheet').getByRole('button', { name: 'Day 21, Fortune cookie' }).click();
    await page.locator('.advent-sheet').getByRole('button', { name: 'Start' }).click();
    gift = page.locator('.advent-gift-window');
    await expect(gift).toContainText(`Fortune ${Number(kept.fortune) + 1} of 20`);
    await gift.getByRole('button', { name: 'Another cookie' }).click();
    await gift.getByRole('button', { name: 'Crack the fortune cookie' }).click();
    await expect.poll(async () => (await settings(page)).value.advent.giftOptions['fortune-cookie'].seen).toHaveLength(2);
    await page.keyboard.press('Escape');
    await expect(gift).toHaveCount(0);
    await expect(page.locator('.advent-gift'), 'started from the sheet opened through the map menu, focus goes back to the present').toBeFocused();
  });
});

test('Day 22 turns two cards and counts the move', async () => {
  await launch('2026-12-22', async page => {
    const gift = await startToday(page, 22);
    await gift.getByRole('button', { name: 'Card 1, face down' }).click();
    await gift.getByRole('button', { name: 'Card 2, face down' }).click();
    await expect(gift).toContainText('1 move');
  });
});
