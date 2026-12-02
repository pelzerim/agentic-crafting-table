import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pullRequestPresentation } from './presentation.ts';
import { SqliteStore } from '../../../../packages/workspace-service/sqlite-store.ts';
import { AUTO_DEPLOY_COLLECTION } from '../../../../packages/workspace-service/auto-deploy.ts';
import { emptyState } from '../../../../packages/core/control.ts';
import type { ResourceSnapshot } from '../../types.ts';

test('a pull request under an armed auto deploy shows Auto deploy after its state; stopped, halted or done shows nothing', () => {
  const directory = mkdtempSync(join(tmpdir(), 'craft-pull-auto-deploy-')), store = new SqliteStore(join(directory, 'workspace.sqlite'));
  try {
    const pull = { id: 'pr-r', pluginId: 'github.pull-request', schemaVersion: 1, title: 'PR', connectionId: 'github-1', data: { owner: 'acme', repo: 'app', number: 42 } };
    const snapshot = { activity: 'idle', attention: 'none', connection: 'connected', label: 'Approved', title: 'PR', observedAt: '2026-10-08T10:00:00.000Z',
      indicators: [{ id: 'review-state', label: 'Approved', icon: 'check', tone: 'green' }], detail: {} } as unknown as ResourceSnapshot;
    const cues = () => pullRequestPresentation.indicators!(pull, snapshot, store, emptyState())!.map(cue => `${cue.id}:${cue.label}`);
    assert.deepEqual(cues(), ['review-state:Approved']);
    for (const [state, shown] of [['armed', ['review-state:Approved', 'auto-deploy:Auto deploy']], ['stopped', ['review-state:Approved']], ['halted', ['review-state:Approved']], ['done', ['review-state:Approved']]] as const) {
      store.pluginStorage('github.rollout').put(AUTO_DEPLOY_COLLECTION, 'pr-r', { state });
      assert.deepEqual(cues(), shown, state);
    }
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});
