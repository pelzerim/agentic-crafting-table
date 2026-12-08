import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '../../..');
/** Where the Advent calendar lives; deleting these removes it (docs/advent-calendar.md, "Removing the calendar"). */
const ADVENT_FOLDERS = ['packages/core/advent/', 'apps/desktop/renderer/advent/', 'apps/desktop/renderer/styles/advent/', 'src/resource-plugins/items/advent/', 'tests/e2e/advent-', 'docs/'];
/** Every file outside those folders that mentions the calendar, with how many of its lines do: the seams to cut on removal.
 * The colour and glyph blocks are bounded by comments; the generated bundle lists follow `bundled/plugins.json`. */
const SEAMS: Readonly<Record<string, number>> = {
  'apps/desktop/main.ts': 2,
  'apps/desktop/renderer/direct-edge.tsx': 3,
  'apps/desktop/renderer/inline-editor.tsx': 12,
  'apps/desktop/renderer/project-map.tsx': 24,
  'apps/desktop/renderer/reminders-tool.tsx': 4,
  'apps/desktop/renderer/settings-changes.ts': 1,
  'apps/desktop/renderer/settings.tsx': 6,
  'apps/desktop/renderer/styles.css': 1,
  'apps/desktop/renderer/tokens.css': 112,
  'apps/desktop/renderer/tool-rail.tsx': 1,
  'apps/desktop/renderer/workspace-map.tsx': 15,
  'packages/core/box-callers.test.ts': 6,
  'packages/core/context-menu.ts': 6,
  'packages/core/item-size.test.ts': 1,
  'packages/core/settings.ts': 6,
  'packages/workspace-service/sqlite-store.ts': 6,
  'src/resource-plugins/bundled.test.ts': 1,
  'src/resource-plugins/bundled/packages.ts': 2,
  'src/resource-plugins/bundled/plugins.json': 1,
  'src/resource-plugins/contracts.test.ts': 9,
  'src/resource-plugins/items/video/views.ts': 3,
  'src/resource-plugins/pixel-glyphs.ts': 4,
  'src/resource-plugins/registry.ts': 1,
  'src/resource-plugins/types.ts': 2,
  'tests/domains.json': 7,
  'tests/e2e/item-picker.spec.ts': 1,
};
const MENTION = /advent|christmas|santa/i;

test('the calendar touches the rest of the app only through the listed seams, line for line', () => {
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8' }).split('\n')
    .filter(file => file && !ADVENT_FOLDERS.some(folder => file.startsWith(folder)) && !/\.generated\.|\.(png|jpe?g|icns|ico|gif|webm|mp4|woff2?)$|package-lock/.test(file));
  const found: Record<string, number> = {};
  for (const file of files) {
    let text: string;
    try { text = readFileSync(join(root, file), 'utf8'); } catch { continue; }
    const lines = text.split('\n').filter(line => MENTION.test(line)).length;
    if (lines) found[file] = lines;
  }
  assert.deepEqual(found, SEAMS, 'A new seam or a wider one: move the code into the Advent folders, or list the seam here and in docs/advent-calendar.md.');
});

/** Abilities the calendar added to the rest of the app that name nothing of it, so the line count above does not see them;
 * the removal note keeps them as generic abilities and says why. */
const GENERIC_ABILITIES: Readonly<Record<string, readonly string[]>> = {
  'src/resource-plugins/types.ts': ['sprite', 'archiveLabel'],
  'src/resource-plugins/registry.ts': ['archiveLabel'],
  'packages/core/context-menu.ts': ['withArchiveEntry'],
  'src/resource-plugins/views.ts': ['faceIdentity'],
  'apps/desktop/renderer/workspace-map.tsx': ['faceIdentity', 'drawnNodes'],
  'apps/desktop/renderer/project-map.tsx': ['data.sprite', 'data-zoom-level', 'EdgeLabelRenderer'],
  'apps/desktop/renderer/styles/cards.css': ['sprite-card'],
  'apps/desktop/renderer/working-mark.tsx': ['MarkWear'],
  'apps/desktop/renderer/grazing.ts': ['export const mirrored'],
  'src/graph/snap.ts': ['undrawnTypes'],
  'packages/core/control.ts': ['hideUndrawnItems', 'showUndrawnItems', 'node.place'],
  'packages/core/reminders.ts': ['changeReminder', 'reminderChangeSchema'],
};
const removalNote = () => { const text = readFileSync(join(root, 'docs/advent-calendar.md'), 'utf8'); return text.slice(text.indexOf('## 6.')); };

test('the removal note names every generic ability the calendar added, and each is where it says', () => {
  const note = removalNote();
  for (const [file, names] of Object.entries(GENERIC_ABILITIES)) {
    const text = readFileSync(join(root, file), 'utf8');
    for (const name of names) {
      assert.ok(text.includes(name), `${name} in ${file}`);
      assert.ok(note.includes(`\`${name.replace('export const ', '')}\``), `the removal note names ${name}`);
    }
  }
});

test('the removal note names every document that mentions the calendar, so deleting it leaves no dangling text', () => {
  const docs = execFileSync('git', ['ls-files', 'docs'], { cwd: root, encoding: 'utf8' }).split('\n')
    .filter(file => file.endsWith('.md') && file !== 'docs/advent-calendar.md' && MENTION.test(readFileSync(join(root, file), 'utf8')));
  assert.ok(docs.length >= 5, docs.join(', '));
  const note = removalNote();
  for (const file of docs) assert.ok(note.includes(`\`${file}\``), `the removal note names ${file}`);
});
