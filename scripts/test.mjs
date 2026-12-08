/** node scripts/test.mjs                    every unit test
 *  node scripts/test.mjs --domain a,b       the unit tests of those chunks of tests/domains.json
 *  node scripts/test.mjs --changed <base>   the unit tests that import a file changed since <base> (see test-domains.mjs) */
import { spawn } from 'node:child_process';
import { parseArgs } from 'node:util';
import { newTestRun, stopLeftoverTestProcesses, TEST_RUN_VARIABLE } from './test-processes.mjs';
import { changedFiles, checkDomainNames, listSourceFiles, listUnitTests, readManifest, readSources, readWorkspacePackages, selectForChanges, unitTestsOfDomains } from './test-domains.mjs';

const { values } = parseArgs({ options: { domain: { type: 'string' }, changed: { type: 'string' } } });
const all = listUnitTests();
let files = all;
if (values.domain !== undefined) {
  const manifest = readManifest(), names = checkDomainNames(manifest, values.domain.split(','));
  files = unitTestsOfDomains(manifest, names, all);
  console.log(`Unit tests of ${names.join(', ')}: ${files.length} of ${all.length} files.`);
} else if (values.changed) {
  const chosen = selectForChanges(readManifest(), changedFiles(values.changed), { unitTests: all, sources: readSources(), files: listSourceFiles(), packages: readWorkspacePackages() });
  files = chosen.unitTests;
  console.log(chosen.everything ? `Every unit test: ${chosen.reasons.join(' ')}` : `${chosen.reasons.join(' ')} Running ${files.length} of ${all.length} unit test files.`);
}
if (!files.length) process.exit(0);
const run = newTestRun();
const child = spawn(process.execPath, ['--test', ...files], { stdio: 'inherit', env: { ...process.env, [TEST_RUN_VARIABLE]: run } });
child.on('error', error => { console.error(error); process.exitCode = 1; });
child.on('exit', code => { stopLeftoverTestProcesses(run); process.exitCode = code ?? 1; });
