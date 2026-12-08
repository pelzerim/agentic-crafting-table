import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  checkDomainNames, domainsOfPath, importersOf, importsOf, listSpecs, listUnitTests, manifestProblems, readManifest,
  resolveImport, selectForChanges, specsOfDomains, unitTestsOfDomains, unitTestsReaching,
} from './test-domains.mjs';

test('every unit test and e2e spec belongs to exactly one chunk of tests/domains.json, and every glob matches a file', () => {
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' }).trim().split('\n');
  const unitTests = listUnitTests(), specs = listSpecs();
  assert.ok(unitTests.length > 400 && specs.length > 150, 'the lists hold the whole tree');
  assert.deepEqual(manifestProblems(readManifest(), { unitTests, specs, trackedFiles: files }), []);
});

const manifest = {
  runEverything: ['packages/core/**', 'tests/e2e/!(*.spec).ts'],
  selectsNothing: ['docs/**'],
  domains: {
    notes: { paths: ['src/notes/**', 'tests/fixtures/notes.json'], e2e: ['notes', 'todo*'] },
    map: { paths: ['src/map/**', '!src/map/notes-*'], e2e: ['visual', 'map-*'] },
  },
};

test('a chunk holds what its globs match, less what its ! globs remove', () => {
  assert.deepEqual(domainsOfPath(manifest, 'src/map/view.ts'), ['map']);
  assert.deepEqual(domainsOfPath(manifest, 'src/map/notes-layer.ts'), []);
  const specs = ['tests/e2e/notes.spec.ts', 'tests/e2e/todo-list.spec.ts', 'tests/e2e/map-zoom.spec.ts'];
  assert.deepEqual(specsOfDomains(manifest, ['notes'], specs), ['tests/e2e/notes.spec.ts', 'tests/e2e/todo-list.spec.ts']);
  assert.deepEqual(unitTestsOfDomains(manifest, ['map'], ['src/map/a.test.ts', 'src/notes/b.test.ts']), ['src/map/a.test.ts']);
  assert.throws(() => checkDomainNames(manifest, ['notes', 'nope']), /Unknown test domain nope; the domains are notes, map/);
});

test('the manifest check names files in no chunk or several, and globs that match nothing', () => {
  const overlapping = { ...manifest, domains: { ...manifest.domains, more: { paths: ['src/notes/a.test.ts', 'src/gone/**'], e2e: ['notes'] } } };
  assert.deepEqual(manifestProblems(overlapping, {
    unitTests: ['src/notes/a.test.ts', 'src/other/b.test.ts'], specs: ['tests/e2e/notes.spec.ts', 'tests/e2e/lost.spec.ts'],
    trackedFiles: ['src/notes/a.test.ts', 'src/other/b.test.ts', 'src/map/view.ts', 'packages/core/x.ts', 'tests/e2e/helper.ts', 'docs/x.md', 'tests/fixtures/notes.json'],
  }), [
    'src/notes/a.test.ts is in several chunks: notes, more',
    'src/other/b.test.ts is in no chunk',
    'tests/e2e/notes.spec.ts is in several chunks: notes, more',
    'tests/e2e/lost.spec.ts is in no chunk',
    'notes e2e glob todo* matches nothing',
    'map paths glob !src/map/notes-* matches nothing',
    'map e2e glob visual matches nothing',
    'map e2e glob map-* matches nothing',
    'more paths glob src/gone/** matches nothing',
  ]);
});

test('the import scan finds static, multi-line, re-exported, side-effect, literal dynamic and required relative modules', () => {
  const source = [
    `import { a } from './a.ts';`,
    `import type { B } from "../b.ts";`,
    `import {\n  c,\n  d,\n} from './c.ts';`,
    `export * from './e.ts';`,
    `export { f } from './f.ts';`,
    `import './g.css';`,
    `const h = await import('./h.ts');`,
    `const i = require('./i.cjs');`,
    `import express from 'express';`,
    `type J = typeof import('./j.ts');`,
  ].join('\n');
  assert.deepEqual(importsOf(source), { specifiers: ['./a.ts', '../b.ts', './c.ts', './e.ts', './f.ts', 'express', './g.css', './h.ts', './i.cjs', './j.ts'], computed: false });
  assert.equal(importsOf('const plugin = await import(pathToFileURL(file).href);').computed, true);
  assert.equal(importsOf('const plugin = await import(`./${name}.ts`);').computed, true);
});

test('a relative module resolves with or without its extension, and a .js name finds its .ts file', () => {
  const files = new Set(['src/a.ts', 'src/b/index.ts', 'src/c.ts', 'lib/d.mjs']);
  assert.equal(resolveImport('src/x.ts', './a.ts', files), 'src/a.ts');
  assert.equal(resolveImport('src/x.ts', './a', files), 'src/a.ts');
  assert.equal(resolveImport('src/x.ts', './b', files), 'src/b/index.ts');
  assert.equal(resolveImport('src/x.ts', './c.js', files), 'src/c.ts');
  assert.equal(resolveImport('src/x.ts', '../lib/d.mjs', files), 'lib/d.mjs');
  assert.equal(resolveImport('src/x.ts', './missing.ts', files), undefined);
});

test('a workspace package name resolves to its folder, and a change there selects the tests of another chunk that import it by name', () => {
  const files = new Set(['packages/sdk/index.ts', 'packages/sdk/views.ts']), packages = new Map([['@act/sdk', 'packages/sdk']]);
  assert.equal(resolveImport('examples/x/p.test.ts', '@act/sdk/views.ts', files, packages), 'packages/sdk/views.ts');
  assert.equal(resolveImport('examples/x/p.test.ts', '@act/sdk', files, packages), 'packages/sdk/index.ts');
  assert.equal(resolveImport('examples/x/p.test.ts', 'express', files, packages), undefined);
  const named = new Map([...sources, ['packages/sdk/views.ts', 'export const view = 1;'], ['src/map/sdk.test.ts', `import { view } from '@act/sdk/views.ts';`]]);
  assert.deepEqual(selectForChanges(manifest, ['packages/sdk/views.ts'], { unitTests: [...unitTests, 'src/map/sdk.test.ts'], sources: named, packages }).unitTests, ['src/map/sdk.test.ts']);
});

const sources = new Map([
  ['src/notes/note.ts', `export const note = 1;`],
  ['src/notes/view.ts', `import { note } from './note.ts';`],
  ['src/notes/view.test.ts', `import './view.ts';`],
  ['src/notes/note.test.ts', `import { note } from './note.ts';`],
  ['src/map/view.ts', `export const map = 1;`],
  ['src/map/view.test.ts', `import { map } from './view.ts'; import { fixture } from '../../tests/fixtures/notes.ts';`],
  ['tests/fixtures/notes.ts', `export const fixture = 1;`],
  ['src/loose.ts', `export const loose = 1;`],
  ['src/loader.ts', `export const load = (name: string) => import(name);`],
  ['packages/core/control.ts', `export const control = 1;`],
]);
const unitTests = ['src/map/view.test.ts', 'src/notes/note.test.ts', 'src/notes/view.test.ts'];
const select = (changed: string[]) => selectForChanges(manifest, changed, { unitTests, sources });

test('a changed source selects the unit tests that import it, directly or through other files, and the chunks that hold it', () => {
  assert.deepEqual(unitTestsReaching('src/notes/note.ts', importersOf(sources)), ['src/notes/note.test.ts', 'src/notes/view.test.ts']);
  const chosen = select(['src/notes/note.ts']);
  assert.deepEqual([chosen.everything, chosen.unitTests, chosen.domains], [false, ['src/notes/note.test.ts', 'src/notes/view.test.ts'], ['notes']]);
  assert.deepEqual(chosen.reasons, ['1 changed file: 2 unit test files of their chunks or reaching them; e2e chunks notes.']);
  assert.deepEqual(select(['tests/fixtures/notes.ts']).unitTests, ['src/map/view.test.ts'], 'a fixture selects the tests that import it');
});

test('a changed test runs itself, and a changed spec runs its chunk and no unit test', () => {
  assert.deepEqual(select(['src/map/view.test.ts']).unitTests, ['src/map/view.test.ts']);
  const spec = select(['tests/e2e/todo-list.spec.ts']);
  assert.deepEqual([spec.everything, spec.unitTests, spec.domains], [false, [], ['notes']]);
});

test('a changed file outside the code selects its chunk’s unit tests, or nothing when it is prose', () => {
  const fixture = select(['tests/fixtures/notes.json']);
  assert.deepEqual([fixture.unitTests, fixture.domains], [['src/notes/note.test.ts', 'src/notes/view.test.ts'], ['notes']]);
  const prose = select(['docs/guide.md']);
  assert.deepEqual([prose.everything, prose.unitTests, prose.domains], [false, [], []]);
});

test('--changed runs everything for a run-everything file, a computed import, and a file it cannot place', () => {
  const everything = (changed: string[]) => { const chosen = select(changed); return [chosen.everything, chosen.reasons, chosen.unitTests, chosen.domains]; };
  assert.deepEqual(everything(['src/notes/note.ts', 'packages/core/control.ts']), [true, ['packages/core/control.ts is in the run-everything list'], unitTests, ['notes', 'map']]);
  assert.deepEqual(everything(['tests/e2e/helper.ts'])[1], ['tests/e2e/helper.ts is in the run-everything list']);
  assert.deepEqual(everything(['src/loader.ts'])[1], ['src/loader.ts imports a module whose name is computed']);
  assert.deepEqual(everything(['src/loose.ts'])[1], ['src/loose.ts is imported by no unit test and is in no chunk']);
  assert.deepEqual(everything(['assets/logo.png'])[1], ['assets/logo.png is imported by no unit test and is in no chunk']);
  assert.deepEqual(everything(['tests/e2e/lost.spec.ts'])[1], ['tests/e2e/lost.spec.ts is in no chunk']);
});

test('a test that reads a file as text is selected for it, and a changed file selects every unit test of its chunk', () => {
  assert.deepEqual(importsOf([
    `readFileSync(new URL('../../apps/goal.tsx', import.meta.url), 'utf8');`,
    `readFileSync(new URL("./paint.css", import.meta.url));`,
    `readFileSync(resolve(import.meta.dirname, '../mcp/server.ts'), 'utf8');`,
    `readFileSync(join(import.meta.dirname, '..', 'notes', 'view.ts'));`,
    `readFileSync(path.join(__dirname, 'b.ts'));`,
  ].join('\n')).specifiers, ['../../apps/goal.tsx', './paint.css', '../mcp/server.ts', '../notes/view.ts', './b.ts']);
  const reading = new Map([...sources, ['src/map/paint.test.ts', `const css = readFileSync(new URL('./paint.css', import.meta.url)); const view = readFileSync(join(import.meta.dirname, '..', 'notes', 'view.ts'));`]]);
  const options = { unitTests: [...unitTests, 'src/map/paint.test.ts'], sources: reading, files: [...reading.keys(), 'src/map/paint.css'] };
  assert.deepEqual(selectForChanges(manifest, ['src/map/paint.css'], options).unitTests, ['src/map/paint.test.ts', 'src/map/view.test.ts']);
  assert.deepEqual(selectForChanges(manifest, ['src/map/view.ts'], options).unitTests, ['src/map/paint.test.ts', 'src/map/view.test.ts'], 'the chunk’s tests, though only one imports it');
  assert.deepEqual(selectForChanges(manifest, ['src/notes/view.ts'], options).unitTests, ['src/map/paint.test.ts', 'src/notes/note.test.ts', 'src/notes/view.test.ts'], 'a reading test of another chunk too');
});

test('a selection that would come out empty while code changed runs everything on that side, and says so', () => {
  const shared = new Map([...sources, ['src/shared.ts', 'export const shared = 1;'], ['src/map/view.test.ts', `import './view.ts'; import '../shared.ts';`]]);
  const outside = selectForChanges(manifest, ['src/shared.ts'], { unitTests, sources: shared });
  assert.deepEqual([outside.everything, outside.unitTests, outside.domains], [false, ['src/map/view.test.ts'], ['notes', 'map']]);
  assert.match(outside.reasons.join(' '), /src\/shared\.ts is in no chunk, so every e2e chunk runs/);
  const boxes = { ...manifest, domains: { ...manifest.domains, boxes: { paths: ['src/boxes/**'], e2e: ['boxes'] } } };
  const untested = selectForChanges(boxes, ['src/boxes/a.ts'], { unitTests, sources });
  assert.deepEqual([untested.unitTests, untested.domains], [unitTests, ['boxes']]);
  assert.match(untested.reasons.join(' '), /no unit test is in the chunks of the changed files or reaches them, so every unit test runs/);
  assert.deepEqual([select(['tests/e2e/notes.spec.ts']).unitTests, select(['docs/a.md']).domains], [[], []], 'a spec or prose alone selects no unit test, and prose no chunk');
  assert.throws(() => checkDomainNames(manifest, ['']), /No test domain named/);
});

test('the tests that read across the whole tree run with every selection, and each one must exist', () => {
  const always = { ...manifest, always: ['src/map/view.test.ts'] };
  assert.deepEqual(selectForChanges(always, ['docs/a.md'], { unitTests, sources }).unitTests, ['src/map/view.test.ts']);
  assert.deepEqual(selectForChanges(always, ['src/notes/note.ts'], { unitTests, sources }).unitTests, ['src/map/view.test.ts', 'src/notes/note.test.ts', 'src/notes/view.test.ts']);
  assert.deepEqual(unitTestsOfDomains(always, ['notes'], unitTests), ['src/map/view.test.ts', 'src/notes/note.test.ts', 'src/notes/view.test.ts']);
  const problems = manifestProblems({ ...always, always: ['src/map/view.test.ts', 'src/gone.test.ts'] }, { unitTests, specs: [], trackedFiles: [] });
  assert.ok(problems.includes('always test src/gone.test.ts does not exist'), problems.join('\n'));
});
