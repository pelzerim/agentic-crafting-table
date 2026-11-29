import test from 'node:test';
import assert from 'node:assert/strict';
import { TRANSFER_DEFAULTS, boxProjectFolder, copiedFiles, gitIdentityFile, offeredSources, remoteWithoutSignIn, transferList } from './transfer.ts';
import type { TransferSources } from './transfer.ts';

const sources = (overrides: Partial<TransferSources> = {}): TransferSources => ({
  git: async (folder, args) => args.join(' ') === 'remote get-url origin' ? `https://person:ghp_sentinelvalue${'@'}github.com/acme/billing.git` : args[0] === 'rev-parse' ? 'feature/box' : args.includes('user.email') ? 'person@example.com' : undefined,
  skills: () => [
    { name: 'review', folder: '/fixture/home/.claude/skills/review', files: [{ path: 'SKILL.md', size: 900 }, { path: 'scripts/run.sh', size: 200 }, { path: '.env', size: 40 }, { path: 'api-token.txt', size: 30 }, { path: 'keys/id_ed25519', size: 400 }] },
    { name: 'only-secrets', folder: '/fixture/home/.claude/skills/only-secrets', files: [{ path: 'credentials.json', size: 10 }] },
    { name: 'bad name', folder: '/fixture/x', files: [{ path: 'SKILL.md', size: 1 }] },
  ],
  instructions: () => '/fixture/home/.claude/CLAUDE.md', read: () => Buffer.from(''),
  ...overrides,
});

test('BOX-SETUP-02: what goes to a box by default: the repository, the git identity and every skill (credential files left out), never a value', async () => {
  const entries = await transferList({ projectFolder: '/fixture/work/billing', projectSetup: ['npm', 'ci'] }, sources(), TRANSFER_DEFAULTS);
  assert.deepEqual(entries.map(entry => entry.id), ['repository', 'git-identity', 'skill:review', 'project-setup']);
  assert.deepEqual(entries[0], { id: 'repository', kind: 'repository', remote: 'https://github.com/acme/billing.git', branch: 'feature/box', source: '/fixture/work/billing' });
  const text = JSON.stringify(entries);
  for (const value of ['ghp_sentinelvalue', 'person@example.com', 'person:']) assert.ok(!text.includes(value), `no value in the list: ${value}`);
  assert.deepEqual(entries.find(entry => entry.id === 'skill:review'), { id: 'skill:review', kind: 'skill', name: 'review', source: '/fixture/home/.claude/skills/review',
    files: [{ path: 'SKILL.md', size: 900 }, { path: 'scripts/run.sh', size: 200 }] });
  const chosen = await transferList({ projectFolder: '/fixture/work/billing' }, sources(), { uncheckedSkills: ['review'], instructions: true, repository: false });
  assert.deepEqual(chosen.map(entry => entry.id), ['git-identity', 'instructions']);
  assert.deepEqual(offeredSources(sources()), { skills: [{ name: 'review', source: '/fixture/home/.claude/skills/review' }], instructions: '/fixture/home/.claude/CLAUDE.md' }, 'Settings offers names and sources only');
});

test('credential files are never copied, whatever skill folder holds them', () => {
  assert.deepEqual(copiedFiles([{ path: 'SKILL.md', size: 1 }, { path: '.env.local', size: 1 }, { path: 'sub/.credentials.json', size: 1 }, { path: 'auth.json', size: 1 }, { path: 'cert.pem', size: 1 }, { path: 'my-secret.txt', size: 1 }, { path: '../escape', size: 1 }, { path: '.netrc', size: 1 }]).map(file => file.path), ['SKILL.md']);
  assert.equal(copiedFiles(Array.from({ length: 300 }, (_, index) => ({ path: `f${index}.md`, size: 1 }))).length, 200);
  assert.equal(copiedFiles([{ path: 'a.md', size: 2 * 1024 * 1024 }, { path: 'b.md', size: 1 }]).length, 1);
});

test('the git identity a box gets keeps commits unsigned, and a name cannot add configuration', () => {
  const file = gitIdentityFile('A "Person"\n[core]', 'person@example.com');
  assert.match(file, /name = "A \\"Person\\" \[core\]"/);
  assert.equal(file.split('\n').filter(line => line.startsWith('[')).length, 3);
  assert.match(file, /\[commit\]\n\tgpgsign = false/);
  assert.equal(remoteWithoutSignIn('git@github.com:acme/billing.git'), 'git@github.com:acme/billing.git');
  assert.equal(boxProjectFolder('git@github.com:acme/billing.git'), '/home/ubuntu/work/billing');
  assert.equal(boxProjectFolder('https://github.com/acme/../x y.git'), '/home/ubuntu/work/x-y');
});

test('a remote is listed without a sign-in anywhere in its address, and only https, ssh and scp-form remotes are offered', async () => {
  assert.equal(remoteWithoutSignIn('https://github.com/acme/billing.git?access_token=abc#token'), 'https://github.com/acme/billing.git');
  assert.equal(remoteWithoutSignIn('ssh://git@github.com/acme/billing.git'), 'ssh://git@github.com/acme/billing.git');
  for (const remote of ['file:///srv/repo.git', 'ext::sh -c touch% /tmp/x', 'http://github.com/acme/billing.git', '/srv/repo.git'])
    assert.equal(remoteWithoutSignIn(remote), undefined, remote);
  const entries = await transferList({ projectFolder: '/w' }, sources({ git: async (...[, args]) => args.join(' ') === 'remote get-url origin' ? 'file:///srv/repo.git' : args[0] === 'rev-parse' ? 'main' : undefined }), TRANSFER_DEFAULTS);
  assert.ok(!entries.some(entry => entry.id === 'repository'));
});

test('a skill\'s dot folders, git metadata and configuration files that can hold tokens are never copied', () => {
  const kept = copiedFiles([{ path: 'SKILL.md', size: 1 }, { path: '.git/config', size: 1 }, { path: '.git/HEAD', size: 1 }, { path: '.cache/x.md', size: 1 }, { path: 'docs/.hidden.md', size: 1 },
    { path: 'config', size: 1 }, { path: 'settings.yaml', size: 1 }, { path: 'deploy.yml', size: 1 }, { path: 'tool.toml', size: 1 }, { path: 'scripts/run.sh', size: 1 }]).map(file => file.path);
  assert.deepEqual(kept, ['SKILL.md', 'scripts/run.sh']);
});
