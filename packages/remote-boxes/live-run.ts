import { TEST_TAG } from './lifecycle.ts';
import type { BoxInventory } from './lifecycle.ts';
import { isNotFound } from './machines.ts';
import type { BoxMachines, Tags } from './machines.ts';

/** What carries the live run's test tag, each resource by its own id. */
export interface TestListing {
  machines: { id: string; state: string; tags: Tags }[];
  /** Disks being deleted are listed with that state; they are on their way out, not left. */
  disks: { id: string; state: string; tags: Tags }[];
  spotRequests: { id: string; state: string; tags: Tags }[];
  securityGroups: { id: string; name: string; tags: Tags }[];
}
const LIVE_REQUEST = new Set(['open', 'active', 'disabled']);
const isTest = (tags: Tags) => tags[TEST_TAG] === '1';

/** Refuses a box unless it exists and every one of its resources carries the test tag. */
export function requireTestOnly(box: BoxInventory | undefined, boxId: string) {
  const resources = box ? [...box.machines, ...box.disks, ...box.spotRequests] : [];
  if (!resources.length) throw new Error(`Refusing: nothing of box ${boxId} was found.`);
  const other = resources.filter(resource => !isTest(resource.tags));
  if (other.length) throw new Error(`Refusing: ${other.map(resource => resource.id).join(', ')} of box ${boxId} ${other.length === 1 ? 'does' : 'do'} not carry ${TEST_TAG}=1.`);
}

export async function listTestResources(machines: BoxMachines): Promise<TestListing> {
  const selection = { tagKey: TEST_TAG, value: '1' };
  const [found, disks, requests, groups] = await Promise.all([machines.machines(selection), machines.disks(selection), machines.spotRequests(selection), machines.securityGroups(selection)]);
  return {
    machines: found.filter(machine => machine.state !== 'terminated' && isTest(machine.tags)).map(machine => ({ id: machine.id, state: machine.state, tags: machine.tags })),
    disks: disks.filter(disk => disk.state !== 'deleted' && isTest(disk.tags)).map(disk => ({ id: disk.id, state: disk.state, tags: disk.tags })),
    spotRequests: requests.filter(request => LIVE_REQUEST.has(request.state) && isTest(request.tags)).map(request => ({ id: request.id, state: request.state, tags: request.tags })),
    securityGroups: groups.filter(group => isTest(group.tags)).map(group => ({ id: group.id, name: group.name, tags: group.tags })),
  };
}
/** Whether anything that still costs or blocks is left; disks being deleted are not. */
export const somethingLeft = (listing: TestListing) => Boolean(listing.machines.length || listing.spotRequests.length || listing.securityGroups.length || listing.disks.some(disk => disk.state !== 'deleting'));

/**
 * Removes exactly what carries the test tag, each resource by its listed id and nothing found by any other tag: spot
 * requests first so nothing launches again, then machines, then the disks once free, then the security groups. Answers
 * what is left.
 */
export async function removeTestResources(machines: BoxMachines, options: { sleep?: (ms: number) => Promise<void>; pollMs?: number; waitMs?: number; log?: (line: string) => void } = {}) {
  const sleep = options.sleep ?? (ms => new Promise<void>(resolve => setTimeout(resolve, ms))), log = options.log ?? (() => {});
  const deadline = Date.now() + (options.waitMs ?? 15 * 60_000);
  const quietly = async (what: string, work: () => Promise<void>) => { try { await work(); } catch (error) { if (!isNotFound(error)) log(`${what} failed: ${(error as Error).message}`); } };
  let listing = await listTestResources(machines);
  if (listing.spotRequests.length) await quietly('cancelling spot requests', () => machines.cancelSpotRequests(listing.spotRequests.map(request => request.id)));
  for (const machine of listing.machines) if (machine.state !== 'shutting-down') await quietly(`terminating ${machine.id}`, () => machines.terminate(machine.id));
  for (;;) {
    listing = await listTestResources(machines);
    if (listing.spotRequests.length) await quietly('cancelling spot requests', () => machines.cancelSpotRequests(listing.spotRequests.map(request => request.id)));
    for (const disk of listing.disks.filter(entry => entry.state === 'available')) await quietly(`deleting ${disk.id}`, () => machines.deleteDisk(disk.id));
    if (!listing.machines.length) for (const group of listing.securityGroups) await quietly(`deleting ${group.id}`, () => machines.deleteSecurityGroup(group.id));
    listing = await listTestResources(machines);
    if (!somethingLeft(listing) || Date.now() > deadline) return listing;
    await sleep(options.pollMs ?? 5000);
  }
}

/** A script for the box that counts the files under `boxDirectory` (the supervisor's secrets file left out) and the log lines
 * of `units` that hold `value`, printing only the two counts. The value arrives in a here-document on the script's standard
 * input, never in a command line, and is kept in a private file only while the search runs. */
export function valueAbsenceScript(value: string, where: { boxDirectory: string; units: string[] }) {
  if (!/^[A-Za-z0-9._-]{8,200}$/.test(value)) throw new Error('The value to look for is letters, digits, dots, dashes and underscores.');
  const plain = /^[A-Za-z0-9._/-]+$/;
  if (![where.boxDirectory, ...where.units].every(part => plain.test(part))) throw new Error('Not a plain path or unit name.');
  return `set -eu
needle=$(mktemp)
chmod 600 "$needle"
cat > "$needle" <<'ACT_VALUE_END'
${value}
ACT_VALUE_END
files=$(grep -rlF -f "$needle" --exclude=secrets.json ${where.boxDirectory} 2>/dev/null | wc -l | tr -d ' ')
log=$(journalctl ${where.units.map(unit => `-u ${unit}`).join(' ')} --no-pager 2>/dev/null | grep -cF -f "$needle" || true)
rm -f "$needle"
echo "files $files"
echo "log \${log:-0}"
`;
}

/** The name of the live run's throwaway secret: one the app does not keep for itself, so a supervisor takes it. */
export const LIVE_SECRET_NAME = 'LIVE_THROWAWAY_VALUE';
/** A script for the box that reads its supervisor's secrets file with Node and prints, as one JSON line, the file's mode or
 * null when there is none, the folder's mode, and the sha256 of the throwaway value held, or null. The value is never
 * printed. */
export function secretsFileScript(supervisorDirectory: string, node = '/usr/local/bin/node') {
  if (!/^[A-Za-z0-9._/-]+$/.test(supervisorDirectory) || !/^[A-Za-z0-9._/-]+$/.test(node)) throw new Error('Not a plain path.');
  const program = `const fs = require('fs'), crypto = require('crypto'), path = require('path');
const folder = ${JSON.stringify(supervisorDirectory)}, file = path.join(folder, 'secrets.json');
const mode = target => { try { return (fs.statSync(target).mode & 0o777).toString(8); } catch { return null; } };
let sha256 = null;
try { const value = Object.values(JSON.parse(fs.readFileSync(file, 'utf8'))).map(set => set[${JSON.stringify(LIVE_SECRET_NAME)}]).find(Boolean); if (value) sha256 = crypto.createHash('sha256').update(value).digest('hex'); } catch {}
console.log(JSON.stringify({ file: mode(file), folder: mode(folder), sha256 }));`;
  return `${node} - <<'ACT_NODE_END'\n${program}\nACT_NODE_END\n`;
}
/** Reads `secretsFileScript`'s answer; a missing file reads "no file". */
export function secretsFileState(answer: string): { file: string; folder: string; sha256?: string } {
  const read = JSON.parse(answer.trim().split('\n').at(-1) ?? '{}') as { file: string | null; folder: string | null; sha256: string | null };
  return { file: read.file ?? 'no file', folder: read.folder ?? 'no folder', sha256: read.sha256 ?? undefined };
}

/** A script for the box that says whether the forwarded tools socket is there and whether a connection reaches the app
 * through it; the app closes such a connection unanswered, which is enough. */
export function toolsReachScript(socket: string, node = '/usr/local/bin/node') {
  if (!/^\/[A-Za-z0-9._/-]+$/.test(socket) || !/^\/[A-Za-z0-9._/-]+$/.test(node)) throw new Error('Not a plain absolute path.');
  return `if [ -S ${socket} ]; then echo "socket present"; else echo "socket missing"; fi
${node} -e "const s = require('net').connect(process.argv[1]); s.on('connect', () => { console.log('reached yes'); s.destroy(); }); s.on('error', () => console.log('reached no'));" ${socket}
`;
}
export function toolsReach(answer: string) {
  return { socket: /socket present/.test(answer) ? 'present' as const : 'missing' as const, reached: /reached yes/.test(answer) };
}
