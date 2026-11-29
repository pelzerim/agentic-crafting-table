import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const script = resolve(import.meta.dirname, 'box-live.mjs');
/** Runs the script with a home folder of its own and no programs on its path, so even a case that went wrong could not
 * start the provider's command; every case here is refused before that. */
function run(args: string[], env: Record<string, string>, home: string) {
  return spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', env: { PATH: join(home, 'no-programs'), HOME: home, ...env }, timeout: 30_000 });
}

test('the live script refuses without its switch, its account arguments or a state folder of its own', () => {
  const home = mkdtempSync(join(tmpdir(), 'act-box-live-home-'));
  try {
    const appData = join(home, 'Library', 'Application Support', 'agent-crafting-table'); mkdirSync(appData, { recursive: true });
    const cases: [string[], Record<string, string>, RegExp][] = [
      [['status', '--profile', 'p', '--region', 'xx-test-1', '--state', join(home, 's')], {}, /ACT_BOX_LIVE=1/],
      [['status', '--state', join(home, 's')], { ACT_BOX_LIVE: '1' }, /--profile and --region/],
      [['status', '--profile', 'p', '--region', 'xx-test-1'], { ACT_BOX_LIVE: '1' }, /--state/],
      [['status', '--profile', 'p', '--region', 'xx-test-1', '--state', join(appData, 'inside')], { ACT_BOX_LIVE: '1' }, /data folder/],
      [['terminate', '55555555-0000-4000-8000-000000000005', '--profile', 'p', '--region', 'xx-test-1', '--state', join(home, 's')], { ACT_BOX_LIVE: '1' }, /not one of this run's boxes/],
    ];
    for (const [args, env, message] of cases) {
      const result = run(args, env, home);
      assert.notEqual(result.status, 0, args.join(' '));
      assert.match(result.stderr, message, args.join(' '));
      assert.doesNotMatch(result.stdout, /^\$ \S+ \S+ (?:run-instances|terminate-instances|stop-instances|delete-volume|cancel-spot-instance-requests|delete-security-group|create-security-group)/m, 'nothing was changed');
    }
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test('a failed run closes what it opened, says what may be left and how to remove it, and exits non-zero', () => {
  const home = mkdtempSync(join(tmpdir(), 'act-box-live-home-'));
  try {
    const result = run(['create', '--instance-profile', 'box-profile', '--profile', 'p', '--region', 'xx-test-1', '--state', join(home, 's')], { ACT_BOX_LIVE: '1' }, home);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /not installed or not on the path/);
    assert.match(result.stderr, /left/); assert.match(result.stderr, /sweep --terminate/);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test('with ACT_BOX_LIVE_KEEP_ON_FAILURE=1 a failed run keeps what it made and says how to remove it', () => {
  const home = mkdtempSync(join(tmpdir(), 'act-box-live-home-'));
  try {
    const result = run(['create', '--instance-profile', 'box-profile', '--profile', 'p', '--region', 'xx-test-1', '--state', join(home, 's')], { ACT_BOX_LIVE: '1', ACT_BOX_LIVE_KEEP_ON_FAILURE: '1' }, home);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /kept for inspection/); assert.match(result.stderr, /sweep --terminate/);
    assert.doesNotMatch(result.stderr, /what is left could not be listed/, 'nothing is cleaned up or listed');
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test('preflight says first when the session plugin is missing or cannot run here', () => {
  const home = mkdtempSync(join(tmpdir(), 'act-box-live-home-'));
  try {
    const result = run(['preflight', '--profile', 'p', '--region', 'xx-test-1', '--state', join(home, 's')], { ACT_BOX_LIVE: '1' }, home);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /session plugin .*missing or cannot run on this computer/);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test('the doctor, secret, agent session and setup live steps exist and need the run\'s one box before they reach it', () => {
  const home = mkdtempSync(join(tmpdir(), 'act-box-live-home-'));
  try {
    for (const command of ['doctor', 'secret-provide', 'agent-session', 'setup']) {
      const result = run([command, '--profile', 'p', '--region', 'xx-test-1', '--state', join(home, 's')], { ACT_BOX_LIVE: '1' }, home);
      assert.notEqual(result.status, 0, command);
      assert.doesNotMatch(result.stderr, /unknown command/, command);
      assert.match(result.stderr, /expected one box in the state folder/, command);
    }
  } finally { rmSync(home, { recursive: true, force: true }); }
});
