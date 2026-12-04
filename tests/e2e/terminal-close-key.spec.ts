import { test, expect, _electron as electron } from '@playwright/test';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { connectWorkspace } from '../../packages/workspace-service/client.ts';
import { connectSupervisor } from '../../packages/session-runtime/client.ts';
import { exitWithoutShutdown } from './exit-without-shutdown.ts';

test('Shift+Escape closes an agent\'s view and sends it no Escape, also held down or with a list open; plain Escape reaches it once', async () => {
  test.setTimeout(120_000);
  const directory = await mkdtemp(join(tmpdir(), 'craft-terminal-close-key-')), bin = join(directory, 'bin'), cwd = join(directory, 'repo'), log = join(directory, 'input.log');
  await mkdir(bin); await mkdir(cwd); await writeFile(log, '');
  await writeFile(join(bin, 'claude'), `#!${process.execPath}\nimport ${JSON.stringify(pathToFileURL(resolve('tests/fixtures/native-agent.mjs')).href)};\n`, { mode: 0o700 });
  // The scripted agent logs every byte its terminal receives, so the Escape is seen as it was sent.
  const app = await electron.launch({ args: ['.'], env: { ...process.env, ACT_TEST_DATA_DIR: directory, SHELL: '/bin/sh', PATH: `${bin}:${process.env.PATH}`, AGENT_FIXTURE_INPUT_LOG: log, AGENT_FIXTURE_DRAFT: '' } });
  try {
    const page = await app.firstWindow();
    await page.getByRole('button', { name: 'Create your first project' }).waitFor();
    const projectId = randomUUID(), nodeId = randomUUID(), sessionId = randomUUID();
    await page.evaluate(async input => {
      let state = (await window.craftingTable.workspaceRead()).state;
      await window.craftingTable.workspaceApply({ commandId: crypto.randomUUID(), expectedRevision: state.revision, actor: { kind: 'user', id: 'test' }, commands: [{ type: 'project.create', id: input.projectId, title: 'Terminal project', summary: 'BILLING_BRIEF', position: { x: 300, y: 200 } }] });
      state = (await window.craftingTable.workspaceRead()).state;
      await window.craftingTable.resourceCreate({ requestId: input.sessionId, nodeId: input.nodeId, resourceId: crypto.randomUUID(), expectedRevision: state.revision, projectId: input.projectId, title: 'Claude', position: { x: 600, y: 200 }, pluginId: 'agent.session', data: { cwd: input.cwd, provider: 'claude', model: 'opus' } });
    }, { projectId, nodeId, sessionId, cwd });
    const terminal = async () => (await page.evaluate(id => window.craftingTable.sessionRead(id), sessionId)).chunks.map(chunk => chunk.data).join('');
    const type = (data: string) => page.evaluate(input => window.craftingTable.sessionInput(input.sessionId, input.data), { sessionId, data });
    const received = () => readFile(log, 'utf8');
    await expect.poll(terminal).toContain('NATIVE_IDLE:');

    const map = page.locator('.map-area'), view = page.locator(`[data-expanded-item-id="${nodeId}"]`), input = view.locator('.xterm-helper-textarea');
    const open = async () => {
      await page.locator(`[data-item-id="${nodeId}"]`).first().click();
      await expect(map).toHaveAttribute('data-focus', nodeId);
      await input.focus(); await expect(input).toBeFocused();
    };
    const closed = () => expect(map).not.toHaveAttribute('data-focus', /.+/);
    /** Escapes the agent got by now: a marker typed after them has arrived, so nothing sent before it is still on its way.
     * Sequences such as mouse and terminal reports also start with the byte and are not the key. */
    const escapes = async (marker: string) => {
      await input.focus(); await page.keyboard.type(marker);
      await expect.poll(received).toContain(marker);
      return (await received()).match(/\x1b(?![[\]PO])/g)?.length ?? 0;
    };

    await open();
    expect(await escapes('start;')).toBe(0);
    await page.keyboard.press('Escape');
    expect(await escapes('plain;'), 'plain Escape reaches the agent, once').toBe(1);
    await expect(map).toHaveAttribute('data-focus', nodeId);

    // Held, the key repeats after the view closed: neither the agent nor the map takes the repeats.
    await page.keyboard.down('Shift'); await page.keyboard.down('Escape');
    await closed();
    await expect(map).toHaveAttribute('data-level', 'neighborhood');
    for (let repeat = 0; repeat < 3; repeat++) await page.keyboard.down('Escape');
    await page.waitForTimeout(600);
    await expect(map).toHaveAttribute('data-level', 'neighborhood');
    await page.keyboard.up('Escape'); await page.keyboard.up('Shift');
    await open();
    expect(await escapes('closed;'), 'Shift+Escape never reaches the agent').toBe(1);

    // The find bar gives the focus back to the terminal, where the repeats of the same press would interrupt the agent.
    await page.keyboard.press('Meta+f');
    const find = page.getByRole('search', { name: 'Find in terminal' });
    await expect(find).toBeVisible();
    await page.keyboard.down('Shift'); await page.keyboard.down('Escape');
    await expect(find).toHaveCount(0); await expect(input).toBeFocused();
    for (let repeat = 0; repeat < 3; repeat++) await page.keyboard.down('Escape');
    await page.keyboard.up('Escape'); await page.keyboard.up('Shift');
    await expect(map).toHaveAttribute('data-focus', nodeId);
    expect(await escapes('found;'), 'nor do the repeats after the find bar closed').toBe(1);
    await page.keyboard.press('Escape');
    expect(await escapes('again;'), 'a new press is the agent\'s again').toBe(2);

    // A list open beside the terminal does not hold the key back.
    await view.getByRole('button', { name: 'Queued messages: none', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Queued messages for Claude' })).toBeVisible();
    await input.focus(); await page.keyboard.press('Shift+Escape');
    await closed();
    await open();
    expect(await escapes('listed;')).toBe(2);
  } finally {
    await exitWithoutShutdown(app);
    for (const connect of [() => connectWorkspace(directory), () => connectSupervisor(join(directory, 'runtime'))]) {
      const client = await connect().catch(() => undefined);
      if (client) { const disconnected = once(client, 'disconnected', { signal: AbortSignal.timeout(5000) }); await client.call('admin.shutdown'); await disconnected; client.close(); }
    }
    await rm(directory, { recursive: true, force: true });
  }
});
