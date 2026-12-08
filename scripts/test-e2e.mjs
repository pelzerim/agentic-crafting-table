/** npm run test:e2e                          every spec
 *  npm run test:e2e -- a,b                   the specs of those chunks of tests/domains.json
 *  npm run test:e2e -- --changed <base>      the specs of the chunks that hold a file changed since <base>
 *
 * Any other argument goes to Playwright. It builds first. */
import { execFileSync, spawn } from 'node:child_process';
import { changedFiles, checkDomainNames, listSpecs, listSourceFiles, listUnitTests, readManifest, readSources, readWorkspacePackages, selectForChanges, specsOfDomains } from './test-domains.mjs';

const args = process.argv.slice(2), manifest = readManifest(), all = listSpecs();
let specs = all;
const changedAt = args.indexOf('--changed');
if (changedAt >= 0) {
  const [, base] = args.splice(changedAt, 2);
  if (!base) throw new Error('--changed needs a base, such as main.');
  const chosen = selectForChanges(manifest, changedFiles(base), { unitTests: listUnitTests(), sources: readSources(), files: listSourceFiles(), packages: readWorkspacePackages() });
  specs = specsOfDomains(manifest, chosen.domains, all);
  console.log(chosen.everything ? `Every e2e chunk: ${chosen.reasons.join(' ')}` : `${chosen.reasons.join(' ')} Running ${specs.length} of ${all.length} specs.`);
} else if (args[0] !== undefined && !args[0].startsWith('-')) {
  const names = checkDomainNames(manifest, args.shift().split(','));
  specs = specsOfDomains(manifest, names, all);
  console.log(`e2e chunks ${names.join(', ')}: ${specs.length} of ${all.length} specs.`);
}
if (!specs.length) process.exit(0);
execFileSync(process.execPath, ['scripts/build.mjs'], { stdio: 'inherit' });
const child = spawn('node_modules/.bin/playwright', ['test', ...specs, ...args], { stdio: 'inherit' });
child.on('error', error => { console.error(error); process.exitCode = 1; });
child.on('exit', code => { process.exitCode = code ?? 1; });
