import { test, expect, _electron as electron } from '@playwright/test';
import type { Page } from '@playwright/test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { connectWorkspace } from '../../packages/workspace-service/client.ts';
import { connectSupervisor } from '../../packages/session-runtime/client.ts';
import { exitWithoutShutdown } from './exit-without-shutdown.ts';

/** The theme gifts of the Advent calendar (docs/advent-calendar.md, Days 5–7, 9, 10, 12, 20) on a pinned date, with their
 * doors opened through the settings write path. */
async function launch(date: string, opened: string[], run: (page: Page) => Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), 'craft-advent-theme-'));
  const { ACT_TEST_ADVENT_DATE: _inherited, ...inherited } = process.env;
  const app = await electron.launch({ args: ['.'], env: { ...inherited, SHELL: '/bin/sh', ACT_TEST_DATA_DIR: directory, ACT_TEST_ADVENT_DATE: date } });
  try {
    const page = await app.firstWindow();
    await expect(page.getByText('Desktop connected')).toBeVisible();
    await page.evaluate(async ids => {
      const saved = await window.craftingTable.settingsRead();
      await window.craftingTable.settingsWrite({ expectedRevision: saved.revision, value: { ...saved.value, advent: { ...saved.value.advent, opened: { 2026: ids } } } });
    }, opened);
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
const advent = async (page: Page) => (await page.evaluate(() => window.craftingTable.settingsRead())).value.advent;

test('Day 6: on the 2nd Advent two candles can be lit, a lit one burns until the day ends, and Hide wreath has Undo', async () => {
  await launch('2026-12-06', ['advent-wreath'], async page => {
    const wreath = page.getByRole('group', { name: 'Advent wreath' });
    await expect(wreath).toBeVisible();
    await expect(wreath.getByRole('button', { name: 'Candle 3, from the 3rd Advent' })).toBeVisible();
    const through = await wreath.evaluate(element => {
      const box = element.getBoundingClientRect(), hit = (x: number, y: number) => document.elementFromPoint(box.left + x, box.top + y);
      return [hit(1, 1), hit(box.width - 1, 1), hit(box.width / 2 + 7, 3)].map(target => Boolean(target?.closest('.advent-wreath')));
    });
    expect(through, 'the ground around the candles and branch is the map').toEqual([false, false, false]);
    const branch = await wreath.locator('.advent-wreath-branch').evaluate(element => {
      const box = element.getBoundingClientRect(), pixel = box.height / 4, hit = (column: number, row: number) => document.elementFromPoint(box.left + (column + .5) * pixel, box.top + (row + .5) * pixel);
      return { clear: Boolean(hit(0, 0)?.closest('.advent-wreath')), needle: Boolean(hit(1, 0)?.closest('.advent-wreath')) };
    });
    expect(branch, 'a clear pixel of the branch is the map; a needle is the wreath').toEqual({ clear: false, needle: true });
    await wreath.getByRole('button', { name: 'Light candle 2' }).click();
    await expect.poll(async () => (await advent(page)).giftOptions?.['advent-wreath']).toEqual({ day: '2026-12-06', lit: [1] });
    await expect(wreath.getByRole('button', { name: 'Candle 2, lit' })).toBeVisible();
    await wreath.locator('.advent-wreath-branch').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Hide wreath' }).click();
    await expect(wreath).toHaveCount(0);
    await expect(page.getByText('Wreath hidden')).toBeVisible();
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect.poll(async () => (await advent(page)).switchedOff).toEqual([]);
    await expect(wreath).toBeVisible();
  });
});

test('Day 9 and Day 10: the rail carries a garland, the map pointer is a candy cane, and its tick is in the map menu', async () => {
  await launch('2026-12-10', ['christmas-chrome', 'candy-cane-cursor'], async page => {
    await expect(page.locator('.tool-rail .advent-rail-garland')).toHaveCount(1);
    await expect.poll(() => page.locator('.react-flow__pane').evaluate(pane => getComputedStyle(pane).cursor)).toMatch(/^url\("data:image\/svg\+xml/);
    await page.locator('.react-flow__pane').click({ button: 'right', position: { x: 400, y: 300 } });
    await page.getByRole('menuitem', { name: 'Christmas' }).hover();
    await page.getByRole('menuitemradio', { name: 'Candy cane cursor' }).click();
    await expect.poll(async () => (await advent(page)).switchedOff).toEqual(['candy-cane-cursor']);
    await expect.poll(() => page.locator('.react-flow__pane').evaluate(pane => getComputedStyle(pane).cursor)).not.toMatch(/^url/);
  });
});

test('Day 20: every card at card zoom carries a snow cap above its face', async () => {
  await launch('2026-12-20', ['snow-settles', 'fairy-lights'], async page => {
    const cards = await page.locator('.react-flow__node .map-card:not(.expanded)').count();
    await expect(page.locator('.advent-snow-cap')).toHaveCount(cards);
  });
});

test('Day 12: links in view carry fairy lights, at most 300 bulbs on the map, dimming in four groups a link', async () => {
  await launch('2026-12-20', ['fairy-lights'], async page => {
    await page.evaluate(async () => {
      const { state } = await window.craftingTable.workspaceRead();
      await window.craftingTable.workspaceApply({ commandId: crypto.randomUUID(), expectedRevision: state.revision, actor: { kind: 'user', id: 'desktop' }, commands: [
        { type: 'item.add', id: 'lit-a', resourceId: 'lit-a-r', pluginId: 'linear.ticket', title: 'Lights A', data: { issueId: 'lit-a' }, position: { x: 200, y: 200 } },
        { type: 'item.add', id: 'lit-b', resourceId: 'lit-b-r', pluginId: 'linear.ticket', title: 'Lights B', data: { issueId: 'lit-b' }, position: { x: 520, y: 200 } },
        { type: 'link.save', link: { id: 'lit-link', sourceId: 'lit-a', targetId: 'lit-b', kind: 'reference', label: '' } },
      ] });
    });
    const strings = page.locator('.advent-fairy-lights');
    await expect(strings.first()).toBeAttached();
    expect(await page.locator('.advent-fairy-lights>g').count()).toBeLessThanOrEqual(await strings.count() * 4);
    expect(await page.locator('.advent-fairy-lights rect').count() / 2).toBeLessThanOrEqual(300);
  });
});

test('Day 9 in an open agent view: the frame-bar garland and the queued-messages corner control and popover do not touch', async () => {
  test.setTimeout(120_000);
  const directory = await mkdtemp(join(tmpdir(), 'craft-advent-queue-')), bin = join(directory, 'bin'), cwd = join(directory, 'repo');
  await mkdir(bin); await mkdir(cwd);
  await writeFile(join(bin, 'claude'), `#!${process.execPath}\nimport ${JSON.stringify(pathToFileURL(resolve('tests/fixtures/native-agent.mjs')).href)};\n`, { mode: 0o700 });
  const { ACT_TEST_ADVENT_DATE: _inherited, ...inherited } = process.env;
  const app = await electron.launch({ args: ['.'], env: { ...inherited, ACT_TEST_DATA_DIR: directory, ACT_TEST_ADVENT_DATE: '2026-12-09', SHELL: '/bin/sh', PATH: `${bin}:${process.env.PATH}` } });
  try {
    const page = await app.firstWindow();
    await page.getByRole('button', { name: 'Create your first project' }).waitFor();
    const projectId = randomUUID(), nodeId = randomUUID(), sessionId = randomUUID();
    await page.evaluate(async input => {
      const saved = await window.craftingTable.settingsRead();
      await window.craftingTable.settingsWrite({ expectedRevision: saved.revision, value: { ...saved.value, advent: { ...saved.value.advent, opened: { 2026: ['christmas-chrome'] } } } });
      let state = (await window.craftingTable.workspaceRead()).state;
      await window.craftingTable.workspaceApply({ commandId: crypto.randomUUID(), expectedRevision: state.revision, actor: { kind: 'user', id: 'test' }, commands: [{ type: 'project.create', id: input.projectId, title: 'Queue project', summary: '', position: { x: 300, y: 200 } }] });
      state = (await window.craftingTable.workspaceRead()).state;
      await window.craftingTable.resourceCreate({ requestId: input.sessionId, nodeId: input.nodeId, resourceId: crypto.randomUUID(), expectedRevision: state.revision, projectId: input.projectId, title: 'Claude', position: { x: 600, y: 200 }, pluginId: 'agent.session', data: { cwd: input.cwd, provider: 'claude', model: 'opus' } });
    }, { projectId, nodeId, sessionId, cwd });
    const view = page.locator(`[data-expanded-item-id="${nodeId}"]`);
    await expect(page.locator(`[data-item-id="${nodeId}"]`).first()).toBeVisible();
    await page.locator(`[data-item-id="${nodeId}"]`).first().click();
    await expect(view).toBeVisible();
    const corner = view.getByRole('button', { name: 'Queued messages: none', exact: true });
    await expect(corner).toBeVisible();
    await expect(view.locator('.advent-frame-garland svg')).toBeVisible();
    const apart = (other: string) => expect.poll(() => page.evaluate(([own, otherSelector]) => {
      const a = document.querySelector(own)!.getBoundingClientRect(), b = document.querySelector(otherSelector)!.getBoundingClientRect();
      return a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
    }, ['.advent-frame-garland svg', other] as const)).toBe(true);
    await apart('.agent-messages-button');
    await corner.click();
    const editor = page.getByRole('dialog', { name: 'Queued messages for Claude' });
    await expect(editor).toBeVisible();
    await apart('[role="dialog"][aria-label="Queued messages for Claude"]');
    const shots = process.env.ACT_ADVENT_SHOTS;
    if (shots) await page.screenshot({ path: join(shots, 'day-09-garland-and-queue-popover.png') });
  } finally {
    await exitWithoutShutdown(app);
    for (const connect of [() => connectWorkspace(directory), () => connectSupervisor(join(directory, 'runtime'))]) {
      const client = await connect().catch(() => undefined);
      if (client) { const disconnected = once(client, 'disconnected', { signal: AbortSignal.timeout(5000) }); await client.call('admin.shutdown'); await disconnected; client.close(); }
    }
    await rm(directory, { recursive: true, force: true });
  }
});
