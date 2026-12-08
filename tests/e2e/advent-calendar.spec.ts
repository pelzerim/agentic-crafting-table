import { test, expect, _electron as electron } from '@playwright/test';
import type { Page } from '@playwright/test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { connectWorkspace } from '../../packages/workspace-service/client.ts';
import { connectSupervisor } from '../../packages/session-runtime/client.ts';
import { exitWithoutShutdown } from './exit-without-shutdown.ts';
import { test as visualTest } from './visual-fixture.ts';
import { RAIL_SLOTS, railKey } from '../../apps/desktop/renderer/rail-slots.ts';

async function launch(date: string | undefined, run: (page: Page) => Promise<void>, environment: Record<string, string> = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'craft-advent-'));
  const { ACT_TEST_ADVENT_DATE: _inherited, ...inherited } = process.env;
  const app = await electron.launch({ args: ['.'], env: { ...inherited, SHELL: '/bin/sh', ACT_TEST_DATA_DIR: directory, ...(date ? { ACT_TEST_ADVENT_DATE: date } : {}), ...environment } });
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
const railSlots = (page: Page) => page.locator('.tool-rail-slot').evaluateAll(slots => slots.map(slot => slot.getAttribute('data-slot')));
const railHeight = async (page: Page) => (await page.locator('.tool-rail').boundingBox())!.height;
const present = (page: Page) => page.locator('.advent-rail-slot .advent-present');

test('a test run without a pinned date shows no Advent calendar: the rail has its own slots only', async () => {
  await launch(undefined, async page => {
    await expect(page.getByRole('button', { name: /^Advent Calendar/ })).toHaveCount(0);
    expect(await railSlots(page)).toEqual([...RAIL_SLOTS]);
    await expect(page.locator('.tool-rail-tip[data-slot=seasonal]')).toHaveCount(0);
  });
});

test('on 1 January the calendar is gone: no present, no Christmas menu, and no Advent Calendar entry in Settings', async () => {
  await launch('2027-01-01', async page => {
    await expect(page.getByRole('button', { name: /^Advent Calendar/ })).toHaveCount(0);
    expect(await railSlots(page)).toEqual([...RAIL_SLOTS]);
    await page.locator('.react-flow__pane').click({ button: 'right', position: { x: 400, y: 300 } });
    await expect(page.getByRole('menuitem', { name: 'Christmas' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await expect(page.getByRole('treeitem', { name: 'General', exact: true })).toBeVisible();
    await expect(page.getByRole('treeitem', { name: 'Advent Calendar', exact: true })).toHaveCount(0);
    await expect(page.getByRole('switch', { name: 'Advent Calendar' })).toHaveCount(0);
    await expect(page.getByText(/Advent/)).toHaveCount(0);
  });
});

test('on 3 December the rail slot opens door 3 into the sheet; earlier doors open from the sheet; door 2 lets snow fall', async () => {
  await launch('2026-12-03', async page => {
    const gift = page.getByRole('button', { name: 'Advent Calendar · door 3, 2 earlier doors closed' });
    await expect(gift).toHaveAttribute('title', 'Advent Calendar · door 3, 2 earlier doors closed');
    await expect(page.locator('.advent-rail-slot .rail-seasonal-count'), 'every closed door counts, today’s too').toHaveText('3');
    expect(await page.locator('.advent-rail-slot .rail-seasonal-count').evaluate(mark => getComputedStyle(mark).backgroundColor), 'in the calendar’s red').toBe(await page.evaluate(() => { const probe = document.body.appendChild(document.createElement('i')); probe.style.background = 'var(--act-advent-red)'; const colour = getComputedStyle(probe).backgroundColor; probe.remove(); return colour; }));
    await expect(present(page)).toHaveAttribute('data-lid', 'closed');
    await gift.click();
    const sheet = page.getByRole('region', { name: 'Advent Calendar' }).or(page.locator('.advent-sheet'));
    await expect(sheet.getByRole('region', { name: 'Day 3: Christmas tree' })).toContainText('On');
    await expect(present(page), 'the lid is up while the sheet shows').toHaveAttribute('data-lid', 'open');
    const edge = (slot: string) => page.locator(`.tool-rail-slot[data-slot=${slot}]`).evaluate(element => getComputedStyle(element).borderColor);
    expect(await edge('seasonal'), 'the slot shows open while its sheet does').not.toBe(await edge('settings'));
    await expect(page.getByRole('button', { name: 'Advent Calendar · door 2, 1 earlier door closed' })).toBeVisible();
    const box = (await sheet.boundingBox())!, slot = (await page.locator('.advent-rail-slot').boundingBox())!, rail = (await page.locator('.tool-rail').boundingBox())!;
    expect(box.x, 'the sheet opens right of the rail').toBeGreaterThan(rail.x + rail.width);
    expect(box.y + box.height).toBeLessThanOrEqual(await page.evaluate(() => innerHeight));
    expect(slot.y).toBeGreaterThan(rail.y);
    await expect(page.getByRole('article', { name: 'Christmas tree' })).toBeVisible();
    await expect.poll(async () => (await settings(page)).value.advent.opened).toEqual({ 2026: ['christmas-tree-item'] });
    await expect(sheet.getByRole('button', { name: 'Day 4, opens on 4 December' })).toBeDisabled();
    await expect(sheet).toContainText('Day 1 and Day 2 are still closed.');
    await sheet.getByRole('button', { name: 'Open Day 1' }).click();
    await expect(sheet.getByRole('region', { name: 'Day 1: Santa hats' })).toContainText('On');
    await sheet.getByRole('button', { name: 'Day 2, closed' }).click();
    await expect(page.locator('canvas.advent-snow')).toHaveCount(1);
    await sheet.getByRole('button', { name: 'Turn off' }).click();
    await expect(page.locator('canvas.advent-snow')).toHaveCount(0);
    await page.keyboard.press('Escape');
    const opened = page.getByRole('button', { name: 'Advent Calendar', exact: true });
    await expect(opened, 'focus goes back to the slot').toBeFocused();
    await expect(page.locator('.advent-rail-slot .rail-seasonal-count')).toHaveCount(0);
    await expect(present(page), 'closed after Escape').toHaveAttribute('data-lid', 'closed');
    await page.keyboard.press('Enter');
    await expect(page.locator('.advent-sheet')).toBeVisible();
    await expect(present(page), 'every door open: the key lifts the lid too').toHaveAttribute('data-lid', 'open');
    await page.locator('.advent-sheet').getByRole('button', { name: 'Close Advent Calendar' }).click();
    await expect(page.locator('.advent-sheet')).toHaveCount(0);
    await expect(present(page), 'closed after the close button').toHaveAttribute('data-lid', 'closed');
    await opened.click();
    await expect(present(page)).toHaveAttribute('data-lid', 'open');
    await opened.click();
    await expect(page.locator('.advent-sheet'), 'a click while the sheet shows closes it').toHaveCount(0);
    await expect(present(page), 'and closes the lid').toHaveAttribute('data-lid', 'closed');
  });
});

test('a click shows the sheet before the next task and marks the door opened well inside the lid’s 0.7 s', async () => {
  await launch('2026-12-04', async page => {
    await expect(present(page)).toHaveAttribute('data-lid', 'closed');
    const result = await page.evaluate(async () => {
      const button = document.querySelector<HTMLButtonElement>('.advent-rail-slot .advent-gift')!, start = performance.now();
      button.click();
      await new Promise<void>(resolve => queueMicrotask(resolve));
      const sheetAtOnce = Boolean(document.querySelector('.advent-sheet')), lidAtOnce = document.querySelector('.advent-rail-slot .advent-present')!.getAttribute('data-lid');
      while (!((await window.craftingTable.settingsRead()).value.advent.opened['2026'] ?? []).includes('santa-sled') && performance.now() - start < 5000) await new Promise(resolve => requestAnimationFrame(resolve));
      return { sheetAtOnce, lidAtOnce, openedAfter: performance.now() - start };
    });
    expect(result.sheetAtOnce, 'the sheet does not wait for the lid').toBe(true);
    expect(result.lidAtOnce).toBe('open');
    expect(result.openedAfter, 'the door is saved without waiting for the lid').toBeLessThan(700);
    await page.keyboard.press('Escape');
    await expect(page.locator('.advent-sheet')).toHaveCount(0);
    await expect(present(page)).toHaveAttribute('data-lid', 'closed');
  });
});

test('the snow moves with the ground when the map is panned, and wraps around the window', async () => {
  await launch('2026-12-02', async page => {
    await page.getByRole('button', { name: /^Advent Calendar · door 2/ }).click();
    await expect(page.locator('canvas.advent-snow')).toHaveCount(1);
    await page.keyboard.press('Escape');
    const flakes = () => page.locator('canvas.advent-snow').evaluate((canvas: HTMLCanvasElement) => {
      const scale = devicePixelRatio || 1, width = Math.round(canvas.width / scale), height = Math.round(canvas.height / scale);
      const pixels = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
      const lit = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height && pixels[(Math.round(y * scale) * canvas.width + Math.round(x * scale)) * 4 + 3] > 0;
      const found: [number, number][] = [];
      for (let y = 0; y < height; y += 2) for (let x = 0; x < width; x += 2) if (lit(x, y) && !lit(x - 2, y) && !lit(x, y - 2)) found.push([x, y]);
      return { found, width, height };
    });
    await expect.poll(async () => (await flakes()).found.length).toBeGreaterThan(20);
    const pane = (await page.locator('.react-flow__pane').boundingBox())!, from = { x: pane.x + 300, y: pane.y + 650 }, by = { x: 160, y: -90 };
    const before = await flakes();
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + by.x, from.y + by.y, { steps: 4 });
    const after = await flakes();
    await page.mouse.up();
    const near = (shift: { x: number; y: number }) => after.found.filter(([x, y]) => before.found.some(([oldX, oldY]) => {
      const dx = ((x - oldX - shift.x) % (before.width + 4) + before.width + 4) % (before.width + 4), dy = ((y - oldY - shift.y) % (before.height + 4) + before.height + 4) % (before.height + 4);
      return Math.min(dx, before.width + 4 - dx) <= 6 && Math.min(dy, before.height + 4 - dy) <= 12;
    })).length / after.found.length;
    expect(near(by), 'the flakes went with the ground').toBeGreaterThan(.8);
    expect(near({ x: 0, y: 0 }), 'and did not stay on the window').toBeLessThan(.4);
  });
});

test('a pointer that keeps still on the ground gathers snow on top of the hand, which falls on when it moves', async () => {
  await launch('2026-12-02', async page => {
    await page.getByRole('button', { name: /^Advent Calendar · door 2/ }).click();
    await expect(page.locator('canvas.advent-snow')).toHaveCount(1);
    await page.keyboard.press('Escape');
    const canvas = (await page.locator('canvas.advent-snow').boundingBox())!, pane = (await page.locator('.react-flow__pane').boundingBox())!;
    const pointer = { x: Math.round(pane.x + 300), y: Math.round(pane.y + 650) };
    const onHand = (at: { x: number; y: number }) => page.locator('canvas.advent-snow').evaluate((element: HTMLCanvasElement, hotSpot) => {
      const scale = devicePixelRatio || 1, pixels = element.getContext('2d')!.getImageData(0, 0, element.width, element.height).data, lit = new Set<string>();
      for (let y = hotSpot.y - 24; y < hotSpot.y - 6; y++) for (let x = hotSpot.x - 8; x < hotSpot.x + 8; x++) if (pixels[(Math.round(y * scale) * element.width + Math.round(x * scale)) * 4 + 3] > 0) lit.add(`${x},${y}`);
      return [...lit];
    }, { x: at.x - canvas.x, y: at.y - canvas.y });
    const lyingStill = async (at: { x: number; y: number }) => {
      const before = new Set(await onHand(at));
      await page.waitForTimeout(1000);
      return (await onHand(at)).filter(pixel => before.has(pixel)).length;
    };
    await page.mouse.move(pointer.x, pointer.y);
    await expect.poll(() => lyingStill(pointer), { timeout: 20_000, intervals: [0], message: `snow lies still on top of the hand (canvas ${canvas.width} x ${canvas.height})` }).toBeGreaterThan(0);
    await page.mouse.move(pointer.x + 200, pointer.y, { steps: 4 });
    await expect.poll(() => lyingStill(pointer), { timeout: 5_000, intervals: [0], message: 'the snow fell on' }).toBe(0);
  }, { ACT_TEST_ADVENT_SNOW_SEED: '2' });
});

test('the slot is the rail’s last; only Settings switches the calendar off, and then the rail is as out of season', async () => {
  await launch('2026-12-02', async page => {
    await expect(page.getByRole('button', { name: 'Disable Advent Calendar' })).toHaveCount(0);
    expect(await railSlots(page)).toEqual([...RAIL_SLOTS, 'seasonal']);
    const inSeason = await railHeight(page);
    await page.getByRole('button', { name: /^Advent Calendar · door 2/ }).click();
    await expect(page.locator('canvas.advent-snow')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('treeitem', { name: 'Advent Calendar', exact: true }).click();
    await expect(page.getByRole('switch', { name: 'Snow' })).toBeChecked();
    await expect(page.getByText('1 door is still closed.')).toBeVisible();
    await page.getByRole('switch', { name: 'Advent Calendar' }).click();
    await page.getByRole('button', { name: 'Save settings' }).click();
    await expect.poll(async () => (await settings(page)).value.advent.enabled).toBe(false);
    if (await page.getByRole('button', { name: 'Close settings' }).count()) await page.getByRole('button', { name: 'Close settings' }).click();
    await expect(page.getByRole('button', { name: /^Advent Calendar/ })).toHaveCount(0);
    await expect(page.locator('canvas.advent-snow')).toHaveCount(0);
    expect(await railSlots(page)).toEqual([...RAIL_SLOTS]);
    expect(await railHeight(page)).toBe(inSeason - 52);
  });
});

test('in season the number keys still hit the same slots, and none of them the calendar’s', async () => {
  await launch('2026-12-02', async page => {
    await page.keyboard.press(railKey('settings'));
    await expect(page.getByRole('button', { name: 'Close settings' })).toBeVisible();
    await page.getByRole('button', { name: 'Close settings' }).click();
    await page.keyboard.press(railKey('todos'));
    await expect(page.getByRole('form', { name: 'To-dos' })).toHaveAttribute('data-open', 'true');
    await page.keyboard.press(railKey('todos'));
    await expect(page.getByRole('form', { name: 'To-dos' })).toHaveAttribute('data-open', 'false');
    for (const key of ['8', '9']) await page.keyboard.press(key);
    await expect(page.locator('.advent-sheet')).toHaveCount(0);
    await expect(present(page)).toHaveAttribute('data-lid', 'closed');
  });
});

test('the map menu has Christmas with the snow tick and Open Advent Calendar', async () => {
  await launch('2026-12-02', async page => {
    await page.getByRole('button', { name: /^Advent Calendar · door 2/ }).click();
    await page.keyboard.press('Escape');
    await page.locator('.react-flow__pane').click({ button: 'right', position: { x: 400, y: 300 } });
    await page.getByRole('menuitem', { name: 'Christmas' }).hover();
    await page.getByRole('menuitemradio', { name: 'Snow' }).click();
    await expect.poll(async () => (await settings(page)).value.advent.switchedOff).toEqual(['snow']);
    await page.locator('.react-flow__pane').click({ button: 'right', position: { x: 400, y: 300 } });
    await page.getByRole('menuitem', { name: 'Christmas' }).hover();
    await page.getByRole('menuitem', { name: 'Open Advent Calendar' }).click();
    await expect(page.locator('.advent-sheet')).toBeVisible();
    await expect(present(page), 'the sheet from the menu lifts the lid too').toHaveAttribute('data-lid', 'open');
    const sheet = (await page.locator('.advent-sheet').boundingBox())!, rail = (await page.locator('.tool-rail').boundingBox())!;
    expect(sheet.x).toBeGreaterThan(rail.x + rail.width);
  });
});

visualTest.describe('the calendar slot with an item open and on the Undermap', () => {
  visualTest.use({ launchEnv: { ACT_TEST_ADVENT_DATE: '2026-12-02' } });
  visualTest('the slot shows and opens the sheet over an open item, goes with the docked rail, and shows on the Undermap', async ({ visual: { page } }) => {
    const slot = page.locator('.advent-rail-slot'), gift = slot.getByRole('button');
    await page.evaluate(async () => {
      const view = await window.craftingTable.viewRead();
      await window.craftingTable.viewWrite({ ...view, itemViewBounds: { ...(view.itemViewBounds ?? {}), agent: { x: 12, y: 12, width: 1200, height: 760 } } });
    });
    await page.reload(); await expect(gift).toBeVisible();
    await page.getByRole('article', { name: 'Claude · implementation', exact: true }).click();
    await expect(page.locator('.item-view:not([hidden])')).toHaveCount(1);
    await expect.poll(() => slot.evaluate(element => element.getBoundingClientRect().right), 'docked with the rail').toBeLessThan(0);
    await page.evaluate(async () => {
      const view = await window.craftingTable.viewRead();
      const itemViewBounds = { ...(view.itemViewBounds ?? {}) }; delete itemViewBounds.agent;
      await window.craftingTable.viewWrite({ ...view, itemViewBounds });
    });
    await page.reload(); await expect(gift).toBeVisible();
    await page.getByRole('article', { name: 'Claude · implementation', exact: true }).click();
    await expect(page.locator('.item-view:not([hidden])')).toHaveCount(1);
    await gift.click();
    await expect(page.locator('.advent-sheet')).toBeVisible();
    await expect(page.locator('.item-view:not([hidden])'), 'the sheet is a panel, the item stays the one open').toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(page.locator('.advent-sheet')).toHaveCount(0);
    await expect(page.locator('.item-view:not([hidden])')).toHaveCount(1);
    await expect(gift).toBeFocused();
    await page.locator('.item-view:not([hidden]) .item-close').click();
    await expect(page.locator('.item-view:not([hidden])')).toHaveCount(0);
    await page.getByRole('button', { name: 'Go to Undermap' }).click();
    await expect(page.getByRole('button', { name: 'Back to the map' })).toBeVisible();
    await expect(gift).toBeVisible();
    await gift.click();
    await expect(page.locator('.advent-sheet')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.advent-sheet')).toHaveCount(0);
  });
});

/** Plain screenshots for review, written only when ACT_ADVENT_SHOTS names a folder; never compared with a baseline. */
const shots = process.env.ACT_ADVENT_SHOTS;
type Shot = (name: string, clip?: { x: number; y: number; width: number; height: number }) => Promise<unknown>;
const writeShot = (page: Page, theme: string): Shot => (name, clip) => page.screenshot({ path: join(shots!, `${name}-${theme}.png`), ...(clip ? { clip } : {}) });
/** Opens exactly these doors of the 2026 season and sets the gifts' further choices. */
async function openOnly(page: Page, ids: string[], giftOptions: Record<string, unknown> = {}) {
  await page.evaluate(async ({ ids, giftOptions }) => {
    const saved = await window.craftingTable.settingsRead();
    await window.craftingTable.settingsWrite({ expectedRevision: saved.revision, value: { ...saved.value, advent: { ...saved.value.advent, enabled: true, switchedOff: [], opened: { 2026: ids }, giftOptions: { ...saved.value.advent.giftOptions, ...giftOptions } as never } } });
  }, { ids, giftOptions });
}
async function sheetDoor(page: Page, day: number, title: string) {
  await page.locator('.react-flow__pane').click({ button: 'right', position: { x: 300, y: 650 } });
  await page.getByRole('menuitem', { name: 'Christmas' }).hover();
  await page.getByRole('menuitem', { name: 'Open Advent Calendar' }).click();
  await page.locator('.advent-sheet').getByRole('button', { name: `Day ${day}, ${title}` }).click();
}
/** Escape for each open overlay, and no more: an Escape on the bare map zooms it out. */
async function closeAll(page: Page) {
  const open = page.locator('.advent-sheet, .advent-gift-window, .advent-card, .canvas-context, .settings-editor, .rail-panel-sheet:not([inert])');
  for (let i = 0; i < 4 && await open.count(); i++) { await page.keyboard.press('Escape'); await page.waitForTimeout(150); }
}

for (const theme of ['dark', 'light'] as const) visualTest.describe(`screenshots for review, ${theme}`, () => {
  visualTest.use({ launchEnv: { ACT_TEST_ADVENT_DATE: '2026-12-03', ...(theme === 'light' ? { ACT_TEST_APPEARANCE: 'light' } : {}) } });
  visualTest('the calendar, the sheet, the menu and Settings', async ({ visual: { page } }) => {
    visualTest.skip(!shots, 'ACT_ADVENT_SHOTS is not set');
    await mkdir(shots!, { recursive: true });
    const shot = writeShot(page, theme);
    await expect(page.locator('.advent-rail-slot .rail-seasonal-count')).toHaveText('3');
    await shot('calendar-1-rail-slot');
    await page.getByRole('button', { name: /^Advent Calendar · door 3/ }).click();
    await expect(page.locator('.advent-sheet')).toBeVisible();
    await shot('calendar-2-sheet');
    await openOnly(page, ['santa-hats', 'snow', 'christmas-tree-item']);
    await closeAll(page);
    await page.locator('.react-flow__pane').click({ button: 'right', position: { x: 300, y: 600 } });
    await page.getByRole('menuitem', { name: 'Christmas' }).hover();
    await expect(page.getByRole('menuitemradio', { name: 'Snow' })).toBeVisible();
    await shot('calendar-3-christmas-submenu');
    await closeAll(page);
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('treeitem', { name: 'Advent Calendar', exact: true }).click();
    await expect(page.getByRole('switch', { name: 'Snow' })).toBeVisible();
    await shot('calendar-4-settings-advent-calendar');
  });
});

for (const theme of ['dark', 'light'] as const) visualTest.describe(`gift screenshots for review, ${theme}`, () => {
  visualTest.use({ launchEnv: { ACT_TEST_ADVENT_DATE: '2026-12-24', ...(theme === 'light' ? { ACT_TEST_APPEARANCE: 'light' } : {}) } });
  visualTest('one picture per ready gift', async ({ visual: { page } }) => {
    visualTest.setTimeout(180_000);
    visualTest.skip(!shots, 'ACT_ADVENT_SHOTS is not set');
    await mkdir(shots!, { recursive: true });
    const shot = writeShot(page, theme), settle = () => page.waitForTimeout(1200);
    await page.evaluate(async () => { const { state } = await window.craftingTable.workspaceRead(); await window.craftingTable.workspaceApply({ commandId: crypto.randomUUID(), expectedRevision: state.revision, actor: { kind: 'provider', id: 'advent-shots' }, commands: [{ type: 'node.update', id: 'agent', activity: 'working', attention: 'none', summary: 'Claude is working', helpers: 1 }] }); });
    await page.getByRole('slider', { name: 'Map zoom' }).fill('1');

    await openOnly(page, ['santa-hats'], { 'christmas-greeting': { off: true } });
    if (await page.locator('.advent-greeting').count()) await page.keyboard.press('Shift');
    await expect(page.locator('.advent-greeting')).toHaveCount(0);
    await page.getByRole('slider', { name: 'Map zoom' }).fill('1.35');
    const card = page.locator('[data-item-id="agent"]');
    await expect(card.locator('.working-mark > i > span').first()).toBeAttached();
    const box = (await card.boundingBox())!;
    const png = (await page.screenshot({ clip: { x: Math.max(0, box.x - 16), y: Math.max(0, box.y + box.height - 60), width: box.width + 32, height: 76 } })).toString('base64');
    const doubled = await page.evaluate(async source => {
      const image = new Image(); image.src = `data:image/png;base64,${source}`; await image.decode();
      const canvas = document.createElement('canvas'); canvas.width = image.width * 2; canvas.height = image.height * 2;
      const context = canvas.getContext('2d')!; context.imageSmoothingEnabled = false; context.drawImage(image, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/png').split(',')[1];
    }, png);
    await writeFile(join(shots!, `day-01-santa-hats-at-2x-${theme}.png`), Buffer.from(doubled, 'base64'));
    await page.getByRole('slider', { name: 'Map zoom' }).fill('1');

    const map: [number, string, string[], Record<string, unknown>?][] = [
      [2, 'snow', ['snow']],
      [5, 'christmas-plot-colour', ['christmas-plot-colour'], { 'christmas-plot-colour': { ids: (await page.evaluate(async () => (await window.craftingTable.workspaceRead()).plots?.list.map(plot => plot.id) ?? [])) } }],
      [6, 'advent-wreath', ['advent-wreath']],
      [7, 'christmas-project-colour', ['christmas-project-colour'], { 'christmas-project-colour': { ids: ['billing'] } }],
      [9, 'christmas-chrome', ['christmas-chrome']],
      [12, 'fairy-lights', ['fairy-lights']],
      [20, 'snow-settles', ['snow-settles']],
    ];
    for (const [day, id, opened, options] of map) {
      await openOnly(page, opened, options); await settle();
      await shot(`day-${String(day).padStart(2, '0')}-${id}`);
    }

    await openOnly(page, ['candy-cane-cursor']); await settle();
    for (let step = 0; step < 12; step++) await page.mouse.move(300 + step * 40, 500 - step * 10, { steps: 2 });
    await shot('day-10-candy-cane-cursor-crumbs');

    await openOnly(page, ['cocoa-break']); await settle();
    await page.locator('.reminders-tool .rail-panel-toggle').click();
    await settle();
    await shot('day-14-cocoa-break');
    await closeAll(page);

    const windows: [number, string, string][] = [[13, 'christmas-poem', 'A Christmas poem'], [15, 'tic-tac-toe', 'Tic-tac-toe'], [16, 'morning-stretch', 'Morning stretch'],
      [18, 'rock-paper-scissors', 'Rock paper scissors'], [21, 'fortune-cookie', 'Fortune cookie'], [22, 'memory-game', 'Memory'], [11, 'christmas-video', 'Christmas video']];
    for (const [day, id, title] of windows) {
      await openOnly(page, [id]);
      await sheetDoor(page, day, title);
      await page.locator('.advent-sheet').getByRole('button', { name: 'Start' }).click();
      await settle();
      if (id === 'tic-tac-toe') { await page.locator('.advent-ttt-tile').first().click(); await settle(); }
      if (id === 'memory-game') { await page.locator('.advent-memory-card').nth(0).click(); await page.locator('.advent-memory-card').nth(1).click(); await page.waitForTimeout(300); }
      await shot(`day-${String(day).padStart(2, '0')}-${id}`);
      await closeAll(page);
    }
  });
});

for (const theme of ['dark', 'light'] as const) visualTest.describe(`map gift screenshots for review, ${theme}`, () => {
  visualTest.use({ launchEnv: { ACT_TEST_ADVENT_DATE: '2026-12-24', ...(theme === 'light' ? { ACT_TEST_APPEARANCE: 'light' } : {}) } });
  visualTest('the greeting, the star and card, the tree, the sled, the snowman and the outfits', async ({ visual: { page } }) => {
    visualTest.setTimeout(180_000);
    visualTest.skip(!shots, 'ACT_ADVENT_SHOTS is not set');
    await mkdir(shots!, { recursive: true });
    const shot = writeShot(page, theme), settle = () => page.waitForTimeout(1200);
    await expect(page.locator('.advent-greeting')).toBeVisible();
    await page.waitForTimeout(900);
    await shot('c6-christmas-greeting');
    await page.keyboard.press('Escape');
    await expect(page.locator('.advent-greeting')).toHaveCount(0);
    await page.getByRole('slider', { name: 'Map zoom' }).fill('1');
    await page.getByRole('button', { name: /^Advent Calendar · door 24/ }).click();
    await expect(page.locator('.advent-sheet')).toBeVisible(); await closeAll(page);
    await expect(page.getByRole('button', { name: 'Open the Christmas card' })).toBeVisible();
    await page.getByRole('button', { name: 'Open the Christmas card' }).click();
    await expect(page.locator('.advent-card')).toBeVisible();
    await settle();
    await shot('day-24-star-and-card');
    await closeAll(page);
    await page.getByRole('article', { name: 'Christmas tree' }).click();
    const tray = page.getByRole('toolbar', { name: 'Decorations' }), art = page.getByRole('application', { name: /Christmas tree/ });
    await expect(art).toBeVisible();
    const box = (await art.boundingBox())!;
    for (const [name, x, y] of [['Red bauble', .5, .8], ['Red bauble', .38, .62], ['Red bauble', .6, .5]] as const) {
      const button = tray.getByRole('button', { name });
      if (await button.isVisible()) await button.click();
      await art.click({ position: { x: box.width * x, y: box.height * y } });
    }
    await settle();
    await shot('day-03-christmas-tree-decorating');
    await page.getByRole('button', { name: 'Back to project' }).click();
    await closeAll(page);
    await settle();
    await shot('day-03-christmas-tree-on-map');
    for (const day of [23, 4, 8]) {
      await page.locator('.react-flow__pane').click({ button: 'right', position: { x: 300, y: 650 } });
      await page.getByRole('menuitem', { name: 'Christmas' }).hover();
      await page.getByRole('menuitem', { name: 'Open Advent Calendar' }).click();
      await page.locator('.advent-sheet').getByRole('button', { name: new RegExp(`^Day ${day}, closed`) }).click();
      await settle(); await closeAll(page);
    }
    await expect(page.getByRole('article', { name: 'Snowman' })).toBeVisible();
    await shot('day-23-snowman');
    await page.getByRole('button', { name: 'Drive Santa’s sled' }).click();
    await expect(page.getByRole('region', { name: 'Driving Santa’s sled' })).toBeVisible();
    await page.keyboard.down('ArrowRight'); await page.waitForTimeout(700);
    await shot('day-04-santa-sled-driving');
    await page.keyboard.up('ArrowRight'); await page.keyboard.press('Escape');
    await page.evaluate(async () => { const { state } = await window.craftingTable.workspaceRead(); await window.craftingTable.workspaceApply({ commandId: crypto.randomUUID(), expectedRevision: state.revision, actor: { kind: 'provider', id: 'advent-shots' }, commands: [{ type: 'node.update', id: 'agent', activity: 'working', attention: 'none', summary: 'Claude is working', helpers: 2 }] }); });
    await page.getByRole('slider', { name: 'Map zoom' }).fill('1.35');
    const card = page.locator('[data-item-id="agent"]');
    await expect(card.locator('.working-mark span[data-outfit]').first()).toBeAttached();
    const agent = (await card.boundingBox())!;
    const png = (await page.screenshot({ clip: { x: Math.max(0, agent.x - 24), y: Math.max(0, agent.y + agent.height - 70), width: agent.width + 48, height: 86 } })).toString('base64');
    const doubled = await page.evaluate(async source => {
      const image = new Image(); image.src = `data:image/png;base64,${source}`; await image.decode();
      const canvas = document.createElement('canvas'); canvas.width = image.width * 2; canvas.height = image.height * 2;
      const context = canvas.getContext('2d')!; context.imageSmoothingEnabled = false; context.drawImage(image, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/png').split(',')[1];
    }, png);
    await writeFile(join(shots!, `day-08-christmas-outfits-at-2x-${theme}.png`), Buffer.from(doubled, 'base64'));
  });
});
