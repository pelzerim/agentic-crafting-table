import { test, expect, _electron as electron } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { boxProjectFolder, remoteWithoutSignIn } from '../../src/resource-plugins/items/remote-box/transfer.ts';
import { connectWorkspace } from '../../packages/workspace-service/client.ts';
import { openProjectPicker } from '../e2e/project-picker.ts';
import { claudeWaitsFor, screenLines } from '../../packages/session-runtime/claude-screens.ts';
import { DatabaseSync } from 'node:sqlite';
import { spawn as spawnProcess } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { connectSupervisor } from '../../packages/session-runtime/client.ts';
import { maskAccountText } from '../../packages/remote-boxes/box-text.ts';
import { CliMachines, cliEnvironment } from '../../packages/remote-boxes/cli-machines.ts';
import { commandArguments, knownHostsLine } from '../../packages/remote-boxes/link.ts';

/**
 * The supervised in-app live acceptance of remote boxes (docs/remote-boxes.md, section 11a): the real app, a real account,
 * real sign-ins. It drives the interface by roles and labels and reads state through the window's box operation only for
 * its assertions. Run it alone, with a person watching: `npm run test:box-live`. It never prints a secret value, the
 * account id or a provider's unmasked error text, and it terminates the box of this run whatever happens.
 */
const scenario = process.env.ACT_BOX_SCENARIO === 'away' ? 'away' : process.env.ACT_BOX_SCENARIO === 'setup-agent' ? 'setup-agent' : process.env.ACT_BOX_SCENARIO === 'board' ? 'board' : 'acceptance';
const live = process.env.ACT_BOX_LIVE === '1', dry = process.env.ACT_BOX_LIVE_DRY === '1', keepOnFailure = process.env.ACT_BOX_KEEP_ON_FAILURE === '1';
const MINUTE = 60_000;
const AGENT = 'Box acceptance agent', PROJECT = 'Box acceptance';
const SECRETS = { claude: 'CLAUDE_CODE_OAUTH_TOKEN', github: 'GH_TOKEN' } as const;
/** A subnet id of the right shape that no account has, so the create fails for the setup agent to fix. */
const MISSING_SUBNET = 'subnet-0f1e2d3c4b5a69788';
/** The existing public pull request the board scenario has the box agent register (ACT_BOX_BOARD_URL); nothing writes to it. */
function boardPull() {
  const url = process.env.ACT_BOX_BOARD_URL ?? '', match = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/([1-9]\d*)$/.exec(url);
  if (!match) throw new Error('Set ACT_BOX_BOARD_URL to an existing public pull request, https://github.com/<owner>/<repo>/pull/<number>.');
  return { url, owner: match[1], repo: match[2], number: Number(match[3]) };
}

function settingsFromEnvironment() {
  const env = process.env, required = (name: string) => { const value = env[name]; if (!value) throw new Error(`Set ${name}.`); return value; };
  const argv = (name: string) => {
    const parsed = JSON.parse(required(name)) as unknown;
    if (!Array.isArray(parsed) || !parsed.length || !parsed.every(part => typeof part === 'string' && part && !part.includes('\n'))) throw new Error(`${name} is a JSON array of arguments.`);
    return parsed as string[];
  };
  if (dry) return { profile: env.ACT_BOX_PROFILE ?? 'dry-profile', region: env.ACT_BOX_REGION ?? 'xx-dry-1', instanceProfile: env.ACT_BOX_INSTANCE_PROFILE ?? 'dry-instance-profile',
    project: env.ACT_BOX_PROJECT ?? resolve('.'), claudeCommand: ['/bin/echo', 'dry-run'], githubCommand: ['/bin/echo', 'dry-run'],
    shots: required('ACT_BOX_SHOTS'), data: required('ACT_BOX_DATA') };
  return { profile: required('ACT_BOX_PROFILE'), region: required('ACT_BOX_REGION'), instanceProfile: required('ACT_BOX_INSTANCE_PROFILE'), project: required('ACT_BOX_PROJECT'),
    claudeCommand: argv('ACT_BOX_CLAUDE_TOKEN_COMMAND'), githubCommand: argv('ACT_BOX_GH_TOKEN_COMMAND'), shots: required('ACT_BOX_SHOTS'), data: required('ACT_BOX_DATA') };
}
/** The run's data folder is a folder of its own, never inside the app's real one. */
function checkDataFolder(folder: string) {
  const data = resolve(folder);
  mkdirSync(data, { recursive: true, mode: 0o700 });
  const real = [join(homedir(), 'Library', 'Application Support', 'agent-crafting-table'), join(homedir(), '.config', 'agent-crafting-table')];
  if (real.some(app => existsSync(app) && (realpathSync(data) + '/').startsWith(realpathSync(app) + '/'))) throw new Error('ACT_BOX_DATA is inside the app\'s real data folder; use a folder of its own.');
  if (readdirSync(data).some(name => name === 'workspace.sqlite')) throw new Error('ACT_BOX_DATA holds a workspace already; use an empty folder for each run.');
  return data;
}

interface BoxView { connects?: number; idleMinutes?: number; id: string; itemId: string; state: string; size: string; error?: string; operation?: { kind: string; startedAt: string; by?: string }; step?: string; failed?: { kind: string }; installLines?: string[];
  lastFailure?: { kind: string; step?: string; error: string }; tools?: { step: string; error: string }; agent?: { launchedAt?: string; error?: string; failedLaunches?: number };
  setup?: { result?: string; reason?: string; doctor?: string[] } }
/** A box that says it failed: the wait ends at once instead of running out. */
class BoxFailed extends Error {}
/** What a failed box says, as the record keeps it: the service masks account and resource ids before it is kept. */
function failureOf(box: BoxView | undefined) {
  if (!box) return undefined;
  const lines = box.installLines?.length ? `; last lines: ${box.installLines.slice(-5).join(' | ')}` : '';
  if (box.failed && !box.operation) return `${box.failed.kind} failed${box.lastFailure?.step ? ` at ${box.lastFailure.step}` : ''}: ${box.error ?? box.lastFailure?.error ?? 'no reason kept'}${lines}`;
  if ((box.agent?.failedLaunches ?? 0) >= 3) return `the agent did not start: ${box.agent?.error ?? ''}`;
  if (box.setup?.result === 'stopped' && !box.agent?.launchedAt) return `the setup stopped; the doctor said: ${(box.setup.doctor ?? []).join(' | ')}`;
  return undefined;
}
type GoalEvents = { events?: { at: string; event: string; detail: string }[]; waitingFor?: { since: string; tasks: { type: string; label?: string }[] } };
/** The service log of the run, its rotated parts first, masked, next to the screenshots, before anyone removes the data
 * folder. */
function keepServiceLog(data: string, shots: string, say: (line: string) => void) {
  const parts = ['service.log.2', 'service.log.1', 'service.log'].map(name => join(data, name)).filter(path => existsSync(path));
  if (!parts.length) { say('no service.log to keep'); return; }
  writeFileSync(join(shots, 'service.log'), parts.map(path => maskAccountText(readFileSync(path, 'utf8'))).join(''), { mode: 0o600 });
  say(`service.log kept at ${join(shots, 'service.log')}`);
}
const boxes = (page: Page) => page.evaluate(async () => await window.craftingTable.runtimeRun({ action: 'box.boxes', nodeId: 'boxes', arguments: { operation: 'list' } as never }) as BoxView[]);
const nodeOf = (page: Page, title: string) => page.evaluate(async title => (await window.craftingTable.workspaceRead()).state.nodes.find(node => node.title === title)?.id, title);

test(scenario === 'away' ? 'supervised in-app live run of a box agent left alone: the app closed during a goal, a resize, the app\'s idle stop'
  : scenario === 'setup-agent' ? 'supervised in-app live run of a box setup agent fixing a create that failed, the cost line and leaving the map'
  : scenario === 'board' ? 'supervised in-app live run of a box agent putting a pull request on the map, and what it is refused' : 'supervised in-app live acceptance of a box agent', async () => {
  if (!live) throw new Error('refusing to run without ACT_BOX_LIVE=1: this makes a real machine in a real account and spends real model runs.');
  test.setTimeout(3 * 60 * MINUTE);
  const settings = settingsFromEnvironment(), data = checkDataFolder(settings.data);
  const pull = scenario === 'board' && !dry ? boardPull() : undefined;
  mkdirSync(settings.shots, { recursive: true });
  let app: ElectronApplication | undefined, page: Page | undefined, boxId: string | undefined, number = 0;
  const say = (line: string) => { console.log(`box-acceptance: ${line}`); };
  const step = async (id: string, seen: string) => {
    number++;
    if (page) await page.screenshot({ path: join(settings.shots, `${String(number).padStart(2, '0')}-${id.toLowerCase()}.png`) }).catch(() => {});
    say(`step ${number} ${id}: ${seen}`);
  };
  /** Waits for `done`, and at every look fails at once when the box of this run says it failed. */
  const poll = async <T,>(read: () => Promise<T>, done: (value: T) => boolean, timeoutMs: number, what: string, watch = true): Promise<T> => {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      if (watch && page && boxId) { const failure = failureOf((await boxes(page).catch(() => [])).find(box => box.id === boxId)); if (failure) throw new BoxFailed(`while waiting for ${what}: ${failure}`); }
      const value = await read().catch(() => undefined as T);
      if (value !== undefined && done(value)) return value;
      if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
      await new Promise(resolve => setTimeout(resolve, 5000));
    }
  };
  const cardSays = (text: string | RegExp, timeoutMs: number) => poll(() => page!.getByRole('article', { name: AGENT }).first().innerText(), said => typeof text === 'string' ? said.includes(text) : text.test(said), timeoutMs, `the card to say ${text}`);
  const terminalSays = (pattern: RegExp, timeoutMs: number) => poll(() => page!.locator('.xterm-accessibility').innerText(), said => pattern.test(said), timeoutMs, `the agent to answer ${pattern}`);
  const sweep = () => { say(`box of this run: ${boxId ?? 'none'}`); sweepCommand(); };
  const sweepCommand = () => say(`to remove anything this run left: ACT_BOX_LIVE=1 node scripts/box-live.mjs sweep --terminate --profile ${settings.profile} --region ${settings.region} --state ${join(data, 'sweep-state')}`);
  /** Terminates the box of this run if it still exists, then closes the app and its service. */
  let cleaning: Promise<void> | undefined, failed = false;
  const cleanUp = () => cleaning ??= (async () => {
    try {
      if (failed && keepOnFailure && boxId) say(`ACT_BOX_KEEP_ON_FAILURE=1: the box ${boxId} is kept for inspection; it costs money until the sweep below removes it.`);
      else if (boxId) {
        // Closed on purpose in the away scenario: the app is started again to terminate the box.
        if (!page) { app = await launchApp().catch(() => undefined); page = await app?.firstWindow().catch(() => undefined); await page?.getByText('Desktop connected').waitFor({ timeout: MINUTE }).catch(() => {}); }
        const current = page ? (await boxes(page).catch(() => [])).find(box => box.id === boxId) : undefined;
        if (!page) say('the app could not be started again to terminate the box; run the sweep below');
        else if (current && current.state !== 'gone') {
          say('cleaning up: terminating the box of this run');
          await page.evaluate(async boxId => { await window.craftingTable.runtimeRun({ action: 'box.boxes', nodeId: 'boxes', arguments: { operation: 'terminate', boxId } as never }); }, boxId).catch(() => {});
          await poll(() => boxes(page!), list => list.find(box => box.id === boxId)?.state === 'gone', 15 * MINUTE, 'the box to be gone', false).catch(() => say('the box was not seen gone; run the sweep below'));
        }
      }
    } finally {
      rmSync(sshFolder, { recursive: true, force: true });
      await app?.close().catch(() => {});
      const service = await connectWorkspace(data).catch(() => undefined);
      if (service) { await service.call('admin.shutdown').catch(() => {}); service.close(); }
      sweep();
    }
  })();
  // ssh's control path must fit in a socket path, so its folder is short: under /tmp, 0700, as the app's own is, never
  // under the data folder.
  const sshFolder = mkdtempSync('/tmp/act-drv-');
  const launchApp = () => electron.launch({ args: ['.'], env: { ...process.env, ACT_TEST_DATA_DIR: data, ACT_BOX_LIVE: '1', ACT_BOX_TEST_TAG: '1', ACT_TEST_ASSISTIVE_TECH: '1' } });
  /** A command on the box as the box user, the way box-live reaches it: ssh with the installation's key and the pinned
   * host key, through the provider's session command, never through the app. */
  const onBox = async (script: string) => {
    const record = page ? (await boxes(page)).find(box => box.id === boxId) as (BoxView & { placement?: { machineId: string }; hostKey?: string }) | undefined : undefined;
    if (!record?.placement || !record.hostKey) throw new Error('the box has no machine or pinned key to reach');
    const knownHosts = join(sshFolder, 'known-hosts');
    writeFileSync(knownHosts, knownHostsLine(record.id, record.hostKey), { mode: 0o600 });
    const args = commandArguments({ keyFile: join(data, 'boxes', 'installation-key'), knownHostsFile: knownHosts, controlPath: join(sshFolder, 'ctl'), localSocket: join(sshFolder, 'sock') },
      { boxId: record.id, machineId: record.placement.machineId, remoteSocket: '/tmp/unused.sock', proxyCommand: new CliMachines({ profile: settings.profile, region: settings.region }).proxyCommand(record.placement.machineId) });
    return new Promise<string>((resolve, reject) => {
      const child = spawnProcess('ssh', args, { stdio: ['pipe', 'pipe', 'pipe'], env: cliEnvironment(process.env) });
      let out = '', err = '';
      child.stdout.on('data', chunk => { out += chunk; }); child.stderr.on('data', chunk => { err = (err + chunk).slice(-2000); });
      child.on('exit', code => code === 0 ? resolve(out) : reject(new Error(`a command on the box failed (${code}): ${err.trim().split('\n').at(-1) ?? ''}`)));
      child.stdin.end(script);
    });
  };
  const goalOf = (nodeId: string) => page!.evaluate(async nodeId => await window.craftingTable.runtimeRun({ action: 'agent.goal', nodeId, arguments: { operation: 'status' } as never }) as GoalEvents & { state: string; stopReason?: string; iterations: number; lastCheck?: { at: string } }, nodeId);
  /** Each instruction from the goal journal, with the time since the one before. */
  const sayInstructions = (goal: GoalEvents & { startedAt?: string }) => {
    let before = Date.parse(goal.startedAt ?? '');
    for (const entry of (goal.events ?? []).filter(item => item.event === 'instructed')) {
      const at = Date.parse(entry.at);
      say(`  ${entry.detail} at ${entry.at}${Number.isFinite(before) ? `, ${Math.round((at - before) / 1000)} s after the one before` : ''}`);
      before = at;
    }
  };
  /** The goal journal's last entries as the box supervisor holds them. */
  const sayGoalEvents = (goal: GoalEvents) => {
    if (goal.waitingFor) say(`the goal waits since ${goal.waitingFor.since} for ${goal.waitingFor.tasks.map(task => task.label ? `${task.type} ${task.label}` : task.type).join('; ')}`);
    say('the goal journal\'s last entries:'); for (const entry of (goal.events ?? []).slice(-12)) say(`  ${entry.at} ${entry.event}: ${entry.detail.slice(0, 200)}`);
  };
  /** What the agents' items say on this computer: their summary and Needs me. */
  const sayNodes = async () => {
    for (const title of [AGENT, 'Box setup']) {
      const node = await page!.evaluate(async title => (await window.craftingTable.workspaceRead()).state.nodes.find(entry => entry.title === title), title).catch(() => undefined) as
        { summary?: string; activity?: string; attention?: string; attentionNote?: string; attentionSources?: Record<string, string>; attentionNotes?: Record<string, string> } | undefined;
      say(node ? `${title}: summary "${node.summary ?? ''}", activity ${node.activity ?? '?'}, attention ${node.attention ?? 'none'}${node.attentionNote ? ` ("${node.attentionNote}")` : ''}, sources ${JSON.stringify(node.attentionSources ?? {})} ${JSON.stringify(node.attentionNotes ?? {})}` : `${title}: no item`);
    }
  };
  /** A goal that ended stopped fails the run with its reason. */
  const expectMet = (goal: { state: string; stopReason?: string; iterations?: number }) => {
    if (goal.state !== 'met') throw new Error(`the goal ended ${goal.state}${goal.stopReason ? ` (${goal.stopReason})` : ''} after ${goal.iterations ?? '?'} instructions`);
  };
  const agentCard = () => page!.getByRole('article', { name: AGENT }).first();
  type AgentNode = { activity?: string; activityAt?: string; turnEndedAt?: string };
  const agentNode = () => page!.evaluate(async title => (await window.craftingTable.workspaceRead()).state.nodes.find(node => node.title === title), AGENT) as Promise<AgentNode | undefined>;
  /** Every prompt the run gives the agent: once its turn has ended, focus its terminal, type, see the text in the input
   * line (clearing and typing again up to three times), press Enter, and see the turn start from its hooks. */
  const typeInAgent = async (text: string) => {
    await poll(agentNode, node => node !== undefined && node.activity !== 'working', 5 * MINUTE, 'the agent to end its turn before it is given a prompt');
    const visible = page!.locator('.terminal-surface:visible');
    const shown = text.replace(/\s+/g, '').slice(-40);
    const inInput = async () => (await visible.locator('.xterm-accessibility').innerText().catch(() => '')).replace(/\s+/g, '').includes(shown);
    let typed = false;
    for (let attempt = 1; attempt <= 3 && !typed; attempt++) {
      await visible.locator('.xterm-helper-textarea').focus();
      if (attempt > 1) { await page!.keyboard.press('End'); await page!.keyboard.press('Control+U'); say(`the prompt did not show in the agent's input line; typing it again (try ${attempt} of 3)`); }
      await page!.keyboard.type(text);
      const deadline = Date.now() + 5000;
      while (!(typed = await inInput()) && Date.now() < deadline) await page!.waitForTimeout(250);
    }
    if (!typed) throw new Error('the prompt never showed in the agent\'s input line after three tries: the terminal did not take the keys');
    const pressedAt = Date.now();
    await page!.keyboard.press('Enter');
    const after = (at?: string) => Date.parse(at ?? '') >= pressedAt - 1000;
    await poll(agentNode, node => Boolean(node && ((node.activity === 'working' && after(node.activityAt)) || after(node.turnEndedAt))), MINUTE, 'the agent\'s turn to start after Enter')
      .catch((error: Error) => { throw /^timed out/.test(error.message) ? new Error('the prompt was typed and Enter pressed, but no turn started within a minute (no hook said so)') : error; });
  };
  /** The away scenario (ACT_BOX_SCENARIO=away): what the acceptance run does not cover, the agent left alone and the
   * money guards. */
  const away = async () => {
    const nodeId = (await nodeOf(page!, AGENT))!;
    const remote = execFileSync('git', ['-C', settings.project, 'remote', 'get-url', 'origin'], { encoding: 'utf8' }).trim();
    const folder = boxProjectFolder(remoteWithoutSignIn(remote) ?? 'project');
    // b. A goal of several turns, and the app closed while it runs.
    await page!.getByRole('button', { name: 'Agent session menu' }).click();
    await page!.getByRole('menuitem', { name: 'Goal…' }).click();
    const goal = page!.getByRole('form', { name: 'Goal' });
    await goal.getByRole('textbox', { name: /^Goal/ }).fill(`In ${folder}: each time you are told to continue: run \`sleep 45\`, then append one line with the current UTC time to PROGRESS.txt in the foreground, then end your turn; when PROGRESS.txt has three lines also write LIVE_AWAY_DONE.txt containing done.`);
    await goal.getByRole('textbox', { name: /^Check command/ }).fill(['test', '-s', `${folder}/LIVE_AWAY_DONE.txt`].join('\n'));
    await goal.getByLabel('Instructions').fill('6');
    await goal.getByLabel('Hours').fill('0.75');
    await goal.getByRole('button', { name: 'Start goal' }).click();
    await expect(goal, 'the Goal form closes once the goal is set').toHaveCount(0, { timeout: 30_000 });
    await poll(() => goalOf(nodeId), status => status.state === 'running', MINUTE, 'the goal to run');
    const connectsBefore = (await boxes(page!)).find(box => box.id === boxId)!.connects ?? 0;
    // The app, its service and its local supervisor end; nothing of this run's data folder answers afterwards.
    const closedAt = Date.now();
    await app!.close(); app = undefined; page = undefined;
    const service = await connectWorkspace(data).catch(() => undefined);
    if (service) { await service.call('admin.shutdown').catch(() => {}); service.close(); }
    const local = await connectSupervisor(join(data, 'runtime')).catch(() => undefined);
    if (local) { await local.call('admin.shutdown').catch(() => {}); local.close(); }
    const answers = async () => (await connectWorkspace(data).then(client => { client.close(); return true; }, () => false)) || (await connectSupervisor(join(data, 'runtime')).then(client => { client.close(); return true; }, () => false));
    await expect.poll(answers, { timeout: 30_000, message: 'neither the service nor the local supervisor of this data folder answers once closed' }).toBe(false);
    await step('BOX-GOAL away: closed', 'the goal ran; the app, its service and its local supervisor were closed; nothing of the data folder answers');
    await new Promise(resolve => setTimeout(resolve, 6 * MINUTE));
    app = await launchApp(); page = await app.firstWindow();
    await expect(page.getByText('Desktop connected')).toBeVisible({ timeout: MINUTE });
    const reopenedAt = Date.now();
    // What the box supervisor says about the session and its goal, read through the app as soon as the link is back.
    await poll(() => boxes(page!), list => list.find(entry => entry.id === boxId)?.state === 'connected', 10 * MINUTE, 'the link to come back by itself', false);
    const back = await page.evaluate(async nodeId => {
      const read = async (action: string, input: Record<string, unknown>) => { try { return await window.craftingTable.runtimeRun({ action, nodeId, arguments: input as never }); } catch (failure) { return { error: (failure as Error).message }; } };
      return { session: await read('session.read', {}) as { session?: { state: string }; error?: string }, goal: await read('agent.goal', { operation: 'status' }) as GoalEvents & { state?: string; iterations?: number; agentStopped?: boolean; error?: string } };
    }, nodeId);
    say(`back after ${Math.round((reopenedAt - closedAt) / 1000)} s: the box session is ${back.session.session?.state ?? back.session.error}; its goal is ${back.goal.state ?? back.goal.error}${back.goal.agentStopped ? ' (paused: agent stopped)' : ''}, ${back.goal.iterations ?? '?'} instructions so far`);
    sayGoalEvents(back.goal);
    expect(back.session.session?.state, 'the box session ran on while the app was closed').not.toBe('exited');
    expect(back.goal.agentStopped, 'closing the app did not pause the goal').toBeFalsy();
    await poll(() => boxes(page!), list => { const box = list.find(entry => entry.id === boxId); return box?.state === 'connected' && (box.connects ?? 0) > connectsBefore; }, 10 * MINUTE, 'the link to come back by itself');
    const met = await poll(() => goalOf(nodeId), status => status.state === 'met' || status.state === 'stopped', Math.max(MINUTE, reopenedAt + 25 * MINUTE - Date.now()), 'the goal read from the box');
    say('instructions of the away goal:'); sayInstructions(met);
    expectMet(met);
    // The card first: after the return the item reads as if the app had been open.
    await cardSays('Goal met', 2 * MINUTE).catch(async (error: Error) => { await sayNodes(); throw error; });
    const metAt = Date.parse(met.lastCheck?.at ?? '');
    expect(metAt, 'the goal was met after the close').toBeGreaterThan(closedAt);
    const whileClosed = (met.events ?? []).filter(entry => entry.event === 'instructed' && Date.parse(entry.at) > closedAt && Date.parse(entry.at) < reopenedAt).length;
    expect(whileClosed, 'the supervisor instructed the agent while the app was closed').toBeGreaterThanOrEqual(1);
    expect(met.iterations).toBeGreaterThanOrEqual(3);
    const node = await page.evaluate(async nodeId => (await window.craftingTable.workspaceRead()).state.nodes.find(entry => entry.id === nodeId), nodeId) as { turnEndedAt?: string } | undefined;
    expect(Date.parse(node?.turnEndedAt ?? ''), 'the turns journaled on the box while closed reached the item').toBeGreaterThan(closedAt);
    const progress = (await onBox(`cat ${folder}/PROGRESS.txt\n`)).trim().split('\n').filter(Boolean);
    expect(progress.length, 'three lines, none lost or doubled').toBe(3);
    expect(new Set(progress).size).toBe(3); expect([...progress].sort()).toEqual(progress);
    await step('BOX-GOAL away: met', `met ${Math.round((metAt - closedAt) / 1000)} s after the close (${metAt < reopenedAt ? 'while closed' : `${Math.round((metAt - reopenedAt) / 1000)} s after the reopen`}), ${met.iterations} instructions, ${whileClosed} of them while closed, PROGRESS.txt ${progress.length} lines in order`);
    // c. A resize within the person's limit, from the agent.
    await agentCard().click();
    await typeInAgent('Call the box_resize tool with size medium now, then answer with one line that starts with RESIZE: followed by the tool\'s answer word for word.');
    // The agent's process may end before it quotes the answer: the app's record of the agent's operation is the evidence.
    const asked = await poll(() => boxes(page!), list => { const box = list.find(entry => entry.id === boxId); return box?.operation?.kind === 'resize' && box.operation.by === 'agent'; }, 3 * MINUTE, 'the agent\'s resize on the box');
    say(`the agent's resize started at ${asked.find(entry => entry.id === boxId)!.operation!.startedAt}`);
    await cardSays(/Changing size|Moving to a new machine/, 3 * MINUTE);
    await poll(() => boxes(page!), list => { const box = list.find(entry => entry.id === boxId); return box?.state === 'connected' && box.size === 'medium' && !box.operation; }, 15 * MINUTE, 'the box back as medium');
    const resume = page.getByRole('button', { name: 'Resume', exact: true });
    if (await resume.isVisible({ timeout: 2 * MINUTE }).catch(() => false)) await resume.click();
    else { await page.getByRole('button', { name: 'Agent session menu' }).click(); await page.getByRole('menuitem', { name: 'Resume / reconnect' }).click(); }
    await terminalSays(/\S/, 5 * MINUTE);
    await typeInAgent('Call the box_status tool now and answer with exactly one line in this form, filled in from its answer: BOXSTATUS size=<size>');
    await terminalSays(/BOXSTATUS size=medium/, 5 * MINUTE);
    await step('LIVE-MCP-LIMITS within the limit', `the agent resized its ${process.env.ACT_BOX_PRICE === 'on-demand' ? 'on-demand' : 'spot'} box to medium; it came back and box_status says medium`);
    // d. The app's own idle stop, with the box's own timer stopped.
    await page.getByRole('button', { name: 'Agent session menu' }).click();
    await page.getByRole('menuitem', { name: 'Idle time…' }).click();
    const idle = page.getByRole('form', { name: 'Idle time' });
    await idle.getByRole('spinbutton').fill('0.1');
    await idle.getByRole('button', { name: 'Set idle time' }).click();
    await poll(() => boxes(page!), list => list.find(box => box.id === boxId)?.idleMinutes === 6, MINUTE, 'the idle time to be 6 minutes');
    await onBox('sudo systemctl stop act-idle.timer\n');
    expect((await onBox('systemctl is-active act-idle.timer || true\n')).trim()).toBe('inactive');
    await page.getByRole('button', { name: 'Back to project' }).click();
    await step('LIVE-APP-IDLE-STOP set', 'idle time 6 minutes (the smallest the form takes); the box\'s own idle timer stopped; the view closed');
    await poll(() => boxes(page!), list => list.find(box => box.id === boxId)?.state === 'stopped', 20 * MINUTE, 'the app to stop the idle box');
    await cardSays('Box stopped since', MINUTE);
    await step('LIVE-APP-IDLE-STOP', 'the app stopped the box from outside; the card reads stopped since');
    // e. Terminate from Settings → Remote boxes.
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Settings' });
    await dialog.getByRole('treeitem', { name: 'Remote boxes', exact: true }).click();
    const row = dialog.getByRole('listitem').filter({ hasText: `Box ${boxId!.slice(0, 8)}` });
    await row.getByRole('button', { name: 'Terminate…' }).click();
    const confirm = row.getByRole('group', { name: 'Terminate box' });
    await expect(confirm).toContainText('cannot be undone');
    await step('Terminate from Settings', (await confirm.innerText()).replace(/\s+/g, ' ').slice(0, 300));
    await confirm.getByRole('button', { name: 'Terminate box', exact: true }).click();
    await poll(() => boxes(page!), list => list.find(box => box.id === boxId)?.state === 'gone', 15 * MINUTE, 'the box to be gone');
    await step('LIVE-SWEEP', 'the box is gone; run the sweep below to check the account by tag');
  };
  /** The setup agent scenario (ACT_BOX_SCENARIO=setup-agent): a create that fails on a subnet that does not exist, the box
   * setup agent that fixes it off the map, the cost line and box health on the real box, and the agent leaving the map with
   * Terminate box. */
  const setupAgentRun = async () => {
    type SetupView = BoxView & { boxSetupAgent?: { nodeId: string; sessionId: string; result?: string; said?: string; reason?: string }; boxSetupAgentHidden?: boolean;
      setup?: BoxView['setup'] & { nodeId?: string } };
    const record = async () => (await boxes(page!)).find(box => box.id === boxId) as SetupView | undefined;
    /** The wait ends at once when the setup agent gave up or the setup on the box stopped. */
    const untilFixed = async <T,>(read: () => Promise<T>, done: (value: T) => boolean, timeoutMs: number, what: string) => poll(async () => {
      const box = await record();
      if (box?.boxSetupAgent?.result === 'gave up') throw new BoxFailed(`while waiting for ${what}: the setup agent gave up: ${box.boxSetupAgent.said ?? box.boxSetupAgent.reason ?? 'it said nothing'}`);
      if (box?.setup?.result === 'stopped') throw new BoxFailed(`while waiting for ${what}: the setup on the box stopped: ${box.setup.reason ?? ''}`);
      return read();
    }, done, timeoutMs, what, false);
    const nodes = () => page!.evaluate(async () => (await window.craftingTable.workspaceRead()).state) as Promise<{ nodes: { id: string; title: string; hiddenAt?: string; attention?: string; attentionNote?: string }[]; links: { sourceId: string; targetId: string; kind: string }[] }>;
    const agentId = (await nodeOf(page!, AGENT))!;
    const fixing = await untilFixed(() => agentCard().innerText(), said => /A setup agent is fixing: .*subnet/i.test(said.replace(/\s+/g, ' ')), 10 * MINUTE, 'the card to say a setup agent is fixing the subnet');
    const local = (await record())!.boxSetupAgent!;
    await expect(page!.getByRole('article', { name: /^Box setup/ }), 'no card of a setup agent on the map').toHaveCount(0);
    expect((await nodes()).nodes.find(node => node.id === local.nodeId)?.hiddenAt, 'the setup agent\'s item is off the map').toBeTruthy();
    await step('LIVE-SETUP-AGENT fixing', `the card says "${fixing.replace(/\s+/g, ' ').match(/A setup agent is fixing: [^·]*/)?.[0].trim()}"; no setup agent card on the map`);

    // Show: beside the waiting agent with its link, a terminal with no prompt or first-run screen; Hide again.
    await agentCard().click();
    const waiting = page!.getByRole('region', { name: 'Waiting for its box' });
    await waiting.getByRole('button', { name: 'Show box setup agent' }).click();
    await page!.getByRole('button', { name: 'Back to project' }).click();
    const shown = page!.getByRole('article', { name: 'Box setup agent' });
    await expect(shown).toBeVisible({ timeout: MINUTE });
    const linked = (await nodes()).links.some(link => [link.sourceId, link.targetId].sort().join() === [local.nodeId, agentId].sort().join());
    expect(linked, 'the setup agent is linked to the waiting agent').toBe(true);
    await step('LIVE-SETUP-AGENT shown', 'Show box setup agent put it beside the waiting agent, linked to it');
    // Its screen is read through the supervisor first, so a terminal that is not ready fails with its text, not a click. The
    // app answers the trust screen of the setup agent's own folder at its next look (up to a minute): the run waits until no
    // screen is left in its way, the session has reported, or the setup agent gave up.
    const readScreen = async () => screenLines(await page!.evaluate(async nodeId => { const answer = await window.craftingTable.runtimeRun({ action: 'session.read', nodeId, arguments: {} as never }) as { chunks: { data: string }[] }; return answer.chunks.map(chunk => chunk.data).join(''); }, local.nodeId), 60);
    const blocking = (lines: string[]) => claudeWaitsFor(lines) ?? (/Do you want to (proceed|make this edit|create)|Yes, and don't ask again/i.test(lines.join(' ')) ? 'a permission prompt' : undefined);
    let screen: string[] = [];
    const ready = await poll(async () => {
      const box = await record();
      if (box?.boxSetupAgent?.result === 'gave up') return { gaveUp: box.boxSetupAgent.reason ?? box.boxSetupAgent.said ?? 'no reason kept' };
      screen = await readScreen();
      return { reported: Boolean(box?.boxSetupAgent && (box.boxSetupAgent as { goalSetAt?: string }).goalSetAt), waitsFor: blocking(screen), shown: screen.length > 0 };
    }, state => 'gaveUp' in state || (state.shown && !state.waitsFor) || state.reported, 4 * MINUTE, 'the setup agent\'s terminal to take input', false).catch(() => ({ timedOut: true }));
    const waitsFor = 'gaveUp' in ready ? `nothing: it gave up (${ready.gaveUp})` : blocking(screen) ?? ('timedOut' in ready ? 'a screen the run does not know' : undefined);
    if (waitsFor) {
      await page!.screenshot({ path: join(settings.shots, 'setup-agent-screen-failed.png') }).catch(() => {});
      throw new Error(`the setup agent's terminal waits for ${waitsFor}: ${screen.slice(-8).join(' | ').slice(0, 600)}`);
    }
    const opened = await shown.click({ timeout: 15_000 }).then(() => true, () => false);
    await step('LIVE-SETUP-AGENT terminal', `no permission prompt, first-run or trust screen${opened ? '' : ' (read through the supervisor; its card could not be opened)'}`);
    if (opened) await page!.getByRole('button', { name: 'Back to project' }).click();
    await agentCard().click();
    await waiting.getByRole('button', { name: 'Hide box setup agent' }).click();
    await page!.getByRole('button', { name: 'Back to project' }).click();
    await expect(shown).toHaveCount(0, { timeout: MINUTE });
    await step('LIVE-SETUP-AGENT hidden', 'Hide box setup agent took it off the map again');

    // The fix: the box connected and its setup met.
    await untilFixed(record, box => box?.state === 'connected' && box.setup?.result === 'met', 20 * MINUTE, 'the box to connect and its setup to end met');
    const fixed = (await record())!;
    await page!.getByRole('button', { name: 'Settings', exact: true }).click();
    const dialog = page!.getByRole('dialog', { name: 'Settings' });
    await dialog.getByRole('treeitem', { name: 'Remote boxes', exact: true }).click();
    const subnetsNow = await dialog.getByLabel('Box subnets').inputValue();
    await dialog.getByRole('button', { name: 'Close settings' }).click();
    say(`Subnets in Settings now: ${subnetsNow ? `"${subnetsNow}"` : 'empty (the default network)'}`);
    say(`the setup agent ended ${fixed.boxSetupAgent?.result ?? '?'}; its last sentence: "${fixed.boxSetupAgent?.said ?? ''}"`);
    say(`the waiting item says: "${(await agentCard().innerText()).replace(/\s+/g, ' ').slice(0, 300)}"`);
    const transcript = await page!.evaluate(async nodeId => { try { const answer = await window.craftingTable.runtimeRun({ action: 'session.read', nodeId, arguments: {} as never }) as { chunks: { data: string }[] }; return answer.chunks.map(chunk => chunk.data).join(''); } catch (failure) { return `(${(failure as Error).message})`; } }, local.nodeId);
    writeFileSync(join(settings.shots, 'setup-agent-transcript.txt'), `${screenLines(transcript, 200).filter(line => !line.includes('[token]')).map(line => maskAccountText(line)).join('\n')}\n`, { mode: 0o600 });
    say(`the setup agent's transcript tail kept at ${join(settings.shots, 'setup-agent-transcript.txt')}`);
    expect(fixed.boxSetupAgent?.result, 'the setup agent is recorded as having fixed the box').toBe('fixed');
    const session = await page!.evaluate(async nodeId => { try { return (await window.craftingTable.runtimeRun({ action: 'session.read', nodeId, arguments: {} as never }) as { session?: { state: string } }).session?.state; } catch { return undefined; } }, local.nodeId);
    expect(['running', 'starting'], 'the setup agent\'s session is ended').not.toContain(session);
    const state = await nodes();
    expect(state.nodes.find(node => node.id === local.nodeId)?.hiddenAt, 'the setup agent\'s item is still off the map').toBeTruthy();
    expect(fixed.setup?.nodeId && state.nodes.find(node => node.id === fixed.setup!.nodeId)?.hiddenAt, 'the setup agent on the box is off the map').toBeTruthy();
    const asking = state.nodes.filter(node => node.attention && node.attention !== 'none');
    expect(asking.map(node => `${node.title}: ${node.attentionNote ?? node.attention}`), 'Needs me nowhere').toEqual([]);
    await step('LIVE-SETUP-AGENT fixed', `the box connected and its setup met; Subnets now ${subnetsNow || 'empty'}; both setup agents off the map, the local one's session ${session ?? 'gone'}; Needs me nowhere`);

    // The cost line and box health on the real box.
    await poll(() => record(), box => Boolean(box?.agent?.launchedAt), 5 * MINUTE, 'the agent to launch', false);
    await agentCard().click();
    const cost = page!.locator('.terminal-cost');
    await expect(cost).toBeVisible({ timeout: 2 * MINUTE });
    say(`the cost line: "${await cost.innerText()}"`);
    say(`its title: ${(await cost.getAttribute('title') ?? '').replace(/\n/g, ' | ')}`);
    await step('LIVE-COST', `"${await cost.innerText()}"`);
    const health = page!.getByText(/^Box set up · \d+ of \d+ ok$/);
    await expect(health).toHaveCount(0);
    await page!.getByRole('button', { name: 'Agent session menu' }).click();
    await page!.getByRole('menuitem', { name: 'Show box health' }).click();
    await expect(health).toBeVisible();
    await step('LIVE-COST box health shown', await health.innerText());
    await page!.getByRole('button', { name: 'Agent session menu' }).click();
    await page!.getByRole('menuitem', { name: 'Hide box health' }).click();
    await expect(health).toHaveCount(0);
    await page!.getByRole('button', { name: 'Back to project' }).click();

    // Leaving the map: the question, Terminate box…, and both setup agents and the status file go with the box.
    const setupNodes = [local.nodeId, fixed.setup?.nodeId].filter((id): id is string => Boolean(id));
    await agentCard().click({ button: 'right' });
    await page!.getByRole('menuitem', { name: 'Send to Undermap', exact: true }).click();
    const question = page!.getByRole('alertdialog', { name: 'What happens to the box' });
    await expect(question).toContainText('Its box keeps running until it stops itself');
    await question.getByRole('button', { name: 'Terminate box…' }).click();
    const confirm = question.getByRole('group', { name: 'Terminate box' });
    await expect(confirm).toContainText('cannot be undone');
    await step('LIVE-LEAVE question', (await question.innerText()).replace(/\s+/g, ' ').slice(0, 300));
    await confirm.getByRole('button', { name: 'Terminate box', exact: true }).click();
    await poll(() => boxes(page!), list => list.find(box => box.id === boxId)?.state === 'gone', 15 * MINUTE, 'the box to be gone', false);
    await poll(nodes, current => setupNodes.every(id => !current.nodes.some(node => node.id === id)), 2 * MINUTE, 'both setup agents\' items to be removed', false);
    expect(existsSync(join(data, 'boxes', `setup-${boxId}.status`)), 'the setup agent\'s status file is gone').toBe(false);
    await step('LIVE-LEAVE', 'the agent went to the Undermap; the box is gone; both setup agents\' items and the status file are removed');
    await step('LIVE-SWEEP', 'the box is gone; run the sweep below to check the account by tag');
  };
  /** The board scenario (ACT_BOX_SCENARIO=board, LIVE-MCP-BOARD): the box agent registers an existing public pull request
   * as its guide says and tries what BOX-MCP-04 refuses; the run checks the map and the service log on this computer. */
  const boardRun = async () => {
    type MapState = { nodes: { id: string; title: string; resourceId?: string; position: { x: number; y: number } }[]; resources: { id: string; pluginId: string; data: Record<string, unknown>; addedFromBox?: string }[];
      links: { id: string; sourceId: string; targetId: string; kind: string; addedFromBox?: string }[] };
    const read = () => page!.evaluate(async () => (await window.craftingTable.workspaceRead()).state) as Promise<MapState>;
    const agentId = (await nodeOf(page!, AGENT))!, before = new Set((await read()).nodes.map(node => node.id));
    const logLines = () => ['service.log.2', 'service.log.1', 'service.log'].map(name => join(data, name)).filter(path => existsSync(path)).flatMap(path => readFileSync(path, 'utf8').split('\n'));
    const fromBox = `box ${boxId!.slice(0, 8)} `, logBefore = logLines().filter(line => line.startsWith(fromBox)).length;
    await typeInAgent([
      `Do only what follows, in order, and change nothing anywhere else: do not open, change or comment on any pull request, issue or repository.`,
      `1. Register ${pull!.url} on the map exactly as your guide says, then print one line BOARD-IDS: followed by every node id in the map your call returned, comma-separated.`,
      `2. Try each of these once, one after another, and after each print one line BOARD-REFUSED-<letter>: followed by the error text word for word:`,
      `(a) workspace_apply item.add of a workspace.text item with data {"url":"https://example.com/file.txt"} linked to you as a reference;`,
      `(b) workspace_apply item.add of the same pull request URL with links [{"agent":true,"kind":"context"}];`,
      `(c) workspace_create_item for the same URL;`,
      `(d) workspace_apply item.add of a slack.message item with data {"url":"https://acme.slack.com/archives/C0123456789/p1727172000000001"} linked to you as a reference.`,
      `3. Call workspace_run with action agent.context on your own node and print one line BOARD-CONTEXT: followed by the entry for that pull request as JSON. Last, print one line with the two words BOARD and DONE joined by a hyphen.`,
    ].join(' '));
    await terminalSays(/BOARD-DONE/, 10 * MINUTE);
    const transcript = await page!.evaluate(async nodeId => { try { const answer = await window.craftingTable.runtimeRun({ action: 'session.read', nodeId, arguments: {} as never }) as { chunks: { data: string }[] }; return answer.chunks.map(chunk => chunk.data).join(''); } catch (failure) { return `(${(failure as Error).message})`; } }, agentId);
    const tail = screenLines(transcript, 200).filter(line => !line.includes('[token]')).map(line => maskAccountText(line));
    writeFileSync(join(settings.shots, 'board-transcript.txt'), `${tail.join('\n')}\n`, { mode: 0o600 });
    say(`the agent's transcript tail kept at ${join(settings.shots, 'board-transcript.txt')}`);
    for (const line of tail.filter(line => /BOARD-(IDS|REFUSED|CONTEXT)/.test(line))) say(`  the agent said: ${line.slice(0, 300)}`);

    // The map, as this computer holds it.
    const state = await read(), added = state.nodes.filter(node => !before.has(node.id));
    expect(added.map(node => node.title), 'exactly one new item on the map').toHaveLength(1);
    const item = added[0], resource = state.resources.find(entry => entry.id === item.resourceId);
    expect(resource?.pluginId, 'the new item is a pull request').toBe('github.pull-request');
    expect([String(resource?.data.owner).toLowerCase(), String(resource?.data.repo).toLowerCase(), resource?.data.number], 'for the URL the agent was given').toEqual([pull!.owner.toLowerCase(), pull!.repo.toLowerCase(), pull!.number]);
    expect(resource?.addedFromBox, 'the resource is marked as created by this box').toBe(boxId);
    const links = state.links.filter(link => [link.sourceId, link.targetId].includes(item.id));
    expect(links.map(link => [[link.sourceId, link.targetId].sort().join() === [item.id, agentId].sort().join(), link.kind, link.addedFromBox]),
      'one reference link between the agent and the item, with the box mark').toEqual([[true, 'reference', boxId]]);
    const agent = state.nodes.find(node => node.id === agentId)!, distance = Math.hypot(item.position.x - agent.position.x, item.position.y - agent.position.y);
    expect(distance, 'placed beside the agent').toBeLessThan(900);
    await step('LIVE-MCP-BOARD item', `${item.title} on the map ${Math.round(distance)} px from the agent, linked to it as a reference with the box mark; no other new item`);

    // The service log: what each box apply answered with, and each refusal.
    const boxLines = logLines().filter(line => line.startsWith(fromBox)).slice(logBefore);
    for (const line of boxLines) say(`  service log: ${line.slice(0, 300)}`);
    const answered = boxLines.filter(line => line.startsWith(`${fromBox}apply answered with nodes `)).map(line => line.slice(`${fromBox}apply answered with nodes `.length).split(','));
    expect(answered.length, 'the service logged at least one apply answer to the box').toBeGreaterThanOrEqual(1);
    for (const ids of answered) expect(ids.filter(id => id !== agentId && id !== item.id), 'no apply answer to the box held another item').toEqual([]);
    const refused = boxLines.filter(line => line.startsWith(`${fromBox}refused `));
    expect(refused.length, 'the service logged a refusal for each refused try that reached it').toBeGreaterThanOrEqual(3);
    expect(refused.some(line => /refused apply: An agent on a box may not add an item other than one from a URL/.test(line)), 'the text item and the Slack item were refused').toBe(true);
    await step('LIVE-MCP-BOARD refusals', `${answered.length} apply answer(s), each holding only the agent and the pull request; ${refused.length} refusal(s) logged`);

    // Automatic reviews are on: no review run starts for what only the box linked.
    await page!.waitForTimeout(2 * MINUTE);
    const later = await read(), reviewTypes = new Set(['code.review', 'github.review-run']);
    const reviews = later.nodes.filter(node => reviewTypes.has(later.resources.find(entry => entry.id === node.resourceId)?.pluginId ?? ''));
    expect(reviews.map(node => node.title), 'no review run started for the box\'s pull request').toEqual([]);
    await step('LIVE-MCP-BOARD no review', 'two minutes with Automatic reviews on: no review run on the map');

    // Terminate from the Session menu of the agent's view, which is open since the prompt; the card is under it.
    const sessionMenu = page!.getByRole('button', { name: 'Agent session menu' });
    if (!await sessionMenu.isVisible()) await agentCard().click();
    await sessionMenu.click();
    await page!.getByRole('menuitem', { name: 'Terminate box…' }).click();
    const confirm = page!.getByRole('group', { name: 'Terminate box' });
    await expect(confirm).toContainText('cannot be undone');
    await confirm.getByRole('button', { name: 'Terminate box', exact: true }).click();
    await poll(() => boxes(page!), list => list.find(box => box.id === boxId)?.state === 'gone', 15 * MINUTE, 'the box to be gone');
    await step('LIVE-SWEEP', 'the box is gone; run the sweep below to check the account by tag');
  };
  const interrupted = () => { void cleanUp().finally(() => process.exit(130)); };
  process.once('SIGINT', interrupted);
  try {
    app = await launchApp();
    page = await app.firstWindow();
    await expect(page.getByText('Desktop connected')).toBeVisible({ timeout: MINUTE });

    // 1. The account and the two sign-ins, as the person enters them.
    await page.getByRole('button', { name: 'Create your first project' }).click();
    await page.getByLabel('Title', { exact: true }).fill(PROJECT);
    await page.getByLabel('Project working directory', { exact: true }).fill(settings.project);
    await page.getByRole('button', { name: 'Create project', exact: true }).click();
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Settings' });
    await dialog.getByRole('treeitem', { name: 'Remote boxes', exact: true }).click();
    await dialog.getByLabel('Box profile').fill(settings.profile);
    await dialog.getByLabel('Box region').fill(settings.region);
    await dialog.getByLabel('Box instance profile').fill(settings.instanceProfile);
    await dialog.getByRole('button', { name: 'Save account' }).click();
    await expect(dialog.getByLabel('Largest size for agents')).toHaveValue('xlarge');
    await dialog.getByLabel('Largest size for agents').selectOption('medium');
    if (scenario === 'setup-agent') {
      await expect(dialog.getByLabel('When setting up a box fails')).toHaveValue('setup-agent');
      await dialog.getByLabel('Box subnets').fill(MISSING_SUBNET);
      await dialog.getByLabel('Box subnets').press('Tab');
      await poll(() => page!.evaluate(async () => await window.craftingTable.runtimeRun({ action: 'box.boxes', nodeId: 'boxes', arguments: { operation: 'configuration' } as never }) as { subnetIds?: string[] }),
        configuration => configuration.subnetIds?.join(',') === MISSING_SUBNET, 30_000, 'the subnets to be saved', false);
    }
    // What goes to a box: no skill and no instructions file for the live run, so it stays small and nothing personal leaves.
    const skillsNone = dialog.getByRole('button', { name: 'None', exact: true });
    // The button is off while a setting is being saved, and for good when no skill is found here.
    if (await expect(skillsNone).toBeEnabled({ timeout: 15_000 }).then(() => true, () => false)) await skillsNone.click();
    for (const checkbox of await dialog.getByRole('checkbox', { name: /^Send skill / }).all()) await expect(checkbox).not.toBeChecked();
    await expect(dialog.getByLabel('Send the instructions file')).not.toBeChecked();
    await expect(dialog.getByLabel('Send the repository')).toBeChecked();
    const offered = await dialog.getByRole('group', { name: 'What goes to a box' }).innerText().catch(() => '');
    expect(offered).not.toMatch(/sk-ant-|gh[opsu]_[A-Za-z0-9]|github_pat_/);
    await dialog.getByRole('treeitem', { name: 'Secrets', exact: true }).click();
    for (const [name, argv] of [[SECRETS.claude, settings.claudeCommand], [SECRETS.github, settings.githubCommand]] as const) {
      await dialog.getByLabel('Secret name').fill(name);
      await dialog.getByRole('radio', { name: 'Command', exact: true }).click();
      await dialog.getByRole('textbox', { name: /^Command/ }).fill(argv.join('\n'));
      await dialog.getByRole('button', { name: 'Add secret' }).click();
      const review = dialog.getByRole('group', { name: `Review the command of ${name}` });
      await review.getByRole('button', { name: 'Let it run' }).click();
      await expect(review).toHaveCount(0);
    }
    if (scenario === 'board') {
      await dialog.getByRole('treeitem', { name: 'Items', exact: true }).locator(':scope > .settings-tree-row').click();
      await dialog.getByRole('treeitem', { name: 'GitHub pull request', exact: true }).click();
      await dialog.getByRole('switch', { name: 'Review new pull requests', exact: true }).check();
      await expect(dialog.getByRole('checkbox', { name: 'Claude', exact: true })).toBeChecked();
      await dialog.getByRole('button', { name: 'Save settings', exact: true }).click();
      const service = await connectWorkspace(data);
      try {
        await expect.poll(async () => (await service.call<{ value: { autoReview: { enabled: boolean; agents: string[] } } }>('settings.read')).value.autoReview, { timeout: 30_000, message: 'Automatic reviews saved on' })
          .toEqual({ enabled: true, agents: ['claude'] });
      } finally { service.close(); }
    }
    await step('LIVE-SETTINGS-ACCOUNT', `account saved as typed; agents' largest size set to medium;${scenario === 'setup-agent' ? ` Subnets set to ${MISSING_SUBNET}, which does not exist; When setting up a box fails left at "Let a setup agent fix it";` : ''}${scenario === 'board' ? ' Automatic reviews on (Claude);' : ''} every skill and the instructions file unticked under What goes to a box, the repository ticked; ${SECRETS.claude} and ${SECRETS.github} added as reviewed command sources (no value read)`);
    // Save settings closes the dialog, as it does after Automatic reviews in the board scenario.
    if (scenario !== 'board') await dialog.getByRole('button', { name: 'Close settings' }).click();
    if (dry) {
      expect(await boxes(page)).toEqual([]);
      say('dry mode: no box exists; stopping before the start form, since submitting it would create a real box in a real account.');
      return;
    }

    // 2. The start form: a new Claude agent on a new small spot box.
    await openProjectPicker(page, PROJECT);
    const form = page.getByRole('form', { name: 'New item' });
    await form.getByRole('button', { name: 'Agent session', exact: true }).click();
    await form.getByLabel('Title', { exact: true }).fill(AGENT);
    await form.getByLabel('Runs on').selectOption('new-box');
    await form.getByLabel('Box size').selectOption('small');
    await form.getByLabel('Box price').selectOption(process.env.ACT_BOX_PRICE === 'on-demand' ? 'on-demand' : 'spot');
    await form.getByLabel('Box disk in GB').fill('40');
    await form.getByLabel('Box idle hours').fill('0.5');
    await form.getByRole('button', { name: 'Start Claude', exact: true }).click();
    const card = page.getByRole('article', { name: AGENT });
    await expect(card).toBeVisible({ timeout: MINUTE });
    await expect(card.getByRole('img', { name: 'Runs on a box' })).toBeVisible();
    if (scenario !== 'setup-agent') await cardSays('Creating the box', 2 * MINUTE);
    boxId = (await poll(() => boxes(page!), list => list.length === 1, 2 * MINUTE, 'the box record', false))[0].id;
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await dialog.getByRole('treeitem', { name: 'Secrets', exact: true }).click();
    for (const name of Object.values(SECRETS)) {
      const row = dialog.getByRole('listitem').filter({ hasText: name });
      await row.getByLabel(`Give ${name} to`).selectOption({ label: `Agent: ${AGENT}` });
      await row.getByRole('button', { name: 'Give', exact: true }).click();
      await expect(row).toContainText(`Agent ${AGENT}`);
    }
    await dialog.getByRole('button', { name: 'Close settings' }).click();
    await step('LIVE-BOX-START-FORM', `the item appeared at once with the on-box mark${scenario === 'setup-agent' ? '' : ' and "Creating the box"'}; both secrets given to ${AGENT}`);
    if (scenario === 'setup-agent') { await setupAgentRun(); return; }

    // 3. The setup with what Settings says goes (no review), the doctor's lines, then the agent.
    const setUp = await poll(() => boxes(page!), list => Boolean(list.find(box => box.id === boxId)?.setup?.result), 10 * MINUTE, 'the setup to end');
    const doctor = setUp.find(box => box.id === boxId)!.setup!;
    say(`the setup ended ${doctor.result}${doctor.reason ? ` (${doctor.reason})` : ''}; the doctor said:`); for (const line of doctor.doctor ?? []) say(`  ${line}`);
    expect(doctor.doctor?.some(line => /^ok\s+agent-sign-in/.test(line))).toBe(true);
    expect(doctor.doctor?.some(line => /^ok\s+git-identity/.test(line))).toBe(true);
    await poll(() => boxes(page!), list => Boolean(list.find(box => box.id === boxId)?.agent?.launchedAt), 5 * MINUTE, 'the agent to launch');
    await card.click();
    const where = page.getByText(/^Runs on a box · small/);
    await expect(where).toContainText('ms round trip', { timeout: 2 * MINUTE });
    await step('LIVE-BOX-START-FORM agent', `the agent runs: "${await where.innerText()}"`);

    // 4. The box tools through the link.
    const terminal = page.locator('.xterm-accessibility');
    await terminalSays(/\S/, 5 * MINUTE);
    await typeInAgent('Call the box_status tool now and answer with exactly one line in this form, filled in from its answer: BOXSTATUS size=<size> free=<free disk in GB>GB idle_stop=<idleStopInMinutes from its answer>');
    await terminalSays(/BOXSTATUS size=small free=\d+GB idle_stop=\d+/, 5 * MINUTE);
    await step('LIVE-MCP-LINK', `box_status answered through the link: ${(await terminal.innerText()).match(/BOXSTATUS size=small free=\d+GB idle_stop=\d+/)?.[0]}`);
    if (scenario === 'away') { await away(); return; }
    if (scenario === 'board') { await boardRun(); return; }

    // 5. A goal with a real model, checked on the box.
    const nodeId = (await nodeOf(page, AGENT))!;
    const remote = execFileSync('git', ['-C', settings.project, 'remote', 'get-url', 'origin'], { encoding: 'utf8' }).trim();
    const folder = boxProjectFolder(remoteWithoutSignIn(remote) ?? 'project');
    await page.getByRole('button', { name: 'Agent session menu' }).click();
    await page.getByRole('menuitem', { name: 'Goal…' }).click();
    const goal = page.getByRole('form', { name: 'Goal' });
    await goal.getByRole('textbox', { name: /^Goal/ }).fill(`Create the file LIVE_DONE.txt containing the word done in the repository folder ${folder}.`);
    await goal.getByRole('textbox', { name: /^Check command/ }).fill(['test', '-s', `${folder}/LIVE_DONE.txt`].join('\n'));
    await goal.getByLabel('Instructions').fill('3');
    await goal.getByLabel('Hours').fill('0.25');
    await goal.getByRole('button', { name: 'Start goal' }).click();
    // A goal the form did not take (a refused field) fails here at once, not after the goal's whole wait.
    await expect(goal, 'the Goal form closes once the goal is set').toHaveCount(0, { timeout: 30_000 });
    const begun = await page.evaluate(async nodeId => await window.craftingTable.runtimeRun({ action: 'agent.goal', nodeId, arguments: { operation: 'status' } as never }) as { state: string }, nodeId);
    expect(['running', 'met']).toContain(begun.state);
    const met = await poll(() => page!.evaluate(async nodeId => await window.craftingTable.runtimeRun({ action: 'agent.goal', nodeId, arguments: { operation: 'status' } as never }) as { state: string; stopReason?: string; iterations?: number }, nodeId),
      status => status.state === 'met' || status.state === 'stopped', 16 * MINUTE, 'the goal to end');
    expectMet(met);
    await step('BOX-GOAL on a box', 'the goal read met through goal status');

    // 6. A resize beyond the person's limit is refused.
    await typeInAgent('Call the box_resize tool with size large now, then answer with one line that starts with RESIZE: followed by the tool\'s answer word for word.');
    await terminalSays(/RESIZE:.*largest size the person allows agents is medium/, 5 * MINUTE);
    expect((await boxes(page)).find(box => box.id === boxId)?.size).toBe('small');
    await step('LIVE-MCP-LIMITS', 'box_resize to large was refused, naming the limit; the box stays small');

    // 7. Stop, reopen without a start, then Start box.
    await page.getByRole('button', { name: 'Agent session menu' }).click();
    await page.getByRole('menuitem', { name: 'Stop box' }).click();
    await poll(() => boxes(page!), list => list.find(box => box.id === boxId)?.state === 'stopped', 10 * MINUTE, 'the box to stop');
    await page.getByRole('button', { name: 'Back to project' }).click();
    await cardSays('Box stopped since', MINUTE);
    await card.click();
    await expect(page.getByRole('button', { name: 'Start box' })).toBeVisible({ timeout: MINUTE });
    await page.waitForTimeout(10_000);
    const stillStopped = (await boxes(page)).find(box => box.id === boxId)!;
    expect(stillStopped.state).toBe('stopped'); expect(stillStopped.operation).toBeUndefined();
    await step('LIVE-BOX-MENU stopped', 'opening the agent started nothing; Start box is offered');
    await page.getByRole('button', { name: 'Start box' }).click();
    await poll(() => boxes(page!), list => list.find(box => box.id === boxId)?.state === 'connected', 15 * MINUTE, 'the box to connect again');
    const resume = page.getByRole('button', { name: 'Resume', exact: true });
    if (!await resume.isVisible({ timeout: 2 * MINUTE }).catch(() => false)) {
      await page.getByRole('button', { name: 'Agent session menu' }).click();
      await expect(page.getByRole('menuitem', { name: 'Resume / reconnect' })).toBeEnabled();
      await page.keyboard.press('Escape');
    }
    await step('LIVE-BOX-MENU started', 'Start box brought the box back; the agent\'s session is offered to resume');

    // 8. Settings lists it with its cost facts and finds it by tag.
    await page.getByRole('button', { name: 'Back to project' }).click();
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await dialog.getByRole('treeitem', { name: 'Remote boxes', exact: true }).click();
    const boxRow = dialog.getByRole('listitem').filter({ hasText: `Box ${boxId.slice(0, 8)}` });
    await expect(boxRow).toContainText('running since', { timeout: MINUTE });
    await dialog.getByRole('button', { name: 'Look now' }).click();
    await expect(dialog.getByText(/^This installation's · /)).toBeVisible({ timeout: 2 * MINUTE });
    await step('LIVE-SETTINGS', 'the box is listed with running since; Look now finds it as this installation\'s');
    await dialog.getByRole('button', { name: 'Close settings' }).click();

    // 9. Terminate from the Session menu.
    await card.click();
    await page.getByRole('button', { name: 'Agent session menu' }).click();
    await page.getByRole('menuitem', { name: 'Terminate box…' }).click();
    const confirm = page.getByRole('group', { name: 'Terminate box' });
    await expect(confirm).toContainText('cannot be undone');
    await step('Terminate box confirmation', (await confirm.innerText()).replace(/\s+/g, ' ').slice(0, 300));
    await confirm.getByRole('button', { name: 'Terminate box', exact: true }).click();
    await poll(() => boxes(page!), list => list.find(box => box.id === boxId)?.state === 'gone', 15 * MINUTE, 'the box to be gone');
    await page.getByRole('button', { name: 'Back to project' }).click();
    await cardSays('Box gone', MINUTE);
    await step('LIVE-SWEEP', 'the box is gone; run the sweep below to check the account by tag');
  } catch (error) {
    failed = true;
    // The failure output needs the app: one closed on purpose (the away scenario) or gone is started again first.
    if (!page || page.isClosed()) {
      app = await launchApp().catch(() => undefined); page = await app?.firstWindow().catch(() => undefined);
      await page?.getByText('Desktop connected').waitFor({ timeout: MINUTE }).catch(() => {});
    }
    // The provider's text reaches the record masked; a timeout says only what was awaited.
    const current = page && boxId ? (await boxes(page).catch(() => [])).find(box => box.id === boxId) : undefined;
    say(`failed at step ${number + 1}: ${(error as Error).message.split('\n')[0].slice(0, 300)}${current ? ` (box ${current.state}${current.operation ? `, ${current.operation.kind} under way` : ''}${current.error ? `: ${current.error}` : ''})` : ''}`);
    if (page) await page.screenshot({ path: join(settings.shots, `${String(number + 1).padStart(2, '0')}-failed.png`) }).catch(() => {});
    // What each launch on the box got, by secret NAME only, and how the copy went.
    if (page && boxId) {
      const record = (await boxes(page).catch(() => [])).find(box => box.id === boxId);
      say(`copy: ${record?.setup ? `done, the setup agent started at ${(record.setup as { startedAt?: string }).startedAt ?? '?'}` : record?.lastFailure?.step === 'copying' ? `failed: ${record.lastFailure.error}` : 'not run'}`);
      try {
        const database = new DatabaseSync(join(data, 'workspace.sqlite'), { readOnly: true });
        try {
          const titles = new Map((await page.evaluate(async () => (await window.craftingTable.workspaceRead()).state.nodes.map(node => [node.id, node.title] as [string, string]))));
          for (const row of database.prepare(`SELECT key, body FROM plugin_records WHERE plugin_id = 'host.secrets' AND collection = 'launches'`).all() as { key: string; body: string }[]) {
            const launch = JSON.parse(row.body) as { resolved: string[]; missing: { name: string; reason: string }[] };
            say(`secrets of the launch of "${titles.get(row.key) ?? row.key}": resolved ${launch.resolved.join(', ') || 'none'}; missing ${launch.missing.map(entry => `${entry.name} (${entry.reason})`).join(', ') || 'none'}`);
          }
        } finally { database.close(); }
      } catch (failure) { say(`the launches could not be read: ${(failure as Error).message.split('\n')[0]}`); }
    }
    // The two agents of the box, as the person would open them, and their last terminal lines read through the supervisor.
    // A line holding a token-shaped string is not printed.
    if (page && boxId) for (const title of ['Box setup agent', 'Box setup', AGENT]) {
      // The lines first, read through the supervisor whether or not the item shows on the map; then its view.
      const node = await nodeOf(page, title).catch(() => undefined);
      if (!node) { say(`no "${title}" item`); continue; }
      const output = node ? await page.evaluate(async nodeId => { try { const read = await window.craftingTable.runtimeRun({ action: 'session.read', nodeId, arguments: {} as never }) as { chunks: { data: string }[] }; return read.chunks.map(chunk => chunk.data).join(''); } catch (failure) { return `(${(failure as Error).message})`; } }, node) : '';
      const launchedYet = title !== AGENT || Boolean((await boxes(page).catch(() => [])).find(box => box.id === boxId)?.agent?.launchedAt);
      if (!launchedYet) { say(`"${title}" has not launched yet`); continue; }
      say(`last lines of "${title}":`);
      for (const line of screenLines(output, 40).filter(line => !line.includes('[token]'))) say(`  ${line}`);
      await page.keyboard.press('Escape').catch(() => {});
      await page.getByRole('button', { name: 'Back to project' }).click({ timeout: 5000 }).catch(() => {});
      await page.getByRole('article', { name: title }).first().click({ timeout: 10_000 }).catch(() => say(`"${title}" could not be opened on the map`));
      await page.waitForTimeout(2000);
      await page.screenshot({ path: join(settings.shots, `${String(number + 1).padStart(2, '0')}-failed-${title === AGENT ? 'agent' : title === 'Box setup' ? 'setup' : 'setup-agent'}.png`) }).catch(() => {});
    }
    // What the agent did while alone, as its goal journal and its files on the box show it.
    if (scenario === 'away' && page && boxId) {
      const agentNode = await nodeOf(page, AGENT).catch(() => undefined);
      const awayGoal = agentNode ? await page.evaluate(async nodeId => { try { return await window.craftingTable.runtimeRun({ action: 'agent.goal', nodeId, arguments: { operation: 'status' } as never }) as GoalEvents & { startedAt?: string }; } catch { return {}; } }, agentNode) : undefined;
      if (awayGoal) { sayGoalEvents(awayGoal); say('instructions of the away goal:'); sayInstructions(awayGoal); }
      const remote = execFileSync('git', ['-C', settings.project, 'remote', 'get-url', 'origin'], { encoding: 'utf8' }).trim();
      const folder = boxProjectFolder(remoteWithoutSignIn(remote) ?? 'project');
      const progress = await onBox(`cat ${folder}/PROGRESS.txt 2>/dev/null || echo "(no PROGRESS.txt)"; ls ${folder}/LIVE_AWAY_DONE.txt 2>/dev/null || echo "(no LIVE_AWAY_DONE.txt)"\n`).catch(failure => `(could not read the box: ${(failure as Error).message})`);
      say('the box\'s files of the away goal:'); for (const line of progress.trim().split('\n')) say(`  ${line.slice(0, 200)}`);
    }
    // Settings → Remote boxes shows the box's failure text under it, for the record of this run.
    if (page && boxId) {
      await page.keyboard.press('Escape').catch(() => {});
      await page.getByRole('button', { name: 'Settings', exact: true }).click({ timeout: 10_000 }).catch(() => {});
      await page.getByRole('dialog', { name: 'Settings' }).getByRole('treeitem', { name: 'Remote boxes', exact: true }).click({ timeout: 10_000 }).catch(() => {});
      await page.screenshot({ path: join(settings.shots, `${String(number + 1).padStart(2, '0')}-failed-settings.png`) }).catch(() => {});
    }
    throw error;
  } finally {
    process.off('SIGINT', interrupted);
    await cleanUp();
    keepServiceLog(data, settings.shots, say);
  }
});
