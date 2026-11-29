import { boxLastLines } from './box-text.ts';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BOX_USER } from './lifecycle.ts';
import { BOX_SUPERVISOR_DIRECTORY } from './link.ts';

/** The box's own folder: the install script, its progress and log, the idle time and the installed bundles. */
export const BOX_DIRECTORY = `/home/${BOX_USER}/.act-box`;
export const INSTALL_SCRIPT = `${BOX_DIRECTORY}/install.sh`, INSTALL_PROGRESS = `${BOX_DIRECTORY}/install-progress`, INSTALL_LOG = `${BOX_DIRECTORY}/install.log`;
export const IDLE_FILE = `${BOX_DIRECTORY}/idle-minutes`;
/** The box user's home, where an agent on the box starts when it names no folder. */
export const BOX_HOME = `/home/${BOX_USER}`;
/** The agent CLIs the base script links into a folder every process sees (lesson 5), as a launch prepared for a box names them. */
export const BOX_AGENT_EXECUTABLES = {
  claude: { executable: '/usr/local/bin/claude', version: 'installed on the box' },
  codex: { executable: '/usr/local/bin/codex', version: 'installed on the box' },
} as const;
/** The agent CLIs the base script can install (BOX-SETUP-01). */
export type BoxAgentCli = 'claude' | 'codex';
/** An agent CLI as a build pins it (`packages/remote-boxes/agent-clis.json`, updated with app releases): the npm package
 * that holds its native Linux arm64 program, at an exact version, with the registry's integrity. */
export interface PinnedAgentCli { name: BoxAgentCli; package: string; version: string; integrity: string }
/** Installed when the person names none: Claude Code and Codex, at the version current when the box is set up. */
export const DEFAULT_BOX_AGENT_CLIS: readonly BoxAgentCli[] = ['claude', 'codex'];
/** Whether `path` is a folder an agent on the box may work in: absolute, inside the box user's home, plain names only. */
export function isBoxFolder(path: string) {
  return (path === BOX_HOME || path.startsWith(`${BOX_HOME}/`)) && /^[A-Za-z0-9._/-]+$/.test(path) && !path.split('/').some(part => part === '..' || part === '.');
}
/** The files of the standalone build a box runs (`dist/supervisor-node`), without source maps. */
const BUNDLE_FILES = ['session-supervisor.cjs', 'native-process-owner.cjs', 'agent-hook.cjs', 'box-idle-check.cjs', 'box-interruption-watch.cjs', 'box-doctor.cjs', 'box-mcp-pipe.cjs', 'manifest.json'];

/** A package installed on the box beside the supervisor, pinned by version and the integrity the app's lockfile has. */
export interface PinnedPackage { name: string; version: string; integrity: string }
export interface SupervisorBundle { directory: string; files: { name: string; content: Buffer }[]; hash: string; protocol: number; node: string; packages: PinnedPackage[]; agentClis: PinnedAgentCli[] }
/** Reads the standalone build and names it by a hash of its files, so a box with any other build installs this one. */
export function readSupervisorBundle(directory: string): SupervisorBundle {
  const present = new Set(readdirSync(directory));
  const missing = BUNDLE_FILES.filter(name => !present.has(name));
  if (missing.length) throw new Error(`The supervisor build is missing ${missing.join(', ')}. Run npm run build.`);
  const files = BUNDLE_FILES.map(name => ({ name, content: readFileSync(join(directory, name)) }));
  const hash = createHash('sha256');
  for (const file of files) hash.update(`${file.name}\0${file.content.length}\0`).update(file.content);
  const manifest = JSON.parse(files.find(file => file.name === 'manifest.json')!.content.toString('utf8')) as { protocol: number; node: string; packages?: PinnedPackage[]; agentClis?: PinnedAgentCli[] };
  if (!manifest.packages?.length || !manifest.agentClis?.length) throw new Error('The supervisor build pins no packages. Run npm run build.');
  return { directory, files, hash: hash.digest('hex').slice(0, 32), protocol: manifest.protocol, node: manifest.node, packages: manifest.packages, agentClis: manifest.agentClis };
}
export const bundleDirectory = (hash: string) => `${BOX_DIRECTORY}/bundle-${hash}`;

/**
 * Claude Code's first run shows screens before it reads a prompt: the onboarding (a theme), whether to trust the folder,
 * and the confirmation for running without permission prompts. Nobody is on a box to answer them, so every install
 * answers the first two in the box user's `~/.claude.json` (onboarding done, a theme if none, the home folder trusted,
 * which covers every folder under it), keeping whatever else is there; the launch answers the third (`--settings`).
 * Run as `node - <home>`.
 */
export const CLAUDE_FIRST_RUN_SCRIPT = `const { readFileSync, renameSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const home = process.argv[2], file = join(home, '.claude.json');
let saved = {};
try { saved = JSON.parse(readFileSync(file, 'utf8')); } catch { saved = {}; }
if (!saved || typeof saved !== 'object' || Array.isArray(saved)) saved = {};
saved.hasCompletedOnboarding = true;
if (typeof saved.theme !== 'string') saved.theme = 'dark';
const projects = saved.projects && typeof saved.projects === 'object' ? saved.projects : {};
projects[home] = { ...(projects[home] && typeof projects[home] === 'object' ? projects[home] : {}), hasTrustDialogAccepted: true };
saved.projects = projects;
writeFileSync(file + '.act-new', JSON.stringify(saved, null, 2), { mode: 0o600 });
renameSync(file + '.act-new', file);`;
/** Whether the box needs the install step before its supervisor is used (BOX-RUNTIME-04): never installed, another
 * build, an install that did not finish, or a supervisor that answers another protocol. */
export function needsInstall(box: { installedBundle?: string; helloProtocol?: number }, bundle: Pick<SupervisorBundle, 'hash' | 'protocol'>) {
  if (box.installedBundle !== bundle.hash) return true;
  return box.helloProtocol !== undefined && box.helloProtocol !== bundle.protocol;
}

const VERSION = /^\d+\.\d+\.\d+$/;
/**
 * The install step, the box's base script (BOX-SETUP-01): idempotent, each step recorded in the progress file and
 * skipped when done, everything it prints kept in the log. Before each step that fills the disk the free room on `/` is
 * checked and the step fails with the numbers when it is short. Kernel upgrades off (BOX-UPGRADE-01); build tools, git,
 * gh, tmux; the agent CLIs at the build's pinned versions, checked against their integrity, into `/opt/act-agents`, linked
 * into /usr/local/bin; the container runtime with the box
 * user in its group, its logs capped and a weekly-age image prune (BOX-DISK-01); Node from the official arm64 tarball,
 * checked against its published checksum and linked into /usr/local/bin; node-pty at the build's version; the supervisor
 * as a service of the box user started at boot, keeping its secrets in its file; the idle timer and the stop watcher.
 * The bundle's files are copied before it runs. The last line of the progress file is `done <hash>` or `failed <step>`.
 */
export function installScript(bundle: Pick<SupervisorBundle, 'hash' | 'node' | 'packages' | 'agentClis'>, idleMinutes: number, options: { restart?: boolean; agentClis?: readonly BoxAgentCli[] } = {}) {
  const wanted = options.agentClis ?? DEFAULT_BOX_AGENT_CLIS, pins = new Map(bundle.agentClis.map(entry => [entry.name, entry]));
  const exactCli = (entry: PinnedAgentCli) => /^(claude|codex)$/.test(entry.name) && /^@[a-z0-9-]+\/[a-z0-9-]+$/.test(entry.package) && /^\d+\.\d+\.\d+(-[a-z0-9-]+)?$/.test(entry.version) && /^sha512-[A-Za-z0-9+/]{86}==$/.test(entry.integrity);
  if (!bundle.agentClis.every(exactCli)) throw new Error('The supervisor build names no exact versions.');
  if (!wanted.length || wanted.some(name => !pins.has(name))) throw new Error(`Name the agent CLIs from ${[...pins.keys()].join(', ')}.`);
  const agentClis = wanted.map(name => pins.get(name)!), cliStep = `agent-clis-${agentClis.map(entry => `${entry.name}-${entry.version}`).join('-')}`;
  const pinned = (entry: PinnedPackage) => /^[a-z][a-z0-9-]{0,63}$/.test(entry.name) && VERSION.test(entry.version) && /^sha512-[A-Za-z0-9+/]{86}==$/.test(entry.integrity);
  if (!VERSION.test(bundle.node) || !bundle.packages.length || !bundle.packages.every(pinned) || !/^[a-f0-9]{32}$/.test(bundle.hash)) throw new Error('The supervisor build names no exact versions.');
  if (!Number.isInteger(idleMinutes) || idleMinutes < 1) throw new Error('The idle time is whole minutes.');
  const node = `node-v${bundle.node}-linux-arm64`, bundleDir = bundleDirectory(bundle.hash), nativePackages = bundle.packages.filter(entry => entry.name === 'node-pty');
  const unit = (name: string, text: string) => `sudo tee /etc/systemd/system/${name} >/dev/null <<'ACT_UNIT_END'\n${text}\nACT_UNIT_END`;
  const environment = `Environment=HOME=/home/${BOX_USER}\nEnvironment=PATH=/usr/local/bin:/usr/bin:/bin\nEnvironment=ACT_DATA_DIR=${BOX_SUPERVISOR_DIRECTORY}\nEnvironment=ACT_BOX_DIR=${BOX_DIRECTORY}`;
  return `#!/bin/bash
# Written by the app; run again to continue or repeat. Each step is skipped once done.
set -euo pipefail
umask 022
# 1: switch to this build and restart the supervisor; 0: prepare it beside the running one, which keeps its sessions.
restart=${options.restart === false ? 0 : 1}
exec >>${INSTALL_LOG} 2>&1
progress=${INSTALL_PROGRESS}
current=start
trap 'echo "failed $current" >> "$progress"' ERR
done_step() { grep -qxF "ok $1" "$progress" 2>/dev/null; }
step() { current=$1; if done_step "$1"; then echo "== $1: done before"; return 1; fi; echo "== $1: $(date -u +%FT%TZ)"; return 0; }
mark() { echo "ok $1" >> "$progress"; }
apt() { sudo DEBIAN_FRONTEND=noninteractive apt-get -o DPkg::Lock::Timeout=600 "$@"; }
headroom() { free=$(df -BG --output=avail / | tail -n 1 | tr -dc 0-9); if [ "$free" -lt "$1" ]; then current=$2; echo "$free GB free on /, $2 needs $1"; false; fi; }
mkdir -p ${BOX_DIRECTORY} ${BOX_SUPERVISOR_DIRECTORY}
# The box's own folder is its user's alone; nothing secret is in its log, progress or idle time, but none is anyone else's.
chmod 700 ${BOX_DIRECTORY}
chmod 700 ${BOX_SUPERVISOR_DIRECTORY}

if step no-kernel-upgrades; then
  sudo tee /etc/apt/apt.conf.d/52act-no-kernel-upgrades >/dev/null <<'ACT_APT_END'
Unattended-Upgrade::Package-Blacklist { "linux-"; };
Unattended-Upgrade::Automatic-Reboot "false";
ACT_APT_END
  mark no-kernel-upgrades
fi

# Host keys belong to the disk: a machine that takes over the disk keeps them (cloud-init would make new ones per machine).
current=host-keys
sudo tee /etc/cloud/cloud.cfg.d/99-act-box.cfg >/dev/null <<'ACT_CLOUD_END'
ssh_deletekeys: false
ssh_genkeytypes: []
ACT_CLOUD_END

if step build-tools; then
  headroom 10 build-tools
  apt update
  apt install -y build-essential python3 curl xz-utils ca-certificates
  mark build-tools
fi

if step base-tools; then
  apt install -y git gh tmux jq unzip
  mark base-tools
fi

if step node-${bundle.node}; then
  work=$(mktemp -d)
  curl -fsSL -o "$work/${node}.tar.xz" https://nodejs.org/dist/v${bundle.node}/${node}.tar.xz
  curl -fsSL -o "$work/SHASUMS256.txt" https://nodejs.org/dist/v${bundle.node}/SHASUMS256.txt
  (cd "$work" && grep " ${node}.tar.xz\\$" SHASUMS256.txt | sha256sum -c -)
  sudo rm -rf /opt/${node}
  sudo tar -xJf "$work/${node}.tar.xz" -C /opt
  for tool in node npm npx; do sudo ln -sfn /opt/${node}/bin/$tool /usr/local/bin/$tool; done
  rm -rf "$work"
  mark node-${bundle.node}
fi

# Each CLI is its native program's package at the pinned version: fetched as a tarball, checked against the pinned integrity
# and unpacked as root. npm runs none of its scripts and fetches nothing else.
if step ${cliStep}; then
  headroom 5 ${cliStep}
  work=$(mktemp -d)
${agentClis.map(entry => `  file=$(cd "$work" && /usr/local/bin/npm pack --silent ${entry.package}@${entry.version})
  [ "sha512-$(openssl dgst -sha512 -binary "$work/$file" | base64 -w0)" = "${entry.integrity}" ] || { echo "${entry.package}@${entry.version} does not match its pinned integrity"; false; }
  sudo rm -rf /opt/act-agents/${entry.name}
  sudo install -d -o root -g root -m 755 /opt/act-agents/${entry.name}
  sudo tar -xzf "$work/$file" -C /opt/act-agents/${entry.name} --strip-components=1 --no-same-owner
  found=$(sudo find /opt/act-agents/${entry.name} -type f -name ${entry.name} | head -n 1)
  [ -n "$found" ] || { echo "${entry.package}@${entry.version} holds no ${entry.name} program"; false; }
  sudo chmod 755 "$found"
  sudo ln -sfn "$found" /usr/local/bin/${entry.name}`).join('\n')}
  rm -rf "$work"
  mark ${cliStep}
fi

if step container-runtime; then
  headroom 15 container-runtime
  apt install -y docker.io
  sudo usermod -aG docker ${BOX_USER}
  mark container-runtime
fi

# Opens a terminal with the build's node-pty, which loads its native module: no terminal on the box works without it.
pty_opens() { /usr/local/bin/node -e "require('${bundleDir}/node_modules/node-pty').spawn('/bin/true', [], {}).onExit(end => process.exit(end.exitCode))"; }
if step bundle-${bundle.hash}; then
  cd ${bundleDir}
  # npm skips the install scripts of dependencies it was not told to allow; node-pty's builds its native module.
  echo '{"private":true,"allowScripts":{${nativePackages.map(entry => `"${entry.name}@${entry.version}":true`).join(',')}}}' > package.json
  # Each package is fetched as its tarball and checked against the integrity of the app's lockfile before it is installed.
${bundle.packages.map(entry => `  file=$(/usr/local/bin/npm pack --silent ${entry.name}@${entry.version})
  [ "sha512-$(openssl dgst -sha512 -binary "$file" | base64 -w0)" = "${entry.integrity}" ] || { echo "${entry.name}@${entry.version} does not match its pinned integrity"; false; }`).join('\n')}
  /usr/local/bin/npm install --no-audit --no-fund --omit=dev ${bundle.packages.map(entry => `./${entry.name}-${entry.version}.tgz`).join(' ')}
  # Built here when npm did not run the install script, against the headers of the Node installed above.
  if ! pty_opens; then
    (cd ${bundleDir}/node_modules/node-pty && /usr/local/bin/node /opt/${node}/lib/node_modules/npm/node_modules/node-gyp/bin/node-gyp.js rebuild --nodedir=/opt/${node})
  fi
  mark bundle-${bundle.hash}
fi
if [ "$restart" = 1 ]; then
  ln -sfn ${bundleDir} ${BOX_DIRECTORY}/bundle
fi

[ -f ${IDLE_FILE} ] || echo ${idleMinutes} > ${IDLE_FILE}
chmod 600 ${INSTALL_LOG} ${INSTALL_PROGRESS} ${IDLE_FILE}

current=act-box
# \`act-box doctor\` checks the box (BOX-SETUP-04); every process finds it. It and the doctor are root's, so an agent on the
# box does not change them by mistake; the box user can still become root, so this is no boundary against one that tries.
sudo install -d -o root -g root -m 755 /opt/act-box
sudo install -o root -g root -m 644 ${BOX_DIRECTORY}/bundle/box-doctor.cjs /opt/act-box/box-doctor.cjs
sudo tee /usr/local/bin/act-box >/dev/null <<'ACT_BOX_END'
#!/bin/sh
ACT_DATA_DIR=${BOX_SUPERVISOR_DIRECTORY} ACT_BUNDLE_DIR=${BOX_DIRECTORY}/bundle exec /usr/local/bin/node /opt/act-box/box-doctor.cjs "$@"
ACT_BOX_END
sudo chmod 755 /usr/local/bin/act-box

current=claude-first-run
/usr/local/bin/node - ${BOX_HOME} <<'ACT_FIRST_RUN_END'
${CLAUDE_FIRST_RUN_SCRIPT}
ACT_FIRST_RUN_END

current=services
${unit('act-supervisor.service', `[Unit]
Description=Agentic Crafting Table session supervisor
After=network-online.target
[Service]
User=${BOX_USER}
${environment}
WorkingDirectory=/home/${BOX_USER}
ExecStart=/usr/local/bin/node ${BOX_DIRECTORY}/bundle/session-supervisor.cjs --keep-secrets-in-file --fixed-check-environment
Restart=always
RestartSec=5
KillMode=mixed
TimeoutStopSec=30
[Install]
WantedBy=multi-user.target`)}
${unit('act-idle.service', `[Unit]
Description=Stop this box when it is idle
[Service]
Type=oneshot
TimeoutStartSec=2min
User=${BOX_USER}
${environment}
ExecStart=/usr/local/bin/node ${BOX_DIRECTORY}/bundle/box-idle-check.cjs`)}
${unit('act-idle.timer', `[Unit]
Description=Check every five minutes whether this box is idle
[Timer]
OnBootSec=5min
OnUnitActiveSec=5min
[Install]
WantedBy=timers.target`)}
${unit('act-interruption.service', `[Unit]
Description=Tell the supervisor when this spot box is about to stop
After=network-online.target
[Service]
User=${BOX_USER}
${environment}
ExecStart=/usr/local/bin/node ${BOX_DIRECTORY}/bundle/box-interruption-watch.cjs
Restart=always
RestartSec=10
[Install]
WantedBy=multi-user.target`)}
# The idle check may shut the box down without a password, whatever else the box user's sudo allows.
printf '%s\n' '${BOX_USER} ALL=(root) NOPASSWD: /usr/sbin/shutdown -h now' > /tmp/act-box-shutdown
sudo visudo -cf /tmp/act-box-shutdown
sudo install -m 440 -o root -g root /tmp/act-box-shutdown /etc/sudoers.d/act-box-shutdown
rm -f /tmp/act-box-shutdown
sudo systemctl daemon-reload
sudo systemctl enable act-supervisor.service act-idle.timer act-interruption.service
if [ "$restart" = 1 ]; then
  sudo systemctl restart act-supervisor.service act-interruption.service
else
  sudo systemctl start act-supervisor.service act-interruption.service
fi
sudo systemctl start act-idle.timer

current=containers
if command -v docker >/dev/null 2>&1; then
  if [ ! -f /etc/docker/daemon.json ]; then
    echo '{"log-driver":"json-file","log-opts":{"max-size":"50m","max-file":"3"}}' | sudo tee /etc/docker/daemon.json >/dev/null
    sudo systemctl restart docker || true
  fi
  printf '#!/bin/sh\\ndocker image prune --all --force --filter until=168h\\n' | sudo tee /etc/cron.daily/act-container-prune >/dev/null
  sudo chmod 755 /etc/cron.daily/act-container-prune
fi

current=node-pty
pty_opens

current=supervisor
for attempt in $(seq 1 60); do [ -f ${BOX_SUPERVISOR_DIRECTORY}/.service-token ] && break; sleep 1; done
[ -f ${BOX_SUPERVISOR_DIRECTORY}/.service-token ]
if [ "$restart" = 1 ]; then
  echo ${bundle.hash} > ${BOX_DIRECTORY}/installed-bundle
  sudo shutdown -c 2>/dev/null || true
  echo "done ${bundle.hash}" >> "$progress"
else
  echo "prepared ${bundle.hash}" >> "$progress"
fi
`;
}

/** Starts the install script in the background, so it outlives the command that started it. It first marks the start in
 * the progress file, so the status reads this run and not an earlier failure; one run at a time holds the lock. */
export function startInstallCommand(hash: string) {
  if (!/^[a-f0-9]{32}$/.test(hash)) throw new Error('Not a build hash.');
  return `umask 077\nmkdir -p ${BOX_DIRECTORY}\nchmod 700 ${BOX_DIRECTORY}\necho "started ${hash}" >> ${INSTALL_PROGRESS}\nnohup flock -n ${BOX_DIRECTORY}/install.lock bash ${INSTALL_SCRIPT} >/dev/null 2>&1 </dev/null &\necho started\n`;
}
/** Prints the progress file, then the end of the log, for the box's state. */
export const installStatusCommand = `cat ${INSTALL_PROGRESS} 2>/dev/null || true\necho ---\ntail -n 20 ${INSTALL_LOG} 2>/dev/null || true\n`;
export type InstallStatus = { state: 'running' } | { state: 'done' | 'prepared'; hash: string } | { state: 'failed'; step: string };
/** Reads `installStatusCommand`'s answer. */
export function installStatus(answer: string): { status: InstallStatus; lastLines: string[] } {
  const [head, ...rest] = answer.split('\n---\n'), lines = head.trim().split('\n');
  const start = lines.map(line => line.startsWith('started ')).lastIndexOf(true), last = lines.slice(start + 1).at(-1) ?? '';
  const lastLines = boxLastLines(rest.join('\n---\n'), 20);
  const done = /^(done|prepared) ([a-f0-9]{32})$/.exec(last), failed = /^failed (\S+)$/.exec(last);
  // The step is the box's own text: only a step name of the install script's shape is passed on.
  return { status: done ? { state: done[1] as 'done' | 'prepared', hash: done[2] } : failed ? { state: 'failed', step: /^[a-z][a-z0-9-]{0,40}$/.test(failed[1]) ? failed[1] : 'unknown' } : { state: 'running' }, lastLines };
}
/** Reads what the box has installed: the bundle hash, the box user's id and the supervisor's token. */
export const boxFactsCommand = `cat ${BOX_DIRECTORY}/installed-bundle 2>/dev/null || echo none\nid -u\ncat ${BOX_SUPERVISOR_DIRECTORY}/.service-token 2>/dev/null || echo none\n`;
export function boxFacts(answer: string) {
  const [installed, uid, token] = answer.trim().split('\n').map(line => line.trim());
  return { installedBundle: /^[a-f0-9]{32}$/.test(installed ?? '') ? installed : undefined, uid: Number(uid), token: /^[a-f0-9]{64}$/.test(token ?? '') ? token : undefined };
}
/** Writes the idle time (BOX-COST-01); the idle check reads it on its next run. */
export function idleCommand(minutes: number) {
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 7 * 24 * 60) throw new Error('The idle time is whole minutes, at most a week.');
  return `umask 077\necho ${minutes} > ${IDLE_FILE}.new && mv -f ${IDLE_FILE}.new ${IDLE_FILE}\n`;
}
/** Grows the root partition and its filesystem to the disk's size after the disk grew (BOX-CONFIG-03). */
export const growFilesystemCommand = `set -eu
source=$(findmnt -no SOURCE /)
disk=/dev/$(lsblk -no PKNAME "$source")
part=$(cat /sys/class/block/$(basename "$source")/partition)
sudo growpart "$disk" "$part" || [ $? -eq 1 ]
sudo resize2fs "$source"
df -BG --output=size,used / | tail -n 1
`;
