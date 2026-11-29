import test from 'node:test';
import assert from 'node:assert/strict';
import { DOCTOR_FACTS, PRUNE_COMMAND, doctorArguments, doctorText, runDoctor } from './doctor.ts';
import type { DoctorProbes, ProgramResult } from './doctor.ts';

const GB = 1024 ** 3;
function box(overrides: Partial<DoctorProbes> = {}, programs: Record<string, ProgramResult> = {}) {
  const ran: string[][] = [], withSecrets: string[][] = [];
  const probes: DoctorProbes = {
    supervisorProtocol: async () => 1, hooksAnswer: async () => true, hookCommandPresent: () => true, terminalOpens: async () => true,
    disk: () => ({ totalBytes: 150 * GB, freeBytes: 100 * GB }),
    run: async argv => { ran.push(argv); return programs[argv.join(' ')] ?? { exitCode: 0, firstLine: argv.includes('symbolic-ref') ? 'main' : '' }; },
    runWithSecrets: async argv => { withSecrets.push(argv); return programs[argv.join(' ')] ?? { exitCode: 0 }; },
    grantedNames: async () => ['PATH', 'CLAUDE_CODE_OAUTH_TOKEN'], storedSignIn: () => undefined, now: () => Date.parse('2026-11-26T10:00:00Z'),
    ...overrides,
  };
  return { probes, ran, withSecrets };
}

test('act-box doctor prints one line per fact and passes only when every fact holds', async () => {
  const { probes, ran, withSecrets } = box();
  const result = await runDoctor({ agent: 'claude', repository: { folder: '/home/ubuntu/work/app', branch: 'main' }, projectSetup: ['npm', 'ci'] }, probes);
  assert.equal(result.ok, true);
  assert.deepEqual(result.lines.map(line => line.fact), [...DOCTOR_FACTS]);
  const text = doctorText(result.lines);
  assert.equal(text.trim().split('\n').length, DOCTOR_FACTS.length);
  assert.match(text, /^ok {3}supervisor: answers protocol 1$/m);
  assert.match(text, /agent-sign-in: signed in through the granted secret CLAUDE_CODE_OAUTH_TOKEN/);
  // The project's setup and gh run with the session's secrets through the supervisor; the doctor itself never holds them.
  assert.deepEqual(withSecrets, [['/usr/bin/gh', 'auth', 'status'], ['npm', 'ci']]);
  // Tools are called by their installed path, so a program of the same name earlier on a path is never the one run.
  assert.ok(ran.every(argv => argv[0].startsWith('/')));
  assert.ok(!ran.some(argv => argv[0] === 'npm' || argv[0].endsWith('/gh')));
  // Without a repository the doctor checks the box only.
  assert.deepEqual((await runDoctor({ agent: 'claude' }, probes)).lines.map(line => line.fact), DOCTOR_FACTS.slice(0, 7));
});

test('each fact that fails says why, and a failing probe never stops the others', async () => {
  const { probes } = box({ supervisorProtocol: async () => { throw new Error('connect ENOENT /tmp/agent-crafting-table-1000/s.sock'); }, terminalOpens: async () => false,
    disk: () => ({ totalBytes: 100 * GB, freeBytes: 15 * GB }), grantedNames: async () => ['PATH'], hookCommandPresent: () => false },
  { '/usr/local/bin/claude --version': { exitCode: 127 }, '/usr/bin/git config --global --includes user.email': { exitCode: 1 }, '/usr/bin/gh auth status': { exitCode: 1 }, '/usr/bin/git -C /w symbolic-ref --quiet --short HEAD': { exitCode: 0, firstLine: 'feature' }, 'npm ci': { exitCode: 2 } });
  const result = await runDoctor({ agent: 'claude', repository: { folder: '/w', branch: 'main' }, projectSetup: ['npm', 'ci'] }, probes);
  assert.equal(result.ok, false);
  const byFact = Object.fromEntries(result.lines.map(line => [line.fact, line]));
  assert.match(byFact.supervisor.detail, /ENOENT/);
  assert.equal(byFact.terminal.ok, false);
  assert.equal(byFact.disk.ok, false); assert.ok(byFact.disk.detail.includes(PRUNE_COMMAND), 'BOX-DISK-01: the doctor names the prune command');
  assert.equal(byFact['agent-cli'].ok, false); assert.equal(byFact['agent-sign-in'].ok, false); assert.equal(byFact['git-identity'].ok, false);
  assert.equal(byFact.hooks.ok, false); assert.equal(byFact.github.ok, false);
  assert.match(byFact.repository.detail, /on feature, not main/); assert.match(byFact['project-setup'].detail, /npm exited 2/);
});

test('BOX-SETUP-05: an expired sign-in is its own state; a sign-in that renews itself is not expired', async () => {
  const past = Date.parse('2026-11-25T10:00:00Z');
  const expired = await runDoctor({ agent: 'claude' }, box({ grantedNames: async () => [], storedSignIn: () => ({ expiresAt: past, renews: false }) }).probes);
  const line = expired.lines.find(entry => entry.fact === 'agent-sign-in')!;
  assert.deepEqual([line.ok, line.detail, line.state], [false, 'sign-in expired', 'sign-in expired']);
  const renewing = await runDoctor({ agent: 'claude' }, box({ grantedNames: async () => [], storedSignIn: () => ({ expiresAt: past, renews: true }) }).probes);
  assert.equal(renewing.lines.find(entry => entry.fact === 'agent-sign-in')!.ok, true);
});

test('the doctor never prints a value: only the names of what is set', async () => {
  const value = 'sk-doctor-sentinel-value-0123456789';
  // A probe that could see a value hands the doctor names only; the program output it reads is never printed.
  const { probes } = box({ grantedNames: async () => ['GH_TOKEN', 'ANTHROPIC_API_KEY'] }, { '/usr/bin/gh auth status': { exitCode: 0, firstLine: `Token: ${value}` }, '/usr/local/bin/claude --version': { exitCode: 0, firstLine: value } });
  const text = doctorText((await runDoctor({ agent: 'claude', repository: { folder: '/w', branch: 'main' } }, probes)).lines);
  assert.ok(!text.includes(value));
});

test('act-box doctor reads its arguments without a shell', () => {
  assert.deepEqual(doctorArguments(['--repository', '/home/ubuntu/work/app', '--branch', 'main', '--', 'npm', 'ci']), { agent: 'claude', repository: { folder: '/home/ubuntu/work/app', branch: 'main' }, projectSetup: ['npm', 'ci'] });
  assert.deepEqual(doctorArguments(['--agent', 'codex']), { agent: 'codex' });
  assert.throws(() => doctorArguments(['--repository', '/w']), /go together/);
  assert.throws(() => doctorArguments(['--', 'npm', 'ci']), /needs --repository/);
  assert.throws(() => doctorArguments(['--agent', 'bash']), /claude or codex/);
});

test('the doctor reads the git identity the way git commits do: through the global file\'s includes, where the box\'s identity is put', async () => {
  const { probes, ran } = box();
  await runDoctor({ agent: 'claude' }, probes);
  const identity = ran.filter(argv => argv.includes('config'));
  assert.deepEqual(identity.map(argv => argv.slice(1)), [['config', '--global', '--includes', 'user.name'], ['config', '--global', '--includes', 'user.email']]);
});
