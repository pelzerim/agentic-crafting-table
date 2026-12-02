import { test, expect, _electron as electron } from '@playwright/test';
import { mkdtemp, mkdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { connectWorkspace } from '../../packages/workspace-service/client.ts';
import { connectSupervisor } from '../../packages/session-runtime/client.ts';
import { exitWithoutShutdown } from './exit-without-shutdown.ts';

const NOTE = 'The subagent "Find the callers" (fixture-subagent) was moved to its own agent on the map. Do not wait for it, do not redo or continue its work, and stop it if it is still running. Its results will come from that agent.';

test('AGENT-HANDOFF-01: a finished subagent of the scripted agent moves to the map from the item menu; the view offers it in its gutter and Session menu', async () => {
  test.setTimeout(180_000);
  const directory = await mkdtemp(join(tmpdir(), 'craft-subagent-handoff-')), bin = join(directory, 'bin'), cwd = join(directory, 'repo'), claude = join(directory, 'claude'), log = join(directory, 'input.log');
  await mkdir(bin); await mkdir(cwd); await writeFile(log, '');
  await writeFile(join(bin, 'claude'), `#!${process.execPath}\nimport ${JSON.stringify(pathToFileURL(resolve('tests/fixtures/native-agent.mjs')).href)};\n`, { mode: 0o700 });
  const projectId = randomUUID(), nodeId = randomUUID(), sessionId = randomUUID();
  // A new agent's native session id is its launch id: its subagents folder is written for it before it starts.
  // Two subagents: the scripted agent's own background one, which its hooks start and stop (so it is known to have finished),
  // and one nothing is known about, last written an hour ago, which may still be running.
  const folder = join(claude, 'projects', '-repo', sessionId, 'subagents'), line = (type: string, content: unknown) => JSON.stringify({ type, message: { content }, timestamp: new Date().toISOString(), isSidechain: true });
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, 'agent-fixture-subagent.meta.json'), JSON.stringify({ agentType: 'general-purpose', description: 'Find the callers', toolUseId: 'toolu_fixture', requestShape: 'background' }));
  await writeFile(join(folder, 'agent-fixture-subagent.jsonl'), [line('user', 'Find the callers of parseConfig'), line('assistant', [{ type: 'text', text: 'Two callers.' }])].join('\n') + '\n');
  await writeFile(join(folder, 'agent-afixture02.meta.json'), JSON.stringify({ agentType: 'general-purpose', description: 'Quiet work' }));
  await writeFile(join(folder, 'agent-afixture02.jsonl'), line('user', 'Do the quiet work') + '\n');
  const hourAgo = new Date(Date.now() - 60 * 60_000);
  await utimes(join(folder, 'agent-afixture02.jsonl'), hourAgo, hourAgo);
  const app = await electron.launch({ args: ['.'], env: { ...process.env, ACT_TEST_DATA_DIR: directory, CLAUDE_CONFIG_DIR: claude, SHELL: '/bin/sh', PATH: `${bin}:${process.env.PATH}`, AGENT_FIXTURE_INPUT_LOG: log, AGENT_FIXTURE_DRAFT: '' } });
  try {
    const page = await app.firstWindow();
    await page.getByRole('button', { name: 'Create your first project' }).waitFor();
    await page.evaluate(async input => {
      let state = (await window.craftingTable.workspaceRead()).state;
      await window.craftingTable.workspaceApply({ commandId: crypto.randomUUID(), expectedRevision: state.revision, actor: { kind: 'user', id: 'test' }, commands: [{ type: 'project.create', id: input.projectId, title: 'Handoff project', summary: 'BILLING_BRIEF', position: { x: 300, y: 200 } }] });
      state = (await window.craftingTable.workspaceRead()).state;
      await window.craftingTable.resourceCreate({ requestId: input.sessionId, nodeId: input.nodeId, resourceId: crypto.randomUUID(), expectedRevision: state.revision, projectId: input.projectId, title: 'Claude', position: { x: 600, y: 200 }, pluginId: 'agent.session', data: { cwd: input.cwd, provider: 'claude', model: 'opus' } });
    }, { projectId, nodeId, sessionId, cwd });
    const terminal = async () => (await page.evaluate(id => window.craftingTable.sessionRead(id), sessionId)).chunks.map(chunk => chunk.data).join('');
    await expect.poll(terminal).toContain('NATIVE_IDLE:');
    await page.evaluate(id => window.craftingTable.sessionInput(id, 'background\r'), sessionId);
    await expect.poll(terminal).toContain('BACKGROUND_WAITING');
    // Its turn ended with background work still running: it is at rest, so a moved subagent's note is typed to it at once
    // rather than waiting in its queue for that work to end.
    await page.evaluate(id => window.craftingTable.runtimeRun({ action: 'agent.subagents', nodeId: id, arguments: { operation: 'move', agentId: 'afixture02' } }), nodeId);
    await expect.poll(() => readFile(log, 'utf8'), { timeout: 30_000 }).toContain('The subagent "Quiet work" (afixture02) was moved to its own agent on the map.');
    await page.evaluate(id => window.craftingTable.sessionInput(id, 'background-done\r'), sessionId);
    await expect.poll(terminal).toContain('BACKGROUND_DONE');
    const agents = () => page.evaluate(async () => { const { state } = await window.craftingTable.workspaceRead(); return state.nodes.filter(node => state.resources.some(resource => resource.id === node.resourceId && resource.pluginId === 'agent.session')).map(node => node.title); });

    // The view: the gutter button counts no known running subagent; its tooltip names the one that may still run and the
    // finished one; its popover says so in one line and keeps each under its own closed group.
    await page.locator(`[data-item-id="${nodeId}"]`).first().click();
    const view = page.locator(`[data-expanded-item-id="${nodeId}"]`);
    await expect(view).toBeVisible();
    const button = view.getByRole('button', { name: 'Subagents: 0 running' });
    await expect(button).toBeVisible();
    await button.hover();
    await expect(view.getByRole('tooltip')).toHaveText('Subagents · none running, 1 may still be running, 1 finished');
    await expect(button).not.toHaveAttribute('title');
    await button.click();
    const popover = page.getByRole('dialog', { name: 'Subagents of Claude' });
    await expect(popover.getByText('None running, 1 may still be running, 1 finished.')).toBeVisible();
    await expect(popover.getByText('Quiet work')).toHaveCount(0);
    const mayRun = popover.getByRole('button', { name: 'May still be running · 1' });
    await expect(mayRun).toHaveAttribute('aria-expanded', 'false');
    const finished = popover.getByRole('button', { name: 'Finished · 1' });
    await expect(finished).toHaveAttribute('aria-expanded', 'false');
    await expect(popover.getByText('Find the callers')).toHaveCount(0);
    await finished.click();
    await expect(popover.getByText('Find the callers')).toBeVisible();
    await expect(popover.getByText(/^finished \d\d:\d\d$/)).toBeVisible();
    await finished.press('ArrowLeft');
    await expect(popover.getByText('Find the callers')).toHaveCount(0);
    // The one that may still run shows once its group is opened, and moves from there.
    await mayRun.click();
    await expect(popover.getByText('Quiet work')).toBeVisible();
    await expect(popover.getByText('may still be running', { exact: true })).toBeVisible();
    await popover.getByRole('button', { name: 'Move to the map' }).click();
    await expect.poll(async () => (await agents()).filter(title => title === 'Quiet work').length, { timeout: 25_000 }).toBe(2);
    await expect(popover).toHaveCount(0);
    // The Session menu lists it under its entry.
    await page.getByRole('button', { name: 'Agent session menu' }).click();
    await page.getByRole('menuitem', { name: 'Move a subagent to the map' }).click();
    await expect(page.getByRole('group', { name: 'Move a subagent to the map' }).getByRole('menuitem', { name: /Quiet work/ })).toHaveCount(0);
    await page.getByRole('group', { name: 'Move a subagent to the map' }).getByRole('menuitem', { name: 'May still be running · 1' }).click();
    await expect(page.getByRole('group', { name: 'May still be running · 1' }).getByRole('menuitem', { name: /Quiet work.*may still be running/ })).toBeVisible();
    await page.getByRole('group', { name: 'Move a subagent to the map' }).getByRole('menuitem', { name: 'Finished · 1' }).click();
    await expect(page.getByRole('group', { name: 'Finished · 1' }).getByRole('menuitem', { name: /Find the callers/ })).toBeVisible();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(view).toBeHidden();

    // The item menu: its submenu row starts the new agent beside the parent; the note goes through the parent's queue,
    // armed, and is typed into it as it waits at its prompt. The scripted agent logs every byte its terminal receives.
    await page.locator(`.react-flow__node[data-id="${nodeId}"]`).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Move a subagent to the map' }).hover();
    await expect(page.getByRole('menuitem', { name: 'Finished · 1' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'May still be running · 1' })).toHaveCount(0);
    await expect(page.getByRole('menuitem', { name: 'Quiet work · may still be running' })).toHaveCount(0);
    await page.getByRole('menuitem', { name: 'Finished · 1' }).click();
    await expect(page.getByRole('menuitem', { name: 'Back' })).toBeVisible();
    await page.getByRole('menuitem', { name: /^Find the callers · finished \d\d:\d\d$/ }).click();
    await expect.poll(agents, { timeout: 25_000 }).toContain('Find the callers');
    await expect.poll(() => readFile(log, 'utf8'), { timeout: 45_000 }).toContain(NOTE);
    expect((await readFile(log, 'utf8')).includes('\x1b'), 'a finished subagent gets no Escape').toBe(false);
    // Switched off in Settings → Agents, the view's button and the item menu's entry go at once, and with the queue off too
    // the view has no gutter.
    const setAgentView = (agentView: Record<string, boolean> | undefined) => page.evaluate(async value => {
      const current = await window.craftingTable.settingsRead();
      const next = { ...current.value } as Record<string, unknown>; if (value) next.agentView = value; else delete next.agentView;
      await window.craftingTable.settingsWrite({ expectedRevision: current.revision, value: next as never });
    }, agentView);
    await setAgentView({ subagents: false, messageQueue: false });
    await page.locator(`[data-item-id="${nodeId}"]`).first().click();
    await expect(view).toBeVisible();
    await expect(view.locator('.agent-messages-gutter')).toHaveCount(0);
    await expect(view.getByRole('button', { name: /^Subagents:/ })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await setAgentView(undefined);
    const link = await page.evaluate(async id => { const { state } = await window.craftingTable.workspaceRead(); const child = state.nodes.find(node => node.title === 'Find the callers')!; return state.links.some(entry => entry.sourceId === id && entry.targetId === child.id); }, nodeId);
    expect(link, 'linked to its parent').toBe(true);
  } finally {
    await exitWithoutShutdown(app);
    for (const connect of [() => connectWorkspace(directory), () => connectSupervisor(join(directory, 'runtime'))]) {
      const client = await connect().catch(() => undefined);
      if (client) { const disconnected = once(client, 'disconnected', { signal: AbortSignal.timeout(5000) }); await client.call('admin.shutdown'); await disconnected; client.close(); }
    }
    await rm(directory, { recursive: true, force: true });
  }
});
