/** The facts `act-box doctor` checks on a box (BOX-SETUP-04, -05), one line each, and how each is read. */
export const DOCTOR_FACTS = ['supervisor', 'terminal', 'disk', 'agent-cli', 'agent-sign-in', 'git-identity', 'hooks', 'github', 'repository', 'project-setup'] as const;
export type DoctorFact = typeof DOCTOR_FACTS[number];
/** Above this share of the disk used the doctor fails (BOX-DISK-01). */
export const DISK_USED_LIMIT = 0.8;
export const PRUNE_COMMAND = 'docker image prune --all --force --filter until=168h';

/** What a probe of a run program answers: its exit code and the first line it printed, which the doctor prints only for
 * the repository's branch. */
export interface ProgramResult { exitCode: number; firstLine?: string }
/** Everything the doctor reads, so it can be checked against a stand-in box. */
export interface DoctorProbes {
  /** The protocol the box supervisor answers, or a thrown error. */
  supervisorProtocol(): Promise<number>;
  /** Whether the supervisor answers `hooks.read`. */
  hooksAnswer(): Promise<boolean>;
  hookCommandPresent(): boolean;
  /** Opens a terminal with node-pty and reports how it ended. */
  terminalOpens(): Promise<boolean>;
  disk(): { totalBytes: number; freeBytes: number };
  /** Runs a program without a shell and without any secret; output is discarded. */
  run(argv: string[], options?: { cwd?: string; timeoutMs?: number }): Promise<ProgramResult>;
  /** Has the supervisor run a program with the checked session's secrets, as an agent launch on the box gets them; only its
   * exit code comes back and the doctor never holds a value. */
  runWithSecrets(argv: string[], options: { cwd: string; timeoutMs: number }): Promise<ProgramResult>;
  /** The names of the doctor's own environment and of the secrets the supervisor holds for the checked session. */
  grantedNames(): Promise<string[]>;
  /** The agent CLI's stored sign-in, as far as the doctor may know it: when it expires and whether it can renew itself. */
  storedSignIn(agent: DoctorOptions['agent']): { expiresAt?: number; renews: boolean } | undefined;
  now(): number;
}
export interface DoctorOptions {
  agent: 'claude' | 'codex';
  /** The project's folder on the box and its branch; with them the repository, GitHub and project setup are checked. */
  repository?: { folder: string; branch: string };
  /** The project's own setup command (from the transfer list), run in its folder. */
  projectSetup?: string[];
}
export interface DoctorLine { fact: DoctorFact; ok: boolean; detail: string; state?: 'sign-in expired' }

/** The tools the doctor runs, by the path the base script installs them at, so a program of the same name earlier on a path
 * is never the one run. */
export const DOCTOR_TOOLS = { claude: '/usr/local/bin/claude', codex: '/usr/local/bin/codex', git: '/usr/bin/git', gh: '/usr/bin/gh' } as const;
/** Environment variables an agent CLI signs in with; the doctor names which one is set, never its value. */
const SIGN_IN_VARIABLES: Record<DoctorOptions['agent'], string[]> = { claude: ['CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_API_KEY'], codex: ['OPENAI_API_KEY', 'CODEX_API_KEY'] };

/** Checks every fact and answers one line each; a fact that throws fails with its reason. */
export async function runDoctor(options: DoctorOptions, probes: DoctorProbes): Promise<{ lines: DoctorLine[]; ok: boolean }> {
  const lines: DoctorLine[] = [];
  const check = async (fact: DoctorFact, read: () => Promise<Omit<DoctorLine, 'fact'>> | Omit<DoctorLine, 'fact'>) => {
    try { lines.push({ fact, ...(await read()) }); }
    catch (error) { lines.push({ fact, ok: false, detail: (error as Error).message.split('\n')[0].slice(0, 200) }); }
  };
  await check('supervisor', async () => ({ ok: true, detail: `answers protocol ${await probes.supervisorProtocol()}` }));
  await check('terminal', async () => await probes.terminalOpens() ? { ok: true, detail: 'node-pty opened a terminal' } : { ok: false, detail: 'node-pty could not open a terminal' });
  await check('disk', () => {
    const { totalBytes, freeBytes } = probes.disk(), used = totalBytes ? 1 - freeBytes / totalBytes : 1, gb = (bytes: number) => Math.floor(bytes / 1024 ** 3);
    const detail = `${Math.round(used * 100)}% used, ${gb(freeBytes)} GB free`;
    return used <= DISK_USED_LIMIT ? { ok: true, detail } : { ok: false, detail: `${detail}; free room with: ${PRUNE_COMMAND}` };
  });
  await check('agent-cli', async () => (await probes.run([DOCTOR_TOOLS[options.agent], '--version'], { timeoutMs: 20_000 })).exitCode === 0 ? { ok: true, detail: `${options.agent} answers` } : { ok: false, detail: `${options.agent} does not answer --version` });
  await check('agent-sign-in', async () => {
    const names = await probes.grantedNames(), set = SIGN_IN_VARIABLES[options.agent].find(name => names.includes(name));
    if (set) return { ok: true, detail: `signed in through the granted secret ${set}` };
    const stored = probes.storedSignIn(options.agent);
    if (!stored) return { ok: false, detail: `not signed in: grant ${SIGN_IN_VARIABLES[options.agent].join(' or ')}, or sign in on the box` };
    if (stored.expiresAt !== undefined && stored.expiresAt <= probes.now() && !stored.renews) return { ok: false, detail: 'sign-in expired', state: 'sign-in expired' };
    return { ok: true, detail: 'signed in on the box' };
  });
  await check('git-identity', async () => {
    // git reads a file's includes for a commit but not for a lookup scoped to one file unless asked; the box's identity
    // is an included file.
    const [name, email] = await Promise.all([probes.run([DOCTOR_TOOLS.git, 'config', '--global', '--includes', 'user.name']), probes.run([DOCTOR_TOOLS.git, 'config', '--global', '--includes', 'user.email'])]);
    return name.exitCode === 0 && email.exitCode === 0 ? { ok: true, detail: 'name and email set' } : { ok: false, detail: 'git user.name or user.email is not set' };
  });
  await check('hooks', async () => {
    if (!probes.hookCommandPresent()) return { ok: false, detail: 'the hook command is missing from the bundle' };
    return await probes.hooksAnswer() ? { ok: true, detail: 'the supervisor journals hooks' } : { ok: false, detail: 'the supervisor does not answer hooks.read' };
  });
  if (options.repository) {
    const { folder, branch } = options.repository;
    await check('github', async () => (await probes.runWithSecrets([DOCTOR_TOOLS.gh, 'auth', 'status'], { cwd: folder, timeoutMs: 20_000 })).exitCode === 0 ? { ok: true, detail: 'gh is signed in' } : { ok: false, detail: 'gh auth status fails: grant GH_TOKEN or sign gh in' });
    await check('repository', async () => {
      const head = await probes.run([DOCTOR_TOOLS.git, '-C', folder, 'symbolic-ref', '--quiet', '--short', 'HEAD']);
      if (head.exitCode !== 0) return { ok: false, detail: `${folder} is not a clone with a branch checked out` };
      return head.firstLine === branch ? { ok: true, detail: `${folder} on ${branch}` } : { ok: false, detail: `${folder} is on ${head.firstLine ?? 'no branch'}, not ${branch}` };
    });
    if (options.projectSetup?.length) {
      await check('project-setup', async () => {
        const result = await probes.runWithSecrets(options.projectSetup!, { cwd: folder, timeoutMs: 30 * 60_000 });
        return result.exitCode === 0 ? { ok: true, detail: `${options.projectSetup![0]} succeeded` } : { ok: false, detail: `${options.projectSetup![0]} exited ${result.exitCode}` };
      });
    }
  }
  return { lines, ok: lines.every(line => line.ok) };
}

/** One line per fact, as `act-box doctor` prints them. */
export const doctorText = (lines: DoctorLine[]) => lines.map(line => `${line.ok ? 'ok  ' : 'FAIL'} ${line.fact}: ${line.detail}`).join('\n') + '\n';

/** Reads `act-box doctor [--agent claude|codex] [--repository <folder> --branch <name>] [-- <setup command…>]`. */
export function doctorArguments(argv: string[]): DoctorOptions {
  const separator = argv.indexOf('--'), own = separator === -1 ? argv : argv.slice(0, separator), setup = separator === -1 ? [] : argv.slice(separator + 1);
  const value = (flag: string) => { const index = own.indexOf(flag); return index === -1 ? undefined : own[index + 1]; };
  const agent = value('--agent') ?? 'claude', folder = value('--repository'), branch = value('--branch');
  if (agent !== 'claude' && agent !== 'codex') throw new Error('--agent is claude or codex');
  if (Boolean(folder) !== Boolean(branch)) throw new Error('--repository and --branch go together');
  if (setup.length && !folder) throw new Error('a setup command needs --repository');
  return { agent, ...(folder && branch ? { repository: { folder, branch } } : {}), ...(setup.length ? { projectSetup: setup } : {}) };
}

/** The doctor as the app runs it over the link, outside any session: it names the session whose secrets the supervisor
 * answers for (the setup's), as a goal's check does, and keeps its lines even when a fact fails. */
export function doctorCommand(argv: readonly string[], sessionId: string | undefined) {
  const quote = (part: string) => /^[A-Za-z0-9_./=:-]+$/.test(part) ? part : `'${part.replace(/'/g, `'\\''`)}'`;
  if (sessionId !== undefined && !/^[\w.-]{1,200}$/.test(sessionId)) throw new Error('Not a session id.');
  return `${sessionId ? `ACT_SESSION_ID=${sessionId} ` : ''}${argv.map(quote).join(' ')} 2>&1 || true\n`;
}
