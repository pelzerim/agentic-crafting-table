import { spawn } from 'node:child_process';
import { existsSync, readFileSync, statfsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { connectSupervisor } from '../../session-runtime/client.ts';
import { doctorArguments, doctorText, runDoctor } from '../doctor.ts';
import type { DoctorProbes, ProgramResult } from '../doctor.ts';

/**
 * `act-box doctor` (BOX-SETUP-04): checks the box and prints one line per fact, exiting 0 only when all hold. It runs as the
 * box user. `ACT_DATA_DIR` is the supervisor's folder and `ACT_BUNDLE_DIR` the installed bundle, both set by the `act-box`
 * command; `ACT_SESSION_ID`, set by the supervisor for a goal's check, names the session checked. The doctor never reads a
 * secret: it asks the supervisor for that session's names, and has the supervisor run gh and the project's setup with that
 * session's set.
 */
/** What every program the doctor runs itself sees: the folders the base script installs into, the box user's home. */
const FIXED_ENVIRONMENT = { PATH: '/usr/local/bin:/usr/bin:/bin', HOME: homedir(), LANG: 'C.UTF-8' };

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  if (command !== 'doctor') { process.stderr.write('usage: act-box doctor [--agent claude|codex] [--repository <folder> --branch <name>] [-- <project setup command>]\n'); process.exitCode = 2; return; }
  const options = doctorArguments(rest), dataDirectory = process.env.ACT_DATA_DIR ?? '', bundleDirectory = process.env.ACT_BUNDLE_DIR ?? '';
  // The session whose check runs the doctor; the supervisor names its secrets and runs programs with them.
  const sessionId = process.env.ACT_SESSION_ID;
  const run = (argv: string[], runOptions: { cwd?: string; timeoutMs?: number } = {}) => new Promise<ProgramResult>(resolve => {
    const child = spawn(argv[0], argv.slice(1), { cwd: runOptions.cwd, env: FIXED_ENVIRONMENT, stdio: ['ignore', 'pipe', 'ignore'], timeout: runOptions.timeoutMs ?? 60_000 });
    let first = '';
    child.stdout.on('data', (chunk: Buffer) => { if (first.length < 400) first += chunk.toString('utf8'); });
    child.on('error', () => resolve({ exitCode: 127 }));
    child.on('close', code => resolve({ exitCode: code ?? 1, firstLine: first.split('\n')[0].trim() }));
  });
  const supervisor = async <T>(work: (client: Awaited<ReturnType<typeof connectSupervisor>>) => Promise<T>) => {
    const client = await connectSupervisor(dataDirectory, AbortSignal.timeout(10_000));
    try { return await work(client); } finally { client.close(); }
  };
  const probes: DoctorProbes = {
    supervisorProtocol: () => supervisor(async client => (await client.call<{ protocol: number }>('hello')).protocol),
    hooksAnswer: () => supervisor(async client => { await client.call('hooks.read', { limit: 1 }); return true; }).catch(() => false),
    hookCommandPresent: () => existsSync(join(bundleDirectory, 'agent-hook.cjs')),
    terminalOpens: async () => (await run([process.execPath, '-e', `require(${JSON.stringify(join(bundleDirectory, 'node_modules', 'node-pty'))}).spawn('/bin/true', [], {}).onExit(end => process.exit(end.exitCode))`], { timeoutMs: 20_000 })).exitCode === 0,
    disk: () => { const stats = statfsSync('/'); return { totalBytes: stats.blocks * stats.bsize, freeBytes: stats.bavail * stats.bsize }; },
    run,
    grantedNames: async () => [...Object.keys(process.env).filter(name => !(name in FIXED_ENVIRONMENT) && !name.startsWith('ACT_')), ...(sessionId ? await supervisor(async client => (await client.call<{ names: string[] }>('secrets.names', { sessionId })).names).catch(() => []) : [])],
    runWithSecrets: async (argv, runOptions) => {
      if (!sessionId) return run(argv, runOptions);
      const program = argv[0].startsWith('/') ? { exitCode: 0, firstLine: argv[0] } : await run(['/usr/bin/which', argv[0]]);
      if (program.exitCode !== 0 || !program.firstLine) return { exitCode: 127 };
      return supervisor(client => client.call<ProgramResult>('secrets.run', { sessionId, argv: [program.firstLine!, ...argv.slice(1)], cwd: runOptions.cwd, timeoutSeconds: Math.ceil(runOptions.timeoutMs / 1000) }));
    },
    storedSignIn: agent => {
      // Codex keeps its sign-in in its own file; Claude Code in this one on Linux, of which only the expiry and whether it
      // can renew are read.
      if (agent === 'codex') return existsSync(join(homedir(), '.codex', 'auth.json')) ? { renews: true } : undefined;
      try {
        const stored = JSON.parse(readFileSync(join(homedir(), '.claude', '.credentials.json'), 'utf8')) as { claudeAiOauth?: { expiresAt?: number; refreshToken?: string } };
        return stored.claudeAiOauth ? { expiresAt: stored.claudeAiOauth.expiresAt, renews: Boolean(stored.claudeAiOauth.refreshToken) } : undefined;
      } catch { return undefined; }
    },
    now: Date.now,
  };
  const result = await runDoctor(options, probes);
  process.stdout.write(doctorText(result.lines));
  process.exitCode = result.ok ? 0 : 1;
}
main().catch(error => { process.stderr.write(`act-box doctor: ${(error as Error).message}\n`); process.exitCode = 2; });
