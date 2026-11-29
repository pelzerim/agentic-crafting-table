import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { localTransferSources } from './local-transfer.ts';

test('on this computer the transfer list follows no link: a linked file, skill folder or instructions file is not offered and not read', () => {
  const home = mkdtempSync(join(tmpdir(), 'act-transfer-home-')), outside = mkdtempSync(join(tmpdir(), 'act-transfer-outside-'));
  try {
    writeFileSync(join(outside, 'id_key'), 'private key bytes');
    const skills = join(home, '.claude', 'skills');
    mkdirSync(join(skills, 'review'), { recursive: true });
    writeFileSync(join(skills, 'review', 'SKILL.md'), 'skill');
    symlinkSync(join(outside, 'id_key'), join(skills, 'review', 'notes.md'));
    symlinkSync(outside, join(skills, 'linked'));
    symlinkSync(join(outside, 'id_key'), join(home, '.claude', 'CLAUDE.md'));
    const sources = localTransferSources(home);
    assert.deepEqual(sources.skills().map(skill => [skill.name, skill.files.map(file => file.path)]), [['review', ['SKILL.md']]]);
    assert.equal(sources.instructions(), undefined);
    assert.equal(sources.read(join(skills, 'review', 'SKILL.md')).toString(), 'skill');
    assert.throws(() => sources.read(join(skills, 'review', 'notes.md')), /link|ELOOP/);
  } finally { rmSync(home, { recursive: true, force: true }); rmSync(outside, { recursive: true, force: true }); }
});
