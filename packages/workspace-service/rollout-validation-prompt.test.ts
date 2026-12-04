import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { skillNamesOf, validationPrompt } from './rollout-validation.ts';
import type { WorkspaceState } from '../core/control.ts';

const run = { id: 101, run_attempt: 2, head_sha: 'a'.repeat(40) };
const pull = { node: { id: 'pr', title: 'Ship the reading list' }, pull: { id: 'pr-r', pluginId: 'github.pull-request', data: { owner: 'acme', repo: 'app', number: 42 } } } as unknown as { node: WorkspaceState['nodes'][number]; pull: WorkspaceState['resources'][number] };
const plans = [{ key: 'preview', environment: 'preview', delayMs: 0, focus: 'preview', label: 'preview' }, { key: 'live', environment: 'live', delayMs: 600_000, focus: 'live +10 min', label: 'live' }];
/** The two shapes a request takes: an existing agent asked to delegate a phase, and an agent started for a stage that leads it. */
const requests = {
  phase: { nodeId: 'rollout', title: 'App / Deploy', id: 'V3', run, pulls: [pull], delegate: true, phase: { focus: 'before production (deploy / prod)', jobs: ['deploy / staging', 'smoke'] },
    payload: { run: { id: 101, attempt: 2, commit: 'a'.repeat(40), workflow: 'App / Deploy' }, pullRequests: [{ number: 42, title: 'Ship the reading list' }], environments: [] } },
  stage: { nodeId: 'rollout', title: 'App / Deploy', id: 'V4', run, context: { sourceUrl: 'https://github.com/acme/app/actions/runs/101', content: 'App / Deploy\nOngoing · 1/2 jobs finished' },
    stage: { due: plans[1], plans } },
} as unknown as Record<'phase' | 'stage', Parameters<typeof validationPrompt>[0]>;
const golden = (name: string) => readFileSync(new URL(`./rollout-validation-prompt.${name}.golden.txt`, import.meta.url), 'utf8');

test('a Normal validation is asked with the same prompt as before speeds existed', () => {
  for (const [name, request] of Object.entries(requests)) {
    assert.equal(validationPrompt(request), golden(name), name);
  }
});

/** The prompt's paragraphs that differ from Normal's: added ones as `+`, replaced ones as `-` and `+`. */
function difference(normal: string, other: string) {
  const before = normal.split('\n\n'), after = other.split('\n\n');
  return [...before.filter(part => !after.includes(part)).map(part => `- ${part}`), ...after.filter(part => !before.includes(part)).map(part => `+ ${part}`)];
}
const HOURS = 'Do not wait for things that need hours to tell, such as long-term metrics: report those as skipped checks with a reason and the earliest time they could be checked.';

test('a Quick validation is told to finish within 3 minutes, to check superficially and to use no skills', () => {
  const request = requests.stage, normal = validationPrompt(request);
  assert.equal(validationPrompt({ ...request, speed: 'normal' }), normal);
  assert.deepEqual(difference(normal, validationPrompt({ ...request, speed: 'quick', skills: ['grafana'] })), [
    '+ Finish this validation within 3 minutes.\nMake a superficial check: the deployment finished, the service answers and nothing is obviously broken. Do no deep log or metric analysis.\nUse no skills for this validation.']);
  assert.ok(validationPrompt({ ...request, speed: 'quick' }).includes(HOURS), 'skipping what needs hours stays');
});

test('a Slow and critical validation has no time limit, checks everything, is given every skill and may wait up to 30 minutes for a signal', () => {
  const request = requests.phase, normal = validationPrompt(request), critical = validationPrompt({ ...request, speed: 'critical', skills: ['grafana', 'kubectl-logs'] });
  const changes = difference(normal, critical);
  assert.equal(changes.length, 3);
  assert.equal(changes[1], '+ There is no time limit: take the time you need.\nBe thorough: make every check you can, including ones that need waiting, and say what you could not check.\nSkills available to you: grafana, kubectl-logs. Use each one that applies to verifying a rollout.');
  assert.ok(changes[0].startsWith('- Let the rollout land') && changes[0].includes(HOURS));
  assert.equal(changes[2], changes[0].replace('- ', '+ ').replace(HOURS, 'You may wait up to 30 minutes for a signal you need, looking again at least every 30 seconds.'));
  assert.ok(critical.includes('never sleep longer than 30 seconds in one command'));
});

test(`a validation told something by the person gets one quoted section after the table's context, before the rules, the pace and the report contract`, () => {
  for (const [name, request] of Object.entries(requests)) {
    assert.equal(validationPrompt({ ...request, instructions: [] }), golden(name), `${name}: none leaves the prompt as it was`);
    const told = validationPrompt({ ...request, instructions: [{ pull: '#42', text: 'Watch the queue depth.' }, { pull: '#43', text: 'EU first.' }] });
    const changes = difference(validationPrompt(request), told);
    assert.equal(changes.length, 1, name);
    assert.ok(changes[0].startsWith('+ Additional information from the person for this rollout\'s validations.'), name);
    assert.ok(changes[0].includes('From pull request #42:\n> Watch the queue depth.') && changes[0].includes('From pull request #43:\n> EU first.'), name);
    const parts = told.split('\n\n'), at = parts.indexOf(changes[0].slice(2));
    assert.ok(at > parts.findIndex(part => part.startsWith('Context from the table') || part.startsWith('Rollout state') || part.startsWith('Read its current state')), `${name}: after the table's context`);
    for (const rule of ['Do not approve, rerun, cancel or change deployments.', 'Report on the table with workspace_report_validation', 'Let the rollout land before you judge it'])
      assert.ok(parts.findIndex(part => part.includes(rule)) > at, `${name}: ${rule} comes after`);
  }
});

test('a skills catalog that mixes in custom slash commands gives no names; one of skills only gives those that can run', () => {
  const skill = (name: string, unavailable?: string) => ({ id: name, name, description: '', ...(unavailable ? { unavailable } : {}) });
  assert.equal(skillNamesOf({ cwd: '/work', skills: [skill('grafana'), skill('deploy-notes')], warnings: [], includesCommands: true }), undefined);
  assert.deepEqual(skillNamesOf({ cwd: '/work', skills: [skill('grafana'), skill('off', 'Disabled in Codex settings')], warnings: [] }), ['grafana']);
  const critical = validationPrompt({ ...requests.phase, speed: 'critical' });
  assert.ok(critical.includes('Use every skill you have that applies to verifying a rollout.'), 'without a list the agent is told to use every skill that applies');
  assert.ok(!critical.includes('Skills available to you'));
});

test('a pull request title is one plain line in the prompt: every line break a space, no control or format characters, never half a character at the cut', () => {
  const line = (title: string) => validationPrompt({ ...requests.phase, pulls: [{ ...pull, node: { ...pull.node, title } }] }).split('\n\n').find(part => part.startsWith('Pull request behind this rollout:'))!;
  assert.equal(line('Ship the\u0085reading list\r\nnow\rtoo'), 'Pull request behind this rollout: Ship the reading list now too (https://github.com/acme/app/pull/42).');
  assert.equal(line('Ship‮ the​ \u001b[31mlist⁦﻿'), 'Pull request behind this rollout: Ship the [31mlist (https://github.com/acme/app/pull/42).');
  assert.equal(line(`${'x'.repeat(198)}\u{1F600}${'x'.repeat(10)}`), `Pull request behind this rollout: ${'x'.repeat(198)}… (https://github.com/acme/app/pull/42).`);
});
