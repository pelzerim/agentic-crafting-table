/** The test chunks of tests/domains.json, and which unit tests and e2e chunks a set of changed files selects.
 *
 * Everything here is a pure function of its arguments, except `readManifest`, `listUnitTests`, `listSpecs`,
 * `listSourceFiles`, `readSources`, `readWorkspacePackages` and `changedFiles`, which read the checkout. */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, matchesGlob, posix } from 'node:path';

export const MANIFEST_PATH = 'tests/domains.json';
/** The folders scripts/test.mjs looks for `*.test.ts` in. */
export const UNIT_TEST_ROOTS = ['src', 'packages', 'apps/desktop', 'scripts', 'examples'];
export const SPEC_FOLDER = 'tests/e2e';
/** The folders whose code files make up the import graph: what the unit tests reach, and the fixtures they import. */
export const SOURCE_ROOTS = ['src', 'packages', 'apps', 'scripts', 'examples', 'tests'];
const CODE_FILE = /\.(?:ts|tsx|mts|cts|js|mjs|cjs)$/;
const RESOLVED_EXTENSIONS = ['', '.ts', '.tsx', '.mjs', '.js', '.cjs', '/index.ts', '/index.tsx', '/index.mjs', '/index.js'];

export function readManifest(root = '.') { return JSON.parse(readFileSync(join(root, MANIFEST_PATH), 'utf8')); }

/** True when `file` matches one of the plain globs and none of the `!` globs. */
export function matchesGlobs(file, globs) {
  const kept = globs.filter(glob => !glob.startsWith('!')), removed = globs.filter(glob => glob.startsWith('!')).map(glob => glob.slice(1));
  return kept.some(glob => matchesGlob(file, glob)) && !removed.some(glob => matchesGlob(file, glob));
}

export const isSpec = file => file.startsWith(`${SPEC_FOLDER}/`) && file.endsWith('.spec.ts') && !file.slice(SPEC_FOLDER.length + 1).includes('/');
export const isUnitTest = file => file.endsWith('.test.ts') && UNIT_TEST_ROOTS.some(root => file.startsWith(`${root}/`));
/** A spec's name in the manifest: its file name without `.spec.ts`. */
export const specName = file => posix.basename(file, '.spec.ts');

/** The chunks whose `paths` hold `file` (a source or unit-test file). */
export function domainsOfPath(manifest, file) {
  return Object.entries(manifest.domains).filter(([, domain]) => matchesGlobs(file, domain.paths)).map(([name]) => name);
}
/** The chunks whose `e2e` names hold the spec `file`. */
export function domainsOfSpec(manifest, file) {
  return Object.entries(manifest.domains).filter(([, domain]) => matchesGlobs(specName(file), domain.e2e)).map(([name]) => name);
}

/** Unknown and empty names fail, so a typo never selects nothing. */
export function checkDomainNames(manifest, names) {
  if (!names.length || names.some(name => !name)) throw new Error(`No test domain named; the domains are ${Object.keys(manifest.domains).join(', ')}.`);
  const unknown = names.filter(name => !manifest.domains[name]);
  if (unknown.length) throw new Error(`Unknown test domain ${unknown.join(', ')}; the domains are ${Object.keys(manifest.domains).join(', ')}.`);
  return names;
}
const chunkUnitTests = (manifest, names, unitTests) => unitTests.filter(file => domainsOfPath(manifest, file).some(name => names.includes(name)));
/** The tests the manifest runs with every selection: they read across the whole tree. */
const alwaysUnitTests = (manifest, unitTests) => unitTests.filter(file => (manifest.always ?? []).includes(file));
/** The unit tests of those chunks, and the tests that always run. */
export const unitTestsOfDomains = (manifest, names, unitTests) => [...new Set([...chunkUnitTests(manifest, names, unitTests), ...alwaysUnitTests(manifest, unitTests)])].sort();
export const specsOfDomains = (manifest, names, specs) => specs.filter(file => domainsOfSpec(manifest, file).some(name => names.includes(name)));

/** What the manifest leaves unsound: test files and specs in no chunk or in several, and globs that match nothing. */
export function manifestProblems(manifest, { unitTests, specs, trackedFiles }) {
  const problems = [];
  for (const file of unitTests) {
    const names = domainsOfPath(manifest, file);
    if (names.length !== 1) problems.push(`${file} is in ${names.length ? `several chunks: ${names.join(', ')}` : 'no chunk'}`);
  }
  for (const file of specs) {
    const names = domainsOfSpec(manifest, file);
    if (names.length !== 1) problems.push(`${file} is in ${names.length ? `several chunks: ${names.join(', ')}` : 'no chunk'}`);
  }
  const unmatched = (where, globs, files) => {
    for (const glob of globs) if (!files.some(file => matchesGlob(file, glob.replace(/^!/, '')))) problems.push(`${where} glob ${glob} matches nothing`);
  };
  const names = specs.map(specName);
  for (const [name, domain] of Object.entries(manifest.domains)) { unmatched(`${name} paths`, domain.paths, trackedFiles); unmatched(`${name} e2e`, domain.e2e, names); }
  for (const file of manifest.always ?? []) if (!unitTests.includes(file)) problems.push(`always test ${file} does not exist`);
  unmatched('runEverything', manifest.runEverything, trackedFiles);
  unmatched('selectsNothing', manifest.selectsNothing, trackedFiles);
  return problems;
}

/** The modules a file names in static imports, re-exports, side-effect imports, `import('…')` with a literal
 * and `require('…')`, and the files it reads by a literal path beside it: `new URL('…', import.meta.url)` and
 * `join` or `resolve` of `import.meta.dirname` or `__dirname` with literal parts. `computed` is true when it also imports
 * a module whose name is computed. Comments are not stripped: a commented-out import only adds a test. Built-in
 * `node:` modules are left out; package names are kept for `resolveImport`. */
export function importsOf(source) {
  const specifiers = new Set();
  const patterns = [
    /\b(?:import|export)\s+(?:type\s+)?[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]/g,
    /\bimport\s*['"]([^'"]+)['"]/g,
    /\b(?:import|require)\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  for (const pattern of patterns) for (const match of source.matchAll(pattern)) if (!match[1].startsWith('node:')) specifiers.add(match[1]);
  for (const match of source.matchAll(/\bnew URL\(\s*['"]([^'"]+)['"]\s*,\s*import\.meta\.url\s*\)/g)) specifiers.add(match[1].startsWith('.') ? match[1] : `./${match[1]}`);
  for (const match of source.matchAll(/\b(?:join|resolve)\(\s*(?:import\.meta\.dirname|__dirname)((?:\s*,\s*['"][^'"]*['"])+)\s*\)/g)) {
    const path = posix.join('.', ...[...match[1].matchAll(/['"]([^'"]*)['"]/g)].map(part => part[1]));
    specifiers.add(path.startsWith('.') ? path : `./${path}`);
  }
  const computed = /\bimport\s*\((?!\s*['"][^'"]*['"]\s*\))/.test(source.replace(/\b(?:typeof\s+)?import\(\s*['"][^'"]*['"]\s*\)/g, ''));
  return { specifiers: [...specifiers], computed };
}

/** The file a specifier names, from `files` (repository paths), or undefined: a relative path, or the name of a
 * workspace package in `packages` (name to folder) with or without a path inside it. Other packages are undefined. */
export function resolveImport(from, specifier, files, packages = new Map()) {
  const path = specifier.replace(/[?#].*$/, '');
  let base;
  if (path.startsWith('.')) base = posix.normalize(posix.join(posix.dirname(from), path));
  else {
    const name = [...packages.keys()].find(name => path === name || path.startsWith(`${name}/`));
    if (!name) return undefined;
    base = posix.join(packages.get(name), path.slice(name.length));
  }
  for (const extension of RESOLVED_EXTENSIONS) if (files.has(base + extension)) return base + extension;
  if (base.endsWith('.js')) for (const extension of ['.ts', '.tsx']) if (files.has(base.slice(0, -3) + extension)) return base.slice(0, -3) + extension;
  return undefined;
}

/** For each file, the files that import or read it. `sources` maps repository paths of code files to their text;
 * `files` are every path an import may name, code or not. */
export function importersOf(sources, files = [...sources.keys()], packages = new Map()) {
  const importers = new Map();
  files = new Set(files);
  for (const [file, source] of sources) {
    for (const specifier of importsOf(source).specifiers) {
      const target = resolveImport(file, specifier, files, packages);
      if (!target) continue;
      if (!importers.has(target)) importers.set(target, new Set());
      importers.get(target).add(file);
    }
  }
  return importers;
}

/** The unit tests that import `file`, directly or through other files, including `file` itself when it is one. */
export function unitTestsReaching(file, importers) {
  const seen = new Set([file]), queue = [file];
  while (queue.length) for (const importer of importers.get(queue.pop()) ?? []) if (!seen.has(importer)) { seen.add(importer); queue.push(importer); }
  return [...seen].filter(isUnitTest).sort();
}

/** What `--changed` runs for `changed` (repository paths from `git diff --name-only`).
 * Returns { everything, reasons, unitTests, domains }: `everything` is true when a changed file is in the manifest's
 * run-everything list or cannot be placed; otherwise `unitTests` are the unit tests of the chunks that hold a changed
 * file and the tests that import or read one, and `domains` the chunks whose paths or specs hold a changed file.
 * Neither side comes out empty while code changed: every unit test runs when none was selected for a changed file
 * other than a spec or prose, and every e2e chunk when a changed file is in no chunk. The manifest's `always` tests
 * join every selection.
 * `files` are every path an import or a read may name (default: the code files of `sources`); `packages` maps
 * workspace package names to their folders. */
export function selectForChanges(manifest, changed, { unitTests, sources, files, packages }) {
  const importers = importersOf(sources, files, packages), tests = new Set(), domains = new Set(), reasons = [];
  let outsideChunks, needsUnitTests = false;
  const everything = reason => ({ everything: true, reasons: [reason], unitTests, domains: Object.keys(manifest.domains) });
  for (const file of changed) {
    if (matchesGlobs(file, manifest.runEverything)) return everything(`${file} is in the run-everything list`);
    if (isSpec(file)) {
      const names = domainsOfSpec(manifest, file);
      if (!names.length) return everything(`${file} is in no chunk`);
      for (const name of names) domains.add(name);
      continue;
    }
    if (sources.has(file) && importsOf(sources.get(file)).computed) return everything(`${file} imports a module whose name is computed`);
    const owners = domainsOfPath(manifest, file), reached = unitTestsReaching(file, importers);
    if (!owners.length && !reached.length) {
      if (matchesGlobs(file, manifest.selectsNothing)) continue;
      return everything(`${file} is imported by no unit test and is in no chunk`);
    }
    needsUnitTests = true;
    if (!owners.length) outsideChunks ??= file;
    for (const name of owners) domains.add(name);
    for (const test of [...reached, ...chunkUnitTests(manifest, owners, unitTests)]) tests.add(test);
  }
  const chosen = outsideChunks ? Object.keys(manifest.domains) : [...domains].sort();
  reasons.push(`${changed.length} changed file${changed.length === 1 ? '' : 's'}: ${tests.size} unit test file${tests.size === 1 ? '' : 's'} of their chunks or reaching them; e2e chunks ${chosen.length ? chosen.join(', ') : 'none'}.`);
  if (outsideChunks) reasons.push(`${outsideChunks} is in no chunk, so every e2e chunk runs.`);
  if (needsUnitTests && !tests.size) {
    reasons.push('But no unit test is in the chunks of the changed files or reaches them, so every unit test runs.');
    return { everything: false, reasons, unitTests, domains: chosen };
  }
  return { everything: false, reasons, unitTests: [...new Set([...tests, ...alwaysUnitTests(manifest, unitTests)])].sort(), domains: chosen };
}

function walk(directory, keep) {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) return [];
    const path = posix.join(directory, entry.name);
    return entry.isDirectory() ? walk(path, keep) : keep(path) ? [path] : [];
  });
}
export const listUnitTests = () => UNIT_TEST_ROOTS.flatMap(root => walk(root, isUnitTest)).sort();
export const listSpecs = () => walk(SPEC_FOLDER, isSpec).sort();
/** Every file under the folders of the import graph: what an import or a read may name. */
export const listSourceFiles = () => SOURCE_ROOTS.flatMap(root => walk(root, () => true));
/** The workspace packages of the root package.json, by name, to their folders. */
export function readWorkspacePackages() {
  const folders = JSON.parse(readFileSync('package.json', 'utf8')).workspaces.flatMap(glob => {
    const parent = glob.replace(/\/\*$/, '');
    return existsSync(parent) ? readdirSync(parent).map(name => posix.join(parent, name)) : [];
  });
  return new Map(folders.filter(folder => existsSync(join(folder, 'package.json'))).map(folder => [JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')).name, folder]));
}
/** The code files of the import graph, by repository path. */
export function readSources() {
  return new Map(SOURCE_ROOTS.flatMap(root => walk(root, path => CODE_FILE.test(path))).map(path => [path, readFileSync(path, 'utf8')]));
}
/** The files changed since `base` in commits, the index and the working tree, and the untracked ones. */
export function changedFiles(base) {
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).split('\n').filter(Boolean);
  return [...new Set([...git('diff', '--name-only', base, '--'), ...git('ls-files', '--others', '--exclude-standard')])].sort();
}
