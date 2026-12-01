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

const PROMPT = 'This is taking too long. Please speed this up.';

test('AGENT-COFFEE-01: with Ctrl and Alt held the pointer is a cup; a working agent gets Escape and then the prompt, one that is not working gets its notice', async () => {
  test.setTimeout(120_000);
  const directory = await mkdtemp(join(tmpdir(), 'craft-agent-coffee-')), bin = join(directory, 'bin'), cwd = join(directory, 'repo'), log = join(directory, 'input.log');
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
      await window.craftingTable.workspaceApply({ commandId: crypto.randomUUID(), expectedRevision: state.revision, actor: { kind: 'user', id: 'test' }, commands: [{ type: 'project.create', id: input.projectId, title: 'Coffee project', summary: 'BILLING_BRIEF', position: { x: 300, y: 200 } }] });
      state = (await window.craftingTable.workspaceRead()).state;
      await window.craftingTable.resourceCreate({ requestId: input.sessionId, nodeId: input.nodeId, resourceId: crypto.randomUUID(), expectedRevision: state.revision, projectId: input.projectId, title: 'Claude', position: { x: 600, y: 200 }, pluginId: 'agent.session', data: { cwd: input.cwd, provider: 'claude', model: 'opus' } });
    }, { projectId, nodeId, sessionId, cwd });
    const terminal = async () => (await page.evaluate(id => window.craftingTable.sessionRead(id), sessionId)).chunks.map(chunk => chunk.data).join('');
    const type = (data: string) => page.evaluate(input => window.craftingTable.sessionInput(input.sessionId, input.data), { sessionId, data });
    const received = () => readFile(log, 'utf8');
    await expect.poll(terminal).toContain('NATIVE_IDLE:');

    const map = page.locator('.map-area'), card = page.locator(`.react-flow__node[data-id="${nodeId}"]`);
    await expect(card).toBeVisible();
    // The agent works: a turn is open.
    await type('work\r');
    await expect.poll(terminal).toContain('WORK_STARTED');
    await expect.poll(() => page.evaluate(async id => (await window.craftingTable.workspaceRead()).state.nodes.find(node => node.id === id)?.activity, nodeId), { timeout: 10_000 }).toBe('working');

    // Holding the keys turns the pointer into the steaming cup; letting go turns it back.
    const box = (await card.boundingBox())!;
    await page.mouse.move(box.x + box.width * .3, box.y + box.height / 2);
    await page.keyboard.down('Control'); await page.keyboard.down('Alt');
    await page.mouse.move(box.x + box.width * .3 + 1, box.y + box.height / 2);
    await expect(map).toHaveAttribute('data-coffee', 'true');
    expect(await map.evaluate(element => getComputedStyle(element).cursor)).toContain('data:image/svg+xml');
    await page.keyboard.up('Alt'); await page.keyboard.up('Control');
    await expect(map).not.toHaveAttribute('data-coffee', 'true');

    // The pour: the card neither opens nor is selected, and the agent gets Escape, then the prompt and Enter.
    await page.keyboard.down('Control'); await page.keyboard.down('Alt');
    await page.mouse.move(box.x + box.width * .3, box.y + box.height / 2);
    await page.mouse.click(box.x + box.width * .3, box.y + box.height / 2);
    await page.keyboard.up('Alt'); await page.keyboard.up('Control');
    await expect(page.locator(`[data-expanded-item-id="${nodeId}"]`)).toHaveCount(0);
    await expect(page.getByRole('menu')).toHaveCount(0);
    await expect.poll(received, { timeout: 10_000 }).toContain(`\x1b${PROMPT}\r`);
    const bytes = await received();
    expect(bytes.indexOf('work\r')).toBeLessThan(bytes.indexOf(`\x1b${PROMPT}\r`));
    expect(bytes.split(PROMPT).length - 1, 'typed once').toBe(1);
    const moment = await page.evaluate(async id => (await window.craftingTable.workspaceRead()).state.nodes.find(node => node.id === id)?.moment, nodeId);
    expect(moment?.kind).toBe('coffee');
    expect(moment?.along).toBeCloseTo(.3, 1);

    // Once the prompt is answered the agent waits: past the empty cup's 5 seconds, a coffee gets the notice and types nothing.
    await expect.poll(terminal).toContain(`RECEIVED:`);
    await page.waitForTimeout(5_500);
    await page.keyboard.down('Control'); await page.keyboard.down('Alt');
    await page.mouse.move(box.x + box.width * .5, box.y + box.height / 2);
    await page.mouse.click(box.x + box.width * .5, box.y + box.height / 2);
    await page.keyboard.up('Alt'); await page.keyboard.up('Control');
    await expect(page.getByRole('status').filter({ hasText: 'Claude is not working; it needs no coffee.' })).toBeVisible();
    await page.waitForTimeout(4_000);
    expect((await received()).split('\x1b').length - 1, 'no second Escape').toBe(1);
  } finally {
    await exitWithoutShutdown(app);
    for (const connect of [() => connectWorkspace(directory), () => connectSupervisor(join(directory, 'runtime'))]) {
      const client = await connect().catch(() => undefined);
      if (client) { const disconnected = once(client, 'disconnected', { signal: AbortSignal.timeout(5000) }); await client.call('admin.shutdown'); await disconnected; client.close(); }
    }
    await rm(directory, { recursive: true, force: true });
  }
});
