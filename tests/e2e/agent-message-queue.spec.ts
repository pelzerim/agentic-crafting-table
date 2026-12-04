import { test, expect, _electron as electron } from '@playwright/test';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { connectWorkspace } from '../../packages/workspace-service/client.ts';
import { connectSupervisor } from '../../packages/session-runtime/client.ts';
import { exitWithoutShutdown } from './exit-without-shutdown.ts';

test('QUEUE-01 … -11: queued messages are added and armed in the corner editor, a turn end sends one, a question holds them, and they survive a reload', async () => {
  test.setTimeout(150_000);
  const directory = await mkdtemp(join(tmpdir(), 'craft-agent-message-queue-')), bin = join(directory, 'bin'), cwd = join(directory, 'repo');
  await mkdir(bin); await mkdir(cwd);
  await writeFile(join(bin, 'claude'), `#!${process.execPath}\nimport ${JSON.stringify(pathToFileURL(resolve('tests/fixtures/native-agent.mjs')).href)};\n`, { mode: 0o700 });
  const app = await electron.launch({ args: ['.'], env: { ...process.env, ACT_TEST_DATA_DIR: directory, SHELL: '/bin/sh', PATH: `${bin}:${process.env.PATH}` } });
  try {
    const page = await app.firstWindow();
    await page.getByRole('button', { name: 'Create your first project' }).waitFor();
    const projectId = randomUUID(), nodeId = randomUUID(), sessionId = randomUUID();
    await page.evaluate(async input => {
      let state = (await window.craftingTable.workspaceRead()).state;
      await window.craftingTable.workspaceApply({ commandId: crypto.randomUUID(), expectedRevision: state.revision, actor: { kind: 'user', id: 'test' }, commands: [{ type: 'project.create', id: input.projectId, title: 'Queue project', summary: 'BILLING_BRIEF', position: { x: 300, y: 200 } }] });
      state = (await window.craftingTable.workspaceRead()).state;
      await window.craftingTable.resourceCreate({ requestId: input.sessionId, nodeId: input.nodeId, resourceId: crypto.randomUUID(), expectedRevision: state.revision, projectId: input.projectId, title: 'Claude', position: { x: 600, y: 200 }, pluginId: 'agent.session', data: { cwd: input.cwd, provider: 'claude', model: 'opus' } });
    }, { projectId, nodeId, sessionId, cwd });
    const terminal = async () => (await page.evaluate(id => window.craftingTable.sessionRead(id), sessionId)).chunks.map(chunk => chunk.data).join('');
    const type = (data: string) => page.evaluate(input => window.craftingTable.sessionInput(input.sessionId, input.data), { sessionId, data });
    await expect.poll(terminal).toContain('NATIVE_IDLE:');
    // With ACT_QUEUE_SHOTS=<folder> the journey saves plain screenshots in light and dark, for a person to look at; they are
    // never compared with anything.
    /** The corner control lies wholly inside the open view, below its terminal; measured in one frame, since the view may
     * still be flying open. */
    const cornerInside = (view: import('@playwright/test').Locator) => expect.poll(() => view.evaluate(frame => {
      const box = (selector: string) => frame.querySelector(selector)!.getBoundingClientRect(), button = box('.agent-messages-button:not(.subagents-button)'), terminal = box('.terminal-content'), outer = frame.getBoundingClientRect();
      return button.bottom <= outer.bottom && button.top >= terminal.bottom;
    })).toBe(true);
    const shots = process.env.ACT_QUEUE_SHOTS;
    const appearance = (value: 'light' | 'dark' | 'system') => page.evaluate(async value => {
      const current = await window.craftingTable.settingsRead();
      await window.craftingTable.settingsWrite({ expectedRevision: current.revision, value: { ...current.value, appearance: value } });
    }, value);
    const shot = async (name: string) => {
      if (!shots) return;
      await mkdir(shots, { recursive: true });
      for (const theme of ['light', 'dark'] as const) {
        await appearance(theme);
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        await page.waitForTimeout(150);
        await page.screenshot({ path: join(shots, `${name}-${theme}.png`) });
      }
      await appearance('system');
    };

    const open = async () => {
      const view = page.locator(`[data-expanded-item-id="${nodeId}"]`);
      if (!await view.isVisible()) await page.locator(`[data-item-id="${nodeId}"]`).first().click();
      await expect(view).toBeVisible();
      return view;
    };
    let view = await open();
    // Nothing queued: one faint glyph, no number.
    const corner = view.getByRole('button', { name: 'Queued messages: none', exact: true });
    await expect(corner).toBeVisible();
    await cornerInside(view);
    await shot('01-empty-corner');
    // Its tooltip shows the moment the pointer is over it, and goes on the press.
    await corner.hover();
    await expect(view.getByRole('tooltip')).toHaveText('Queued messages');
    await expect(corner).not.toHaveAttribute('title');
    await corner.click();
    await expect(view.getByRole('tooltip')).toHaveCount(0);
    const editor = page.getByRole('dialog', { name: 'Queued messages for Claude' });
    await expect(editor).toBeVisible();
    // Back in the terminal with the editor still open, Shift+Escape closes the view and never reaches the agent as an Escape.
    await view.locator('.xterm-helper-textarea').focus();
    await expect(editor).toBeVisible();
    await page.keyboard.press('Shift+Escape');
    await expect(page.locator('.map-area')).not.toHaveAttribute('data-focus', /.+/);
    await page.waitForTimeout(300);
    expect(await terminal(), 'the terminal echoes an Escape it receives as ^[').not.toContain('^[');
    view = await open(); await corner.click();
    await expect(editor).toBeVisible();
    await expect(editor.getByText('Nothing queued.', { exact: false })).toBeVisible();
    // A right click closes the list and leaves the agent open.
    await view.click({ button: 'right', position: { x: 40, y: 12 } });
    await expect(editor).toHaveCount(0);
    await expect(view).toBeVisible();
    await corner.click();
    await expect(editor).toBeVisible();

    // The agent works: a turn is open. Two armed messages wait for it to end.
    await type('work\r');
    await expect.poll(terminal).toContain('WORK_STARTED');
    const composer = editor.getByRole('textbox', { name: 'New queued message' });
    await composer.fill('QUEUED_ONE');
    await composer.press('Meta+Shift+Enter');
    if (shots) {
      // Three queued, one armed: two waiting messages for the pictures, deleted again before the turn ends.
      for (const text of ['LATER_A', 'LATER_B\nwith a second line']) { await composer.fill(text); await composer.press('Meta+Enter'); }
      await expect(view.getByRole('button', { name: 'Queued messages: 3, 1 armed', exact: true })).toBeVisible();
      await shot('03-popover-three-queued-one-armed');
      await page.keyboard.press('Escape');
      await expect(editor).toHaveCount(0);
      await shot('02-corner-three-queued-one-armed');
      await view.getByRole('button', { name: 'Queued messages: 3, 1 armed', exact: true }).click();
      for (const text of ['LATER_A', 'LATER_B']) await editor.getByRole('listitem').filter({ hasText: text }).getByRole('button', { name: 'Delete message', exact: true }).click();
      await expect(view.getByRole('button', { name: 'Queued messages: 1, 1 armed', exact: true })).toBeVisible();
    }
    await composer.fill('QUEUED_TWO');
    await composer.press('Meta+Shift+Enter');
    await expect(editor.getByRole('button', { name: 'QUEUED_ONE', exact: true })).toBeVisible();
    await expect(view.getByRole('button', { name: 'Queued messages: 2, 2 armed', exact: true })).toBeVisible();
    await page.waitForTimeout(3_000);
    expect(await terminal(), 'nothing is typed while the turn is open').not.toContain('RECEIVED:QUEUED_ONE');

    // A simulated turn end: the fixture ends its turn; the first armed message goes, and its own turn end sends the next.
    await type('background-done\r');
    await expect.poll(terminal, { timeout: 20_000 }).toContain('RECEIVED:QUEUED_ONE');
    await expect.poll(terminal, { timeout: 20_000 }).toContain('RECEIVED:QUEUED_TWO');
    expect((await terminal()).indexOf('RECEIVED:QUEUED_ONE')).toBeLessThan((await terminal()).indexOf('RECEIVED:QUEUED_TWO'));
    await expect(editor.getByText('Nothing queued.', { exact: false })).toBeVisible();

    // The agent asks: an armed message is held, and Send now asks first; Keep types nothing.
    await type('wait-for-input\r');
    await expect.poll(terminal).toContain('WAITING_FOR_INPUT');
    await composer.fill('HELD_MESSAGE');
    await composer.press('Meta+Shift+Enter');
    await expect(editor.getByRole('status')).toContainText('Held: Claude is asking you something.');
    await expect(view.getByRole('button', { name: 'Queued messages: 1, 1 held', exact: true })).toBeVisible();
    await cornerInside(view);
    // The row's cue and its three actions share one line.
    const heldRow = editor.getByRole('listitem').filter({ hasText: 'HELD_MESSAGE' });
    const middles = await Promise.all([heldRow.locator('.agent-messages-cue'), heldRow.getByRole('button', { name: 'Send now', exact: true }), heldRow.getByRole('button', { name: 'When finished', exact: true }),
      heldRow.getByRole('button', { name: 'Delete message', exact: true })].map(async part => { const box = (await part.boundingBox())!; return Math.round(box.y + box.height / 2); }));
    expect(Math.max(...middles) - Math.min(...middles)).toBeLessThanOrEqual(2);
    // The list never scrolls sideways: the row's line fits the popover.
    expect(await editor.locator('.agent-messages-list').evaluate(list => list.scrollWidth - list.clientWidth)).toBeLessThanOrEqual(0);
    // No notice covers the popover or the corner control.
    await expect.poll(async () => {
      const covered = [await editor.boundingBox(), await view.locator('.agent-messages-button:not(.subagents-button)').boundingBox()];
      const notices = await page.locator('.workspace-notices > *').evaluateAll(parts => parts.map(part => part.getBoundingClientRect().toJSON() as { x: number; y: number; width: number; height: number }));
      return notices.some(notice => covered.some(part => part && notice.x < part.x + part.width && part.x < notice.x + notice.width && notice.y < part.y + part.height && part.y < notice.y + notice.height));
    }).toBe(false);
    await shot('04-held-banner');
    await editor.getByRole('button', { name: 'Send now', exact: true }).click();
    await expect(editor.getByText('Claude may still be asking. Send anyway?', { exact: true })).toBeVisible();
    await expect(editor.getByRole('button', { name: 'Send anyway', exact: true })).toBeVisible();
    await editor.getByRole('button', { name: 'Keep', exact: true }).click();
    await expect(editor.getByText('Claude may still be asking. Send anyway?', { exact: true })).toHaveCount(0);
    await page.waitForTimeout(4_000);
    expect(await terminal()).not.toContain('RECEIVED:HELD_MESSAGE');

    // A reload keeps the queue: it belongs to the item, kept by the service.
    await page.reload();
    await page.getByRole('button', { name: 'Create your first project' }).or(page.locator(`[data-item-id="${nodeId}"]`)).first().waitFor();
    view = await open();
    await expect(view.getByRole('button', { name: 'Queued messages: 1, 1 held', exact: true })).toBeVisible();
    // The Session menu opens the same editor.
    await page.getByRole('button', { name: 'Agent session menu', exact: true }).click();
    const sessionMenu = page.getByRole('menu', { name: 'Agent session actions' });
    await expect(sessionMenu.getByRole('menuitem', { name: 'Queued messages…', exact: true })).toBeVisible();
    if (shots) {
      // The menu closes on the theme change; it is opened again for each picture.
      for (const theme of ['light', 'dark'] as const) {
        await appearance(theme);
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        if (!await sessionMenu.isVisible()) await page.getByRole('button', { name: 'Agent session menu', exact: true }).click();
        await page.waitForTimeout(150);
        await page.screenshot({ path: join(shots, `05-session-menu-${theme}.png`) });
      }
      await appearance('system');
      if (!await sessionMenu.isVisible()) await page.getByRole('button', { name: 'Agent session menu', exact: true }).click();
    }
    await sessionMenu.getByRole('menuitem', { name: 'Queued messages…', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Queued messages for Claude' }).getByRole('button', { name: 'HELD_MESSAGE', exact: true })).toBeVisible();
    expect(await terminal()).not.toContain('RECEIVED:HELD_MESSAGE');

    // The card mark shows only with its setting on.
    await page.keyboard.press('Escape');
    await view.getByRole('button', { name: 'Back to project', exact: true }).click();
    const card = page.locator(`[data-item-id="${nodeId}"]`).first();
    await expect(card.locator('.card-agent-messages')).toHaveCount(0);
    await page.evaluate(async () => {
      const current = await window.craftingTable.settingsRead();
      await window.craftingTable.settingsWrite({ expectedRevision: current.revision, value: { ...current.value, agentMessagesOnCards: true } });
    });
    const mark = card.getByRole('img', { name: '1 queued message, 1 armed', exact: true });
    await expect(mark).toBeVisible();
    // The card asks (Needs me): its mark is neutral ink, not the pending tone beside the amber line.
    const ink = await page.evaluate(() => { const probe = document.createElement('i'); probe.style.color = 'var(--act-ink-dim)'; document.body.append(probe); const color = getComputedStyle(probe).color; probe.remove(); return color; });
    await expect(mark).toHaveCSS('color', ink);
    await shot('06-card-mark-setting-on');
  } finally {
    await exitWithoutShutdown(app);
    for (const connect of [() => connectWorkspace(directory), () => connectSupervisor(join(directory, 'runtime'))]) {
      const client = await connect().catch(() => undefined);
      if (client) { const disconnected = once(client, 'disconnected', { signal: AbortSignal.timeout(5000) }); await client.call('admin.shutdown'); await disconnected; client.close(); }
    }
    await rm(directory, { recursive: true, force: true });
  }
});
