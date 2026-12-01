import { test, expect, _electron as electron } from '@playwright/test';
import type { Page } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { connectWorkspace } from '../../packages/workspace-service/client.ts';
import { connectSupervisor } from '../../packages/session-runtime/client.ts';
import { exitWithoutShutdown } from './exit-without-shutdown.ts';

/** The Advent gifts that put things on the map (docs/advent-calendar.md, Days 3, 4, 8, 23, 24 and the greeting). */
async function launch(date: string, run: (page: Page) => Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), 'craft-advent-world-'));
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
const workspace = (page: Page) => page.evaluate(() => window.craftingTable.workspaceRead());
const resourcesOf = async (page: Page, pluginId: string) => (await workspace(page)).state.resources.filter(resource => resource.pluginId === pluginId);
/** The sheet opens once the lid has lifted; Escape before that would reach the map instead. */
const closeSheet = async (page: Page) => {
  await expect(page.locator('.advent-sheet')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.advent-sheet')).toHaveCount(0);
};
/** Card zoom, so the map gifts are drawn as their sprites and not as icon tiles. */
const cardZoom = (page: Page) => page.getByRole('slider', { name: 'Map zoom' }).fill('1');
const openDoor = async (page: Page, day: number) => {
  await cardZoom(page);
  await page.getByRole('button', { name: new RegExp(`^Advent Calendar · door ${day}`) }).click();
  await closeSheet(page);
};

test('Day 3 places a tree that is decorated in its own view and shows its decorations on the map', async () => {
  await launch('2026-12-03', async page => {
    await openDoor(page, 3);
    const tree = page.getByRole('article', { name: 'Christmas tree' });
    await expect(tree).toBeVisible();
    await tree.click();
    const tray = page.getByRole('toolbar', { name: 'Decorations' });
    await expect(tray.getByRole('button', { name: 'Silver star' })).toBeHidden();
    await tray.getByRole('button', { name: 'Red bauble' }).click();
    const art = page.getByRole('application', { name: /Christmas tree/ });
    const box = (await art.boundingBox())!;
    await art.click({ position: { x: box.width / 2, y: box.height * .8 } });
    await art.click({ position: { x: box.width / 2 - 24, y: box.height * .7 } });
    await expect.poll(async () => ((await resourcesOf(page, 'advent.christmas-tree'))[0]?.data.decorations as unknown[] | undefined)?.length).toBe(2);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect.poll(async () => ((await resourcesOf(page, 'advent.christmas-tree'))[0]?.data.decorations as unknown[]).length).toBe(1);
    await art.focus();
    await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
    await page.getByRole('button', { name: 'Clear' }).click();
    await page.getByRole('button', { name: 'Keep them' }).click();
    await expect.poll(async () => ((await resourcesOf(page, 'advent.christmas-tree'))[0]?.data.decorations as unknown[]).length).toBeGreaterThan(0);
    await page.getByRole('button', { name: 'Back to project' }).click();
    await expect(tree.locator('svg path')).not.toHaveCount(0);
  });
});

test('out of effect the tree is kept but not drawn, and neither the item picker nor Settings → Items offers it', async () => {
  await launch('2026-12-03', async page => {
    await openDoor(page, 3);
    await expect(page.getByRole('article', { name: 'Christmas tree' })).toBeVisible();
    await page.locator('.react-flow__pane').click({ button: 'right', position: { x: 200, y: 200 } });
    await page.getByRole('menuitem', { name: 'Christmas' }).hover();
    await page.getByRole('menuitem', { name: 'Open Advent Calendar' }).click();
    await page.locator('.advent-sheet').getByRole('button', { name: 'Day 3, Christmas tree' }).click();
    await page.getByRole('region', { name: 'Day 3: Christmas tree' }).getByRole('button', { name: 'Turn off' }).click();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('article', { name: 'Christmas tree' })).toHaveCount(0);
    expect((await resourcesOf(page, 'advent.christmas-tree')).length).toBe(1);
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    const settings = page.getByRole('dialog', { name: 'Settings' });
    await settings.getByRole('treeitem', { name: 'Items', exact: true }).locator(':scope > .settings-tree-row').click();
    await settings.getByText('New item shortcuts', { exact: true }).click();
    await expect(settings.getByRole('checkbox', { name: 'Note', exact: true })).toBeVisible();
    await expect(settings.getByRole('checkbox', { name: 'Christmas tree', exact: true })).toHaveCount(0);
    await expect(settings.getByRole('treeitem', { name: 'Christmas tree', exact: true })).toHaveCount(0);
    await expect(settings.getByText(/Christmas tree|Santa.s sled|Snowman/).filter({ visible: true })).toHaveCount(0);
  });
});

test('on 24 December the greeting shows once over the map; a key sends it away and does nothing else; its switch turns it off', async () => {
  await launch('2026-12-24', async page => {
    const greeting = page.locator('.advent-greeting');
    await expect(greeting.getByRole('status')).toContainText('Merry Christmas, have a nice time with your family!');
    await page.keyboard.press('n');
    await expect(greeting).toHaveCount(0);
    await expect(page.locator('.inline-editor')).toHaveCount(0);
    await expect.poll(async () => (await page.evaluate(() => window.craftingTable.settingsRead())).value.advent.giftOptions['christmas-greeting']).toEqual({ shownOn: '2026-12-24' });
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('treeitem', { name: 'Advent Calendar', exact: true }).click();
    await page.getByRole('switch', { name: 'Christmas greeting' }).click();
    await page.getByRole('button', { name: 'Save settings' }).click();
    await expect.poll(async () => (await page.evaluate(() => window.craftingTable.settingsRead())).value.advent.giftOptions['christmas-greeting']).toEqual({ shownOn: '2026-12-24', off: true });
  });
});

test('Day 4 parks a sled that drives with the arrow keys, parks on Escape and keeps its place; its menu removes it', async () => {
  await launch('2026-12-04', async page => {
    await openDoor(page, 4);
    const drive = page.getByRole('button', { name: 'Drive Santa’s sled' });
    await expect(drive).toBeVisible();
    const before = (await workspace(page)).state.nodes.find(node => node.title === 'Santa’s sled')!.position;
    await drive.click();
    await expect(page.getByRole('region', { name: 'Driving Santa’s sled' })).toBeVisible();
    await page.keyboard.down('ArrowRight'); await page.waitForTimeout(500); await page.keyboard.up('ArrowRight');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('region', { name: 'Driving Santa’s sled' })).toHaveCount(0);
    await expect.poll(async () => (await workspace(page)).state.nodes.find(node => node.title === 'Santa’s sled')!.position.x).toBeGreaterThan(before.x + 20);
    await page.getByRole('article', { name: 'Santa’s sled' }).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Remove sled' }).click();
    await expect(page.getByRole('article', { name: 'Santa’s sled' })).toHaveCount(0);
  });
});

test('Day 4: while the sled is driven, keys reach the command menu; focus leaving the map parks the sled', async () => {
  await launch('2026-12-04', async page => {
    await openDoor(page, 4);
    await page.getByRole('button', { name: 'Drive Santa’s sled' }).click();
    const bar = page.getByRole('region', { name: 'Driving Santa’s sled' });
    await expect(bar).toBeVisible();
    await page.keyboard.press('Meta+k');
    const input = page.getByRole('dialog', { name: 'Command menu' }).getByRole('combobox');
    await expect(input).toBeFocused();
    await expect(bar).toHaveCount(0);
    await page.keyboard.type('draw');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.type('s');
    await expect(input).toHaveValue('drasw');
  });
});

test('Day 8 puts Christmas outfits in the map menu as a tick that is the gift’s switch', async () => {
  await launch('2026-12-08', async page => {
    await openDoor(page, 8);
    await page.locator('.react-flow__pane').click({ button: 'right', position: { x: 400, y: 300 } });
    await page.getByRole('menuitem', { name: 'Christmas' }).hover();
    await page.getByRole('menuitemradio', { name: 'Christmas outfits' }).click();
    await expect.poll(async () => (await page.evaluate(() => window.craftingTable.settingsRead())).value.advent.switchedOff).toContain('christmas-critters');
  });
});

test('Day 23 places a snowman beside the tree', async () => {
  await launch('2026-12-23', async page => {
    await page.getByRole('button', { name: /^Advent Calendar · door 23/ }).click();
    await page.getByRole('button', { name: /^Day 3, closed/ }).click();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('article', { name: 'Christmas tree' })).toBeVisible();
    await expect(page.getByRole('article', { name: 'Snowman' })).toBeVisible();
    const nodes = (await workspace(page)).state.nodes, tree = nodes.find(node => node.title === 'Christmas tree'), man = nodes.find(node => node.title === 'Snowman');
    expect(tree && man).toBeTruthy();
  });
});

test('Day 24 puts a star and lights on the tree once; the star opens the Christmas card; Escape closes it', async () => {
  await launch('2026-12-24', async page => {
    await page.keyboard.press('Escape');
    await cardZoom(page);
    await page.getByRole('button', { name: /^Advent Calendar · door 24/ }).click();
    await closeSheet(page);
    await expect.poll(async () => (await resourcesOf(page, 'advent.christmas-tree'))[0]?.data.christmasEve).toBe(true);
    const decorations = (await resourcesOf(page, 'advent.christmas-tree'))[0].data.decorations as { kind: string }[];
    expect(decorations.filter(entry => entry.kind === 'star')).toHaveLength(1);
    expect(decorations.some(entry => entry.kind.startsWith('light-'))).toBe(true);
    await page.getByRole('button', { name: 'Open the Christmas card' }).click();
    const card = page.getByRole('region', { name: 'Christmas card' }).or(page.locator('.advent-card'));
    await expect(card.getByRole('listitem')).toHaveCount(24);
    await expect(card.locator('.advent-card-tile svg')).toHaveCount(24);
    await page.keyboard.press('Escape');
    await expect(page.locator('.advent-card')).toHaveCount(0);
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('treeitem', { name: 'Advent Calendar', exact: true }).click();
    await expect(page.getByRole('switch', { name: 'Tree lights twinkle' })).not.toBeChecked();
  });
});
