import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

/** Only these may name the cloud provider, its command or its services. */
const ALLOWED = [/^packages\/remote-boxes\//, /^scripts\/box-live\.mjs$/, /^docs\/remote-boxes\.md$/];
const NAME = /\b(?:aws|ec2|amazon|ssm|imds|session manager|systems manager)\b|\baws_/i;
/** In the box work also its regions and zones, and its machine types: elsewhere a region names a deployment target. */
const VENDOR = new RegExp([
  NAME.source,
  /\b(?:us|eu|ap|sa|ca|me|af|il|mx)-(?:east|west|north|south|central|northeast|northwest|southeast|southwest)-\d[a-z]?\b/.source,
  /\b[cmrt]\d[a-z]*\.(?:nano|micro|small|medium|large|\d*xlarge)\b/.source,
].join('|'), 'i');
const BOX_WORK = /remote-box|(?:^|\/)box[-.]|boxes/i;
/** Lines that named the provider's command before boxes existed, for other reasons (commands the write guard refuses,
 * account ids the publish check catches, example deployments in fixtures), counted per file so a new one still fails. */
const EARLIER_LINES: Readonly<Record<string, number>> = {
  'docs/designs/open-core-plugins-2026-10-01.html': 11, 'docs/publishing.md': 1, 'docs/todos.md': 4, 'packages/workspace-service/auto-deploy.test.ts': 2,
  'scripts/public-safety.mjs': 1, 'scripts/public-safety.test.ts': 1, 'scripts/publish-check.mjs': 2, 'scripts/publish-check.test.ts': 1,
  'src/resource-plugins/items/github-rollout/auto-deploy.test.ts': 5,
};
const BINARY = /\.(?:png|jpe?g|gif|webp|ico|icns|woff2?|ttf|otf|zip|gz|tgz|pdf|mp4|mov|wasm|node|sqlite)$/i;

test('the guard knows the provider\'s variable names, regions, zones and machine types, not only its name', () => {
  for (const sample of ['AWS_PROFILE', 'aws_region', 'us-east-1', 'eu-central-1a', 'ap-southeast-2', 'm7g.large', 't4g.2xlarge'].map(name => `seeded ${name} here`)) assert.match(sample, VENDOR, sample);
  for (const sample of ['xx-test-1', 'east-west', 'size large', 'version 1.2'].map(name => `seeded ${name} here`)) assert.doesNotMatch(sample, VENDOR, sample);
});

test('the cloud provider is named only in the remote boxes package, the live script and the plan', () => {
  const root = resolve(import.meta.dirname, '../..');
  const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
  const hits: string[] = [];
  for (const file of files) {
    if (ALLOWED.some(pattern => pattern.test(file)) || file === 'package-lock.json' || BINARY.test(file)) continue;
    let text: string;
    try { if (statSync(join(root, file)).size > 4 * 1024 * 1024) continue; text = readFileSync(join(root, file), 'utf8'); } catch { continue; }
    const found = text.split('\n').flatMap((line, index) => { const match = (BOX_WORK.test(file) ? VENDOR : NAME).exec(line); return match ? [`${file}:${index + 1}: ${match[0]}`] : []; });
    if (found.length > (EARLIER_LINES[file] ?? 0)) hits.push(...found);
  }
  assert.deepEqual(hits, []);
});

test('the box code\'s comments name no stage of the work or review that shaped it', () => {
  const root = resolve(import.meta.dirname, '../..');
  const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', 'packages/remote-boxes', 'src/resource-plugins/items/remote-box', 'scripts/box-live.mjs'], { cwd: root, encoding: 'utf8' })
    .split('\0').filter(file => file && !file.endsWith('.test.ts') && !file.endsWith('.json'));
  const hits = files.flatMap(file => readFileSync(join(root, file), 'utf8').split('\n').flatMap((line, index) => /\b(?:stage|reviewer|review finding)\b/i.test(line) ? [`${file}:${index + 1}`] : []));
  assert.deepEqual(hits, []);
});

/** A comment that names a review finding (`(M3)`, `(H1)`), a stage of the work or a numbered live run refers to the record,
 * which lives in docs/remote-boxes.md and the ledger, not in the code. */
const RECORD_TAGS = [/\((?:H|M|L)\d+\)/, /\bstage \d+\b/i, /\brun \d{1,2}\b/i];
const COMMENT = /(?:\/\/|\/\*|^\s*\*)(.*)$/;
test('no code comment names a review finding, a stage of the work or a numbered run', () => {
  const root = resolve(import.meta.dirname, '../..');
  const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '*.ts', '*.tsx', '*.mjs', '*.cjs', '*.css'], { cwd: root, encoding: 'utf8' }).split('\0')
    .filter(file => file && file !== 'packages/remote-boxes/vendor-names.test.ts');
  const hits = files.flatMap(file => readFileSync(join(root, file), 'utf8').split('\n').flatMap((line, index) => {
    const comment = COMMENT.exec(line)?.[1];
    const tag = comment ? RECORD_TAGS.find(pattern => pattern.test(comment)) : undefined;
    return tag ? [`${file}:${index + 1}: ${comment!.trim().slice(0, 120)}`] : [];
  }));
  assert.deepEqual(hits, []);
});
