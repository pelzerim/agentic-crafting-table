import { startSupervisor } from './supervisor.ts';

async function main() {
  if (!process.env.ACT_DATA_DIR) throw new Error('ACT_DATA_DIR is required');
  // Only a supervisor started on another machine with this argument keeps secrets in a file (SECRET-05); the app starts
  // its own without arguments, and no environment variable can turn it on.
  // A shorter time between a goal's instructions is for tests of the standalone supervisor; the app never passes it.
  const interval = process.argv.find(argument => argument.startsWith('--goal-instruction-interval-ms='))?.split('=')[1];
  const supervisor = await startSupervisor(process.env.ACT_DATA_DIR, { keepSecretsInFile: process.argv.includes('--keep-secrets-in-file'), fixedCheckEnvironment: process.argv.includes('--fixed-check-environment'),
    ...(interval && /^\d+$/.test(interval) ? { goalInstructionIntervalMs: Number(interval) } : {}) });
  for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => { void supervisor.close().then(() => process.exit(0)); });
}
main().catch(error => { console.error((error as Error).message); process.exitCode = 1; });
