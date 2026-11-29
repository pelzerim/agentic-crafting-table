import { BOX_HOME } from '../../../../packages/remote-boxes/install.ts';

/**
 * What goes to a box (BOX-SETUP-02), as Settings → Remote boxes chooses it: the project's repository, the git identity, the
 * skill folders and the standing instructions, and the project's setup command. Secrets are not chosen here: a box gets
 * the grants of its agent (SECRET-05). Nothing is reviewed per box.
 */
export type TransferEntry =
  | { id: 'repository'; kind: 'repository'; remote: string; branch: string; source: string }
  | { id: 'git-identity'; kind: 'git-identity'; source: string }
  | { id: string; kind: 'skill'; name: string; source: string; files: TransferFile[] }
  | { id: 'instructions'; kind: 'instructions'; source: string }
  | { id: 'project-setup'; kind: 'project-setup'; argv: string[] };

/** A file of a skill folder, by its path inside the folder. */
export interface TransferFile { path: string; size: number }
/** What is read from this computer; tests give a stand-in, never the real home folder. */
export interface TransferSources {
  /** Runs git without a shell in `folder` and answers its first line, or undefined when it fails. */
  git(folder: string | undefined, args: string[]): Promise<string | undefined>;
  /** The person's agent skill folders: each one's name, folder and regular files. */
  skills(): { name: string; folder: string; files: TransferFile[] }[];
  /** The person's standing instructions file, when there is one. */
  instructions(): string | undefined;
  /** A regular file's bytes, never through a link. */
  read(path: string): Buffer;
}
export interface TransferInput { projectFolder?: string; projectSetup?: string[] }
/** The person's choices in Settings → Remote boxes → What goes to a box. Skills are kept as the ones unticked, so a skill
 * found later goes by default. */
export interface TransferChoices { uncheckedSkills: string[]; instructions: boolean; repository: boolean }
export const TRANSFER_DEFAULTS: TransferChoices = { uncheckedSkills: [], instructions: false, repository: true };

/** Files never copied, whatever folder they are in: sign-ins, keys, environment and configuration files that can hold tokens.
 * Any file or folder whose name starts with a dot (`.git` among them) is never copied either. */
const CREDENTIAL_FILE = /(^|\/)(\.env(\..*)?|\.credentials\.json|credentials(\.json)?|auth\.json|\.netrc|\.npmrc|\.pypirc|config|id_[a-z0-9]+(\.pub)?|[^/]*\.(pem|key|p12|pfx|ya?ml|toml)|[^/]*(token|secret)[^/]*)$/i;
/** A name that is a plain path on the box. */
const PLAIN = /^[A-Za-z0-9._-]{1,100}$/;
const SKILL_LIMIT = { files: 200, bytes: 2 * 1024 * 1024 };

/** A remote's address without anything that signs in: user info, query and fragment are dropped. Only https, ssh and
 * scp-form (`git@host:path`) remotes are offered; any other answers undefined and the repository is not listed. */
export function remoteWithoutSignIn(remote: string): string | undefined {
  if (/^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+:[A-Za-z0-9._~\/-]+$/.test(remote)) return remote;
  let url: URL;
  try { url = new URL(remote); } catch { return undefined; }
  if (url.protocol !== 'https:' && url.protocol !== 'ssh:') return undefined;
  if (url.protocol === 'https:') { url.username = ''; url.password = ''; } else url.password = '';
  url.search = ''; url.hash = '';
  return url.toString();
}

/** The skills Settings offers, by name and folder, and the standing instructions file: names and sources only. */
export function offeredSources(sources: TransferSources) {
  const instructions = sources.instructions();
  return { skills: copiedSkills(sources).map(skill => ({ name: skill.name, source: skill.folder })), ...(instructions ? { instructions } : {}) };
}
function copiedSkills(sources: TransferSources) {
  return sources.skills().filter(skill => PLAIN.test(skill.name)).map(skill => ({ ...skill, files: copiedFiles(skill.files) })).filter(skill => skill.files.length).sort((a, b) => a.name.localeCompare(b.name));
}
/** What goes to a box for its agent's project, by the person's choices: its repository and branch, the git identity, every
 * skill not unticked (credential files left out), the standing instructions when ticked, and the project's setup command. */
export async function transferList(input: TransferInput, sources: TransferSources, choices: TransferChoices): Promise<TransferEntry[]> {
  const entries: TransferEntry[] = [];
  if (input.projectFolder && choices.repository) {
    const remote = await sources.git(input.projectFolder, ['remote', 'get-url', 'origin']), branch = await sources.git(input.projectFolder, ['rev-parse', '--abbrev-ref', 'HEAD']);
    const offered = remote ? remoteWithoutSignIn(remote) : undefined;
    if (offered && branch && branch !== 'HEAD') entries.push({ id: 'repository', kind: 'repository', remote: offered, branch, source: input.projectFolder });
  }
  if (await sources.git(undefined, ['config', '--global', 'user.email'])) entries.push({ id: 'git-identity', kind: 'git-identity', source: 'git config --global user.name, user.email' });
  const unchecked = new Set(choices.uncheckedSkills);
  for (const skill of copiedSkills(sources).filter(skill => !unchecked.has(skill.name))) entries.push({ id: `skill:${skill.name}`, kind: 'skill', name: skill.name, source: skill.folder, files: skill.files });
  const instructions = choices.instructions ? sources.instructions() : undefined;
  if (instructions) entries.push({ id: 'instructions', kind: 'instructions', source: instructions });
  if (input.projectSetup?.length) entries.push({ id: 'project-setup', kind: 'project-setup', argv: input.projectSetup });
  return entries;
}
/** The files of a skill folder that are copied: plain paths, no credential files, within the size limits. */
export function copiedFiles(files: TransferFile[]) {
  const plain = files.filter(file => file.path.split('/').every(part => PLAIN.test(part) && !part.startsWith('.')) && !CREDENTIAL_FILE.test(file.path));
  let bytes = 0;
  return plain.slice(0, SKILL_LIMIT.files).filter(file => (bytes += file.size) <= SKILL_LIMIT.bytes);
}
/** Where a copied entry lands on the box. */
export const BOX_SKILLS = `${BOX_HOME}/.claude/skills`, BOX_INSTRUCTIONS = `${BOX_HOME}/.claude/CLAUDE.md`, BOX_GIT_IDENTITY = `${BOX_HOME}/.act-box/transfer/gitconfig`;
/** The git configuration a box gets: the person's name and email, and unsigned commits (lesson 11). */
export function gitIdentityFile(name: string, email: string) {
  const quoted = (value: string) => `"${value.replace(/[\\"]/g, match => `\\${match}`).replace(/[\r\n]/g, ' ')}"`;
  return `[user]\n\tname = ${quoted(name)}\n\temail = ${quoted(email)}\n[commit]\n\tgpgsign = false\n[tag]\n\tgpgsign = false\n`;
}
export const includeGitIdentityCommand = `git config --global include.path ${BOX_GIT_IDENTITY}\n`;

/** The folder of the project's clone on the box. */
export function boxProjectFolder(remote: string) {
  const name = (remote.replace(/\.git$/, '').split(/[/:]/).pop() ?? '').replace(/[^A-Za-z0-9._-]/g, '-').replace(/^[.-]+/, '') || 'project';
  return `${BOX_HOME}/work/${name.slice(0, 100)}`;
}
