import test from 'node:test';
import assert from 'node:assert/strict';
import { builtinModules } from 'node:module';
import { relative } from 'node:path';
import { build } from 'esbuild';
import type { BuildOptions } from 'esbuild';

const nodeOnly = new Set([...builtinModules, 'electron']);
/** The Node-only modules the repository's own code pulls into a browser bundle from `entry`, as `module ← importer`, and every
 * `import()` whose module is computed, which no walk can follow. Installed packages are left out: they are bundled as their
 * browser builds. */
async function nodeImports(entry: Pick<BuildOptions, 'entryPoints' | 'stdin'>) {
  const found: string[] = [];
  const { outputFiles } = await build({ ...entry, bundle: true, write: false, outdir: 'unwritten', platform: 'browser', format: 'esm', jsx: 'automatic', logLevel: 'silent', plugins: [{
    name: 'node-imports',
    setup(plugin) {
      plugin.onResolve({ filter: /^[^./]/ }, args => {
        if (args.path.startsWith('node:') || nodeOnly.has(args.path.split('/')[0])) found.push(`${args.path} ← ${args.importer ? relative(process.cwd(), args.importer) : '<stdin>'}`);
        return { path: args.path, external: true };
      });
    },
  }] });
  let module = '<stdin>';
  for (const line of outputFiles.filter(file => file.path.endsWith('.js')).flatMap(file => file.text.split('\n'))) {
    module = /^\/\/ (\S+)$/.exec(line)?.[1] ?? module;
    if (/\bimport\((?!"[^"]*"\))/.test(line)) found.push(`import(<computed>) ← ${module}`);
  }
  return found;
}

test('the walk finds a Node-only import the renderer bundle would pull in', async () => {
  const found = await nodeImports({ stdin: { contents: `import { randomUUID } from 'node:crypto'; import { join } from 'path'; import React from 'react'; console.log(randomUUID, join, React);`, resolveDir: process.cwd(), loader: 'ts' } });
  assert.deepEqual(found, ['node:crypto ← <stdin>', 'path ← <stdin>']);
});

test('the walk finds Electron and an import whose module is computed, which it cannot follow', async () => {
  const found = await nodeImports({ stdin: { contents: `import { ipcRenderer } from 'electron'; const name = 'fs'; const loaded = import(name); const lazy = import('react'); console.log(ipcRenderer, loaded, lazy, import.meta.url);`, resolveDir: process.cwd(), loader: 'ts' } });
  assert.deepEqual(found, ['electron ← <stdin>', 'import(<computed>) ← <stdin>']);
});

test('the renderer and the shared code it imports use no Node-only module', async () => {
  // Installed packages' window code is imported from its craft://app/plugins URL at run time.
  assert.deepEqual(await nodeImports({ entryPoints: ['apps/desktop/renderer/app.tsx'] }), ['import(<computed>) ← apps/desktop/renderer/installed-plugins.ts']);
});
