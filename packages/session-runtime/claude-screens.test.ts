import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { screenLines, trustScreen } from './claude-screens.ts';

const DOWN = '\u001b[B', UP = '\u001b[A';
const screen = (folder: string[], options: string[]) => ['Accessing workspace:', ...folder, 'Quick safety check: Is this a project you created or one you trust? (Like your own code, a well-known open source', 'project, or work from your team).',
  ...options, 'Enter to confirm · Esc to cancel'];

test('BOX-SETUP-AGENT-02: the folder trust screen is read with the folder it names and the keys that choose "Yes, I trust this folder"', () => {
  assert.deepEqual(trustScreen(screen(['/data/boxes/setup-box-1'], ['❯ 1. Yes, I trust this folder', '2. No, exit'])), { folder: '/data/boxes/setup-box-1', keys: '\r' });
  assert.deepEqual(trustScreen(screen(['/data/boxes/setup-box-1'], ['❯ 1. No, exit', '2. Yes, I trust this folder'])), { folder: '/data/boxes/setup-box-1', keys: `${DOWN}\r` });
  assert.deepEqual(trustScreen(screen(['/data/boxes/setup-box-1'], ['1. No, exit', '❯ 2. Yes, I trust this folder'])), { folder: '/data/boxes/setup-box-1', keys: '\r' });
  assert.deepEqual(trustScreen(screen(['/data/boxes/setup-box-1'], ['1. Yes, I trust this folder', '❯ 2. No, exit'])), { folder: '/data/boxes/setup-box-1', keys: `${UP}\r` });
  // A long folder wraps over lines; it is read whole.
  assert.equal(trustScreen(screen(['/home/person/Application Support/agent-crafting-table/bo', 'xes/setup-box-1'], ['❯ 1. Yes, I trust this folder', '2. No, exit']))?.folder,
    '/home/person/Application Support/agent-crafting-table/boxes/setup-box-1');
  assert.equal(trustScreen(screen(['/data/boxes/setup-box-1'], ['❯ 1. Yes, I trust this folder', '2. No, exit']).map(line => `│ ${line} │`))?.keys, '\r', 'read inside a frame');
  assert.equal(trustScreen(['Welcome to Claude Code', 'Choose the text style']), undefined);
  assert.equal(trustScreen(screen(['/data/boxes/setup-box-1'], ['Yes, I trust this folder'])), undefined, 'no cursor and no second option: not the screen it knows');
});

test('BOX-SETUP-AGENT-02: the trust screen as Claude Code draws it (words placed by column, a long folder wrapped) is read with its whole folder from unmasked lines', () => {
  const { output } = JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', 'claude-trust-screen.json'), 'utf8')) as { output: string };
  const folder = '/private/tmp/act-trust-probe/application-data-folder-of-the-crafting-table-app/boxes/setup-5d0c6f1e-8a2b-4c3d-9e4f-a1b2c3d4e5f6';
  assert.deepEqual(trustScreen(screenLines(output, 40, false)), { folder, keys: '\u001b[B\r' });
  assert.ok(screenLines(output, 40).some(line => line === 'Accessing workspace:'), 'words placed by column are read with their spaces');
  // A folder name of 40 or more name characters on one line is token-shaped: masked lines lose it, so the recogniser reads
  // unmasked ones.
  const unwrapped = 'Accessing workspace:\r\n/data/boxes/setup-5d0c6f1e-8a2b-4c3d-9e4f-a1b2c3d4e5f6\r\n';
  assert.deepEqual([screenLines(unwrapped)[1], screenLines(unwrapped, 40, false)[1]], ['/data/boxes/[token]', '/data/boxes/setup-5d0c6f1e-8a2b-4c3d-9e4f-a1b2c3d4e5f6']);
});
