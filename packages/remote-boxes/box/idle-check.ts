import { execFile } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { uptime } from 'node:os';
import { join } from 'node:path';
import { connectSupervisor } from '../../session-runtime/client.ts';
import type { MachineActivity } from '../../session-runtime/protocol.ts';
import { idleDecision, idleMinutesFrom } from '../idle.ts';

/** Run by the box's timer every five minutes (BOX-COST-01): asks the supervisor for its activity and shuts the machine
 * down when it is idle. `ACT_DATA_DIR` is the supervisor's folder, `ACT_BOX_DIR` holds the idle file and this check's state. */
async function main() {
  const dataDirectory = process.env.ACT_DATA_DIR, boxDirectory = process.env.ACT_BOX_DIR;
  if (!dataDirectory || !boxDirectory) throw new Error('ACT_DATA_DIR and ACT_BOX_DIR are required');
  const read = (name: string) => { try { return readFileSync(join(boxDirectory, name), 'utf8'); } catch { return undefined; } };
  const previous = (() => { try { return JSON.parse(read('idle-state.json') ?? '{}') as { unansweredSince?: number; checkedAt?: string }; } catch { return {}; } })();
  let activity: MachineActivity | undefined;
  try {
    const client = await connectSupervisor(dataDirectory, AbortSignal.timeout(10_000));
    try { activity = await client.call<MachineActivity>('machine.activity'); } finally { client.close(); }
  } catch { activity = undefined; }
  const decision = idleDecision({ now: Date.now(), idleMinutes: idleMinutesFrom(read('idle-minutes')), activity, unansweredSince: previous.unansweredSince,
    previousCheckAt: previous.checkedAt ? Date.parse(previous.checkedAt) : 0, bootedAt: Date.now() - uptime() * 1000 });
  writeFileSync(join(boxDirectory, 'idle-state.json'), JSON.stringify({ unansweredSince: decision.unansweredSince, checkedAt: new Date().toISOString(), reason: decision.reason }) + '\n');
  console.log(`${decision.shutdown ? 'Shutting down' : 'Staying up'}: ${decision.reason}.`);
  if (decision.shutdown) await new Promise<void>((resolve, reject) => execFile('sudo', ['-n', '/usr/sbin/shutdown', '-h', 'now'], error => error ? reject(error) : resolve()));
}
main().catch(error => { console.error((error as Error).message); process.exitCode = 1; });
