import { newTestRun, stopLeftoverTestProcesses, TEST_RUN_VARIABLE } from '../../scripts/test-processes.mjs';

const report = (stopped: number) => { if (stopped) console.log(`Stopped ${stopped} service${stopped === 1 ? '' : 's'} a test run left behind.`); };

/** Before a run: stop what earlier runs left in temporary folders, and name this run in the environment every app it
 * launches inherits. After it: stop every service this run started. */
export default function stopLeftoverServices() {
  report(stopLeftoverTestProcesses());
  const run = newTestRun();
  process.env[TEST_RUN_VARIABLE] = run;
  return () => report(stopLeftoverTestProcesses(run));
}
