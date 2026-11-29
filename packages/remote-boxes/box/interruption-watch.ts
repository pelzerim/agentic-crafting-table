import { setTimeout as delay } from 'node:timers/promises';
import { connectSupervisor } from '../../session-runtime/client.ts';
import { httpMetadataReader, watchOnce } from '../interruption.ts';

/** Runs as a service on a spot box (BOX-SPOT-02): reads the metadata service every five seconds and tells the supervisor,
 * once, when the machine is about to stop. */
async function main() {
  const dataDirectory = process.env.ACT_DATA_DIR;
  if (!dataDirectory) throw new Error('ACT_DATA_DIR is required');
  const reader = httpMetadataReader(), state: { token?: string; tokenAt?: number; reported?: string } = {};
  const report = async (notice: { action: string; stopsAt: string }) => {
    const client = await connectSupervisor(dataDirectory, AbortSignal.timeout(10_000));
    try { await client.call('machine.stopping', notice); console.log(`Told the supervisor: ${notice.action} at ${notice.stopsAt}.`); } finally { client.close(); }
  };
  for (;;) {
    try { await watchOnce(reader, state, report); } catch (error) { console.error(`Reading the stop notice failed: ${(error as Error).message}`); }
    await delay(5000);
  }
}
main().catch(error => { console.error((error as Error).message); process.exitCode = 1; });
