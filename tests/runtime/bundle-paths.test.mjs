import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

// esbuild leaves `import.meta` empty in a CommonJS bundle, so a path built from `import.meta.dirname` there is undefined and
// throws where it is used: the box service could not find its supervisor build at connect, and every create failed.
test('no CommonJS bundle builds a path from import.meta, which is empty there, except as the fallback after __dirname', () => {
  const files = ['dist/workspace-service.cjs', 'dist/mcp-bridge.cjs', ...readdirSync('dist/supervisor-node').filter(name => name.endsWith('.cjs')).map(name => join('dist/supervisor-node', name))];
  const found = files.flatMap(file => readFileSync(file, 'utf8').split('\n').flatMap((line, index) => /\bimport_meta\d*\.(dirname|filename|url)\b/.test(line) && !line.includes('typeof __dirname === "string" ? __dirname :') ? [`${file}:${index + 1}`] : []));
  assert.deepEqual(found, []);
});
