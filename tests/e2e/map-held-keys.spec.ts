import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { test, openTerminal } from './visual-fixture.ts';

const camera = (page: Page) => page.locator('.react-flow__viewport').evaluate(element => {
  const matrix = new DOMMatrix(getComputedStyle(element).transform);
  return { x: matrix.e, y: matrix.f, zoom: matrix.a };
});
const hold = async (page: Page, key: string, ms = 300) => { await page.keyboard.down(key); await page.waitForTimeout(ms); await page.keyboard.up(key); };
const settled = async (page: Page) => { await page.waitForTimeout(150); return camera(page); };

test('W, A, S and D move the map while it has the keyboard, and nothing while typing, with ⌘ or in an open item', async ({ visual: { page } }) => {
  await page.getByRole('slider', { name: 'Map zoom' }).fill('1');
  await page.evaluate(async () => {
    const { state } = await window.craftingTable.workspaceRead();
    await window.craftingTable.workspaceApply({ commandId: crypto.randomUUID(), expectedRevision: state.revision, actor: { kind: 'user', id: 'test' },
      commands: [{ type: 'item.add', id: 'api', resourceId: 'api-resource', pluginId: 'workspace.note', data: { text: 'API compatibility' }, projectId: 'billing', position: { x: 380, y: 520 } }] as never });
  });
  const tile = page.locator('[data-item-id="api"]'), editor = tile.getByRole('textbox', { name: 'Note text' });
  const note = (await tile.boundingBox())!;
  await page.mouse.click(note.x + note.width / 2, note.y + note.height / 2);
  await expect(editor).toBeFocused();
  await expect(page.locator('.item-view:not([hidden])'), 'the note is edited on the map, not opened').toHaveCount(0);
  let before = await camera(page);
  await page.keyboard.type('wasd'); await hold(page, 'd');
  expect(await settled(page), 'typing in a note moves nothing').toEqual(before);
  await expect(editor).toContainText('wasdd');
  await page.keyboard.press('Escape');

  await page.getByRole('slider', { name: 'Map zoom' }).focus();
  before = await settled(page);
  await hold(page, 'w');
  expect(await settled(page), 'a field on the map keeps the keys').toEqual(before);

  await openTerminal(page);
  before = await settled(page);
  await page.keyboard.type('wasd'); await hold(page, 'w');
  await expect(page.locator('.xterm-accessibility-tree')).toContainText('wasdw');
  expect(await settled(page), 'typing in an open terminal moves nothing').toEqual(before);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await hold(page, 'a');
  expect(await settled(page), 'an open item ignores the keys').toEqual(before);
  await page.locator('.item-view:not([hidden]) .item-close').click();
  await expect(page.locator('.item-view:not([hidden])')).toHaveCount(0);

  await page.mouse.click(100, 650);
  before = await settled(page);
  await hold(page, 'w');
  let after = await settled(page);
  expect(after.y, 'W shows what is above').toBeGreaterThan(before.y + 50); expect(after.x).toBe(before.x); expect(after.zoom).toBe(before.zoom);
  before = after; await hold(page, 's'); after = await settled(page);
  expect(after.y, 'S shows what is below').toBeLessThan(before.y - 50); expect(after.x).toBe(before.x);
  before = after; await hold(page, 'a'); after = await settled(page);
  expect(after.x, 'A shows what is left').toBeGreaterThan(before.x + 50); expect(after.y).toBe(before.y);
  before = after; await hold(page, 'd'); after = await settled(page);
  expect(after.x, 'D shows what is right').toBeLessThan(before.x - 50); expect(after.y).toBe(before.y);

  before = await camera(page);
  await page.keyboard.down('d');
  await page.waitForTimeout(250); const early = await camera(page);
  await page.waitForTimeout(400); const late = await camera(page);
  await page.keyboard.up('d');
  expect(early.x, 'a held key moves').toBeLessThan(before.x);
  expect(late.x, 'and keeps moving').toBeLessThan(early.x - 100);
  const released = await settled(page);
  expect(await settled(page), 'releasing stops at once').toEqual(released);
  const saved = () => page.evaluate(async () => (await window.craftingTable.viewRead()).camera);
  await expect.poll(async () => { const camera = await saved(); return camera && Math.round(camera.x) === Math.round(released.x) && Math.round(camera.y) === Math.round(released.y); }, { message: 'the saved view is where the key pan ended' }).toBe(true);

  await page.keyboard.down('d'); await page.waitForTimeout(150);
  await page.mouse.down(); await page.mouse.up();
  const pressed = await settled(page);
  await page.keyboard.down('d'); await page.waitForTimeout(200);
  expect(await settled(page), 'a pointer press stops a held key, and its repeats do not start it again').toEqual(pressed);
  await page.keyboard.up('d');

  await page.keyboard.down('a'); await page.waitForTimeout(150);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  const blurred = await settled(page);
  expect(await settled(page), 'the window losing focus stops a held key').toEqual(blurred);
  await page.keyboard.up('a');

  before = await camera(page);
  await page.keyboard.down('ControlOrMeta'); await page.keyboard.down('s'); await page.waitForTimeout(300);
  await page.keyboard.up('s'); await page.keyboard.up('ControlOrMeta');
  expect(await settled(page), '⌘S does not pan').toEqual(before);
});

test('Q zooms the map in and E out around the centre of the view, and the view is saved once, after the keys are released', async ({ visual: { page } }) => {
  await page.getByRole('slider', { name: 'Map zoom' }).fill('1');
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const saved = () => page.evaluate(async () => (await window.craftingTable.viewRead()).camera);
  await expect.poll(async () => (await saved())?.zoom, { message: 'the slider zoom is saved' }).toBeCloseTo(1, 2);
  const pane = (await page.locator('.react-flow').boundingBox())!, centre = { x: pane.width / 2, y: pane.height / 2 };
  const atCentre = (view: { x: number; y: number; zoom: number }) => ({ x: (centre.x - view.x) / view.zoom, y: (centre.y - view.y) / view.zoom });

  let before = await settled(page);
  await page.keyboard.down('q'); await page.waitForTimeout(300);
  const held = await camera(page);
  expect(held.zoom, 'a held Q zooms in').toBeGreaterThan(before.zoom);
  expect((await saved())?.zoom, 'nothing is saved while the key is held').toBeCloseTo(before.zoom, 2);
  await page.keyboard.up('q');
  let after = await settled(page);
  expect(after.zoom).toBeGreaterThan(before.zoom * 1.1); expect(after.zoom).toBeLessThanOrEqual(1.35);
  expect(atCentre(after).x, 'the point at the centre stays put').toBeCloseTo(atCentre(before).x, 0);
  expect(atCentre(after).y).toBeCloseTo(atCentre(before).y, 0);
  await expect.poll(async () => (await saved())?.zoom, { message: 'the view is saved where the zoom ended' }).toBeCloseTo(after.zoom, 4);
  expect(await settled(page), 'releasing stops at once').toEqual(after);

  before = after;
  await hold(page, 'e', 600);
  after = await settled(page);
  expect(after.zoom, 'a held E zooms out').toBeLessThan(before.zoom * .8);
  expect(atCentre(after).x).toBeCloseTo(atCentre(before).x, 0); expect(atCentre(after).y).toBeCloseTo(atCentre(before).y, 0);
  await expect.poll(async () => (await saved())?.zoom).toBeCloseTo(after.zoom, 4);

  before = after;
  await page.keyboard.down('w'); await page.keyboard.down('q'); await page.waitForTimeout(300);
  await page.keyboard.up('q'); await page.keyboard.up('w');
  after = await settled(page);
  expect(after.zoom, 'W and Q held zoom and move together').toBeGreaterThan(before.zoom);
  expect(atCentre(after).y, 'and W shows what is above').toBeLessThan(atCentre(before).y - 20);

  await page.getByRole('slider', { name: 'Map zoom' }).fill('1.35');
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  before = await settled(page);
  await expect.poll(async () => (await saved())?.zoom).toBeCloseTo(1.35, 4);
  // A different camera written behind the map shows whether the next key hold saves the view: a save replaces it.
  const marker = { x: before.x + 1234, y: before.y - 567, zoom: 1.35 };
  await page.evaluate(async camera => window.craftingTable.viewWrite({ ...(await window.craftingTable.viewRead()), camera }), marker);
  await hold(page, 'q');
  expect(await settled(page), 'at the largest zoom Q moves nothing').toEqual(before);
  await page.waitForTimeout(150);
  expect(await saved(), 'and saves nothing').toEqual(marker);

  await page.keyboard.down('w'); await page.keyboard.down('q'); await page.waitForTimeout(300);
  expect(await saved(), 'W held beside Q at the largest zoom saves nothing while held').toEqual(marker);
  await page.keyboard.up('q'); await page.keyboard.up('w');
  after = await settled(page);
  expect(after.y, 'and still moves the map').toBeGreaterThan(before.y + 50); expect(after.zoom).toBe(before.zoom);
  await expect.poll(async () => { const camera = await saved(); return camera && Math.round(camera.x) === Math.round(after.x) && Math.round(camera.y) === Math.round(after.y); },
    { message: 'the view is saved where the keys were released' }).toBe(true);
});
