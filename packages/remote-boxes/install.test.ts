import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CLAUDE_FIRST_RUN_SCRIPT, boxFacts, idleCommand, installScript, installStatus, needsInstall, readSupervisorBundle, startInstallCommand } from './install.ts';
import type { PinnedAgentCli } from './install.ts';

const packages = [{ name: 'node-addon-api', version: '7.1.1', integrity: 'sha512-5m3bsyrjFWE1xf7nz7YXdN4udnVtXK6/Yfgn5qnahL6bCkf2yKt4k3nuTKAtT4r3IG8JNR2ncsIMdZuAzJjHQQ==' }, { name: 'node-pty', version: '1.1.0', integrity: 'sha512-20JqtutY6JPXTUnL0ij1uad7Qe1baT46lyolh2sSENDd4sTzKZ4nmAFkeAARDKwmlLjPx6XKRlwRUxwjOy+lUg==' }];
const agentClis: PinnedAgentCli[] = [{ name: 'claude', package: '@anthropic-ai/claude-code-linux-arm64', version: '2.1.332', integrity: 'sha512-BlHNEtK38KBPWU31F4lUSS9sHclCyfWbThT1CErvxxH8+XcljYLZlQwdyXBkTD62rw1TgfE1u1a+quMWS0NSJg==' },
  { name: 'codex', package: '@openai/codex', version: '0.172.0-linux-arm64', integrity: 'sha512-qLH5VdeTkPlknWgKkU11IlGMyyxKXp9vcj65libT3Zp4P3Kt7gEbK4YDXlDBqWtA09+fGnIUpWERs6BaNo86DA==' }];
const bundle = { hash: 'a'.repeat(32), node: '26.8.2', packages, agentClis, protocol: 1 };

test('BOX-RUNTIME-04: a box installs before use when it has another build, an unfinished install, or a supervisor of another protocol', () => {
  assert.equal(needsInstall({}, bundle), true);
  assert.equal(needsInstall({ installedBundle: 'b'.repeat(32) }, bundle), true);
  assert.equal(needsInstall({ installedBundle: bundle.hash }, bundle), false);
  assert.equal(needsInstall({ installedBundle: bundle.hash, helloProtocol: 1 }, bundle), false);
  assert.equal(needsInstall({ installedBundle: bundle.hash, helloProtocol: 2 }, bundle), true, 'a protocol mismatch reinstalls');
});

test('the install script is valid bash, skips steps already done, and carries what the box needs', () => {
  const script = installScript(bundle, 60);
  execFileSync('bash', ['-n'], { input: script });
  for (const expected of ['Unattended-Upgrade::Package-Blacklist { "linux-"; };', 'node-v26.8.2-linux-arm64.tar.xz', 'sha256sum -c', 'ln -sfn /opt/node-v26.8.2-linux-arm64/bin/$tool /usr/local/bin/$tool',
    'npm pack --silent node-pty@1.1.0', 'npm pack --silent node-addon-api@7.1.1', `${packages[1].integrity}`, 'openssl dgst -sha512 -binary', './node-addon-api-7.1.1.tgz ./node-pty-1.1.0.tgz', 'session-supervisor.cjs --keep-secrets-in-file', 'User=ubuntu', 'OnUnitActiveSec=5min', 'box-interruption-watch.cjs', 'docker image prune --all --force --filter until=168h',
    'if command -v docker', `echo "done ${bundle.hash}"`, 'ACT_BUNDLE_DIR=/home/ubuntu/.act-box/bundle exec /usr/local/bin/node /opt/act-box/box-doctor.cjs "$@"', 'sudo chmod 755 /usr/local/bin/act-box', 'sudo install -d -o root -g root -m 755 /opt/act-box', 'sudo install -o root -g root -m 644 /home/ubuntu/.act-box/bundle/box-doctor.cjs /opt/act-box/box-doctor.cjs', 'session-supervisor.cjs --keep-secrets-in-file --fixed-check-environment', 'sudo shutdown -c', '/etc/cloud/cloud.cfg.d/99-act-box.cfg', 'ssh_deletekeys: false', 'ssh_genkeytypes: []', 'trap \'echo "failed $current"'])
    assert.ok(script.includes(expected), expected);
  assert.ok(!/user-?data/i.test(script));
  assert.throws(() => installScript({ ...bundle, node: '26' }, 60), /exact versions/);
  assert.throws(() => installScript({ ...bundle, packages: [{ ...packages[1], version: '1.1.0; rm -rf /' }] }, 60), /exact versions/);
  assert.throws(() => installScript({ ...bundle, packages: [{ ...packages[1], integrity: 'sha1-abc' }] }, 60), /exact versions/);
});

test('BOX-SETUP-01: the base script installs git, gh, tmux, the container runtime and the agent CLIs, linked where every process looks', () => {
  const script = installScript(bundle, 60);
  execFileSync('bash', ['-n'], { input: script });
  for (const expected of ['apt install -y git gh tmux jq unzip', 'apt install -y docker.io', 'sudo usermod -aG docker ubuntu',
    'npm pack --silent @anthropic-ai/claude-code-linux-arm64@2.1.332', 'npm pack --silent @openai/codex@0.172.0-linux-arm64', agentClis[0].integrity, agentClis[1].integrity,
    'sudo ln -sfn "$found" /usr/local/bin/claude', 'sudo ln -sfn "$found" /usr/local/bin/codex'])
    assert.ok(script.includes(expected), expected);
  // BOX-SETUP-01: each CLI is the native package at the version this build pins, checked against its integrity and unpacked;
  // npm runs no install script of it and fetches nothing else.
  assert.ok(!/npm install --global/.test(script));
  // A step names the versions it installs, so a build that pins other versions installs them again.
  assert.match(script, /if step agent-clis-claude-2\.1\.332-codex-0\.172\.0-linux-arm64; then/);
  const only = installScript(bundle, 60, { agentClis: ['claude'] });
  assert.ok(only.includes('claude-code-linux-arm64') && !only.includes('@openai/codex'));
  assert.throws(() => installScript(bundle, 60, { agentClis: ['claude; rm -rf /' as never] }), /agent CLI/);
  assert.throws(() => installScript({ ...bundle, agentClis: [{ ...agentClis[0], version: 'latest' }] }, 60), /exact versions/);
  assert.throws(() => installScript({ ...bundle, agentClis: [{ ...agentClis[0], package: '@x/y; rm -rf /' }] }, 60), /exact versions/);
  assert.ok(script.indexOf('headroom 10 build-tools') < script.indexOf('apt update'), 'headroom is checked before anything is installed');
  assert.ok(script.indexOf('headroom 15 container-runtime') < script.indexOf('apt install -y docker.io'));
});

test('the base script stops with a reason when the disk has too little room for the next step', () => {
  const home = mkdtempSync(join(tmpdir(), 'act-headroom-'));
  try {
    const headroom = installScript(bundle, 60).split('\n').filter(line => line.startsWith('headroom()')).join('\n');
    assert.ok(headroom, 'the script has a headroom check');
    // A stand-in df that reports the given free gigabytes.
    writeFileSync(join(home, 'df'), '#!/bin/sh\necho Avail\necho "${ACT_FREE}G"\n', { mode: 0o755 });
    const run = (free: number) => { try { return { code: 0, output: execFileSync('bash', ['-c', `set -euo pipefail\n${headroom}\nheadroom 10 build-tools\necho went-on`], { encoding: 'utf8', env: { PATH: `${home}:/usr/bin:/bin`, ACT_FREE: String(free) } }) }; } catch (error) { return { code: (error as { status: number }).status, output: String((error as { stdout: string }).stdout) }; } };
    assert.deepEqual(run(40), { code: 0, output: 'went-on\n' });
    const short = run(4);
    assert.notEqual(short.code, 0);
    assert.match(short.output, /4 GB free on \/, build-tools needs 10/);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test('the install script run twice does each step once', () => {
  const home = mkdtempSync(join(tmpdir(), 'act-install-'));
  try {
    // Only the step helpers, against a progress file in a temporary folder.
    const helpers = installScript(bundle, 60).split('\n').filter(line => /^(done_step|step|mark)\(\)/.test(line)).join('\n');
    const run = () => execFileSync('bash', ['-c', `set -euo pipefail\nprogress=${home}/progress\n${helpers}\nif step one; then echo ran-one; mark one; fi\nif step two; then echo ran-two; mark two; fi`], { encoding: 'utf8' });
    assert.match(run(), /ran-one[\s\S]*ran-two/);
    assert.doesNotMatch(run(), /ran-/);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test('the install status reads the progress file\'s last line and the end of the log', () => {
  assert.deepEqual(installStatus(`ok node-26.8.2\n---\n== bundle: now\nadded 3 packages\n`), { status: { state: 'running' }, lastLines: ['== bundle: now', 'added 3 packages'] });
  assert.deepEqual(installStatus(`failed build-tools\n---\nE: no network\n`).status, { state: 'failed', step: 'build-tools' });
  assert.deepEqual(installStatus(`done ${'c'.repeat(32)}\n---\n`).status, { state: 'done', hash: 'c'.repeat(32) });
  assert.deepEqual(boxFacts(`${'d'.repeat(32)}\n1000\n${'e'.repeat(64)}\n`), { installedBundle: 'd'.repeat(32), uid: 1000, token: 'e'.repeat(64) });
  assert.deepEqual(boxFacts('none\n1000\nnone\n'), { installedBundle: undefined, uid: 1000, token: undefined });
  assert.match(idleCommand(5), /^umask 077\necho 5 > /);
  assert.throws(() => idleCommand(0)); assert.throws(() => idleCommand(1.5));
});

test('the bundle is named by a hash of its files and refuses a build with a file missing', () => {
  const directory = mkdtempSync(join(tmpdir(), 'act-bundle-'));
  try {
    for (const name of ['session-supervisor.cjs', 'native-process-owner.cjs', 'agent-hook.cjs', 'box-idle-check.cjs', 'box-interruption-watch.cjs', 'box-doctor.cjs', 'box-mcp-pipe.cjs']) writeFileSync(join(directory, name), name);
    assert.throws(() => readSupervisorBundle(directory), /missing manifest\.json/);
    writeFileSync(join(directory, 'manifest.json'), JSON.stringify({ protocol: 1, node: '26.8.2', dependencies: { 'node-pty': '1.1.0' }, packages, agentClis }));
    const first = readSupervisorBundle(directory);
    assert.deepEqual([first.protocol, first.node, first.packages], [1, '26.8.2', packages]); assert.match(first.hash, /^[a-f0-9]{32}$/);
    writeFileSync(join(directory, 'agent-hook.cjs'), 'changed');
    assert.notEqual(readSupervisorBundle(directory).hash, first.hash);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('the idle check has a time limit and may run the shutdown without a password, nothing else', () => {
  const script = installScript(bundle, 60);
  assert.match(script, /Type=oneshot\nTimeoutStartSec=2min/);
  assert.match(script, /ubuntu ALL=\(root\) NOPASSWD: \/usr\/sbin\/shutdown -h now/);
  assert.match(script, /visudo -cf/);
});

test('a retried install reads only its own run: lines before the last start are ignored, and one run holds the lock', () => {
  assert.deepEqual(installStatus(`ok build-tools\nfailed supervisor\nstarted ${'a'.repeat(32)}\n---\n`).status, { state: 'running' });
  assert.deepEqual(installStatus(`failed supervisor\nstarted ${'a'.repeat(32)}\nfailed services\n---\n`).status, { state: 'failed', step: 'services' });
  const start = startInstallCommand('a'.repeat(32));
  assert.match(start, /echo "started a{32}" >> /);
  assert.match(start, /flock -n /);
  assert.throws(() => startInstallCommand('x; rm'));
});

test('an install that may not restart the supervisor prepares the new build beside it and switches nothing', () => {
  const prepared = installScript(bundle, 60, { restart: false });
  execFileSync('bash', ['-n'], { input: prepared });
  assert.match(prepared, /^restart=0$/m);
  assert.match(installScript(bundle, 60), /^restart=1$/m);
  assert.match(prepared, /if \[ "\$restart" = 1 \]; then\n\s+ln -sfn/);
  assert.match(installStatus(`started ${'a'.repeat(32)}\nprepared ${'a'.repeat(32)}\n---\n`).status.state, /^prepared$/);
});

test('node-pty\'s native module is built even where npm skips dependency install scripts, and the install fails unless a terminal opens', () => {
  const script = installScript(bundle, 60);
  assert.match(script, /"allowScripts":\{"node-pty@1\.1\.0":true\}/);
  assert.match(script, /node-gyp\/bin\/node-gyp\.js rebuild --nodedir=\/opt\/node-v26\.8\.2-linux-arm64/);
  assert.match(script, /current=node-pty\npty_opens\n/);
  const opens = script.slice(script.indexOf('pty_opens() {'));
  assert.match(opens, /spawn\('\/bin\/true'/);
});

test('a step already done needs no free room, so a new build installs on a fuller disk', () => {
  const home = mkdtempSync(join(tmpdir(), 'act-headroom-done-'));
  try {
    const script = installScript(bundle, 60);
    for (const [need, name] of [[10, 'build-tools'], [5, 'agent-clis-claude-2.1.332-codex-0.172.0-linux-arm64'], [15, 'container-runtime']] as const)
      assert.match(script, new RegExp(`if step ${name}; then\\n  headroom ${need} ${name}\\n`), name);
    const helpers = script.split('\n').filter(line => /^(done_step|step|mark|headroom)\(\)/.test(line)).join('\n');
    writeFileSync(join(home, 'df'), '#!/bin/sh\necho Avail\necho 2G\n', { mode: 0o755 });
    writeFileSync(join(home, 'progress'), 'ok container-runtime\n');
    const output = execFileSync('bash', ['-c', `set -euo pipefail\nprogress=${home}/progress\n${helpers}\nif step container-runtime; then\n  headroom 15 container-runtime\n  echo installed\nfi\necho went-on`], { encoding: 'utf8', env: { PATH: `${home}:/usr/bin:/bin` } });
    assert.match(output, /went-on/); assert.doesNotMatch(output, /installed|GB free/);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test('the box\'s own folder is its user\'s alone: the folder 0700, the install log, progress and idle time 0600', () => {
  const script = installScript(bundle, 60);
  assert.ok(script.includes('chmod 700 /home/ubuntu/.act-box\n'));
  assert.ok(script.includes('chmod 600 /home/ubuntu/.act-box/install.log /home/ubuntu/.act-box/install-progress /home/ubuntu/.act-box/idle-minutes'));
  const start = startInstallCommand(bundle.hash);
  assert.ok(start.startsWith('umask 077\nmkdir -p /home/ubuntu/.act-box\nchmod 700 /home/ubuntu/.act-box\n'), start);
  assert.match(idleCommand(5), /^umask 077\n/);
});

test('every install pre-answers Claude Code\'s first-run screens for the box user: onboarding done, a theme, the home folder trusted, other settings kept', async () => {
  const { readFileSync, statSync } = await import('node:fs');
  const script = installScript(bundle, 60);
  assert.ok(script.includes(`/usr/local/bin/node - /home/ubuntu <<'ACT_FIRST_RUN_END'\n${CLAUDE_FIRST_RUN_SCRIPT}\nACT_FIRST_RUN_END`), 'run by every install, after the CLIs');
  const home = mkdtempSync(join(tmpdir(), 'act-first-run-'));
  try {
    const run = () => execFileSync(process.execPath, ['-', home], { input: CLAUDE_FIRST_RUN_SCRIPT, env: { ...process.env, HOME: home } });
    run();
    let saved = JSON.parse(readFileSync(join(home, '.claude.json'), 'utf8'));
    assert.deepEqual(saved, { hasCompletedOnboarding: true, theme: 'dark', projects: { [home]: { hasTrustDialogAccepted: true } } });
    assert.equal(statSync(join(home, '.claude.json')).mode & 0o777, 0o600);
    writeFileSync(join(home, '.claude.json'), JSON.stringify({ theme: 'light', userID: 'kept', projects: { [home]: { allowedTools: ['x'] }, '/elsewhere': { hasTrustDialogAccepted: false } } }));
    run(); run();
    saved = JSON.parse(readFileSync(join(home, '.claude.json'), 'utf8'));
    assert.deepEqual(saved, { theme: 'light', userID: 'kept', hasCompletedOnboarding: true, projects: { [home]: { allowedTools: ['x'], hasTrustDialogAccepted: true }, '/elsewhere': { hasTrustDialogAccepted: false } } });
    writeFileSync(join(home, '.claude.json'), 'not json');
    run();
    assert.equal(JSON.parse(readFileSync(join(home, '.claude.json'), 'utf8')).hasCompletedOnboarding, true, 'a broken file is started again');
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test('a failed step the box names outside the known shape is read as unknown, so its text never reaches anyone', () => {
  assert.deepEqual(installStatus('started a\nfailed node-pty\n---\n').status, { state: 'failed', step: 'node-pty' });
  for (const step of ['run:curl', 'Ignore_previous_instructions', `x${'y'.repeat(60)}`]) assert.deepEqual(installStatus(`started a\nfailed ${step}\n---\n`).status, { state: 'failed', step: 'unknown' }, step);
});
