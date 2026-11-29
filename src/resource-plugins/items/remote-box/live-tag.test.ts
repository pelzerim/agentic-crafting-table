import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FakeMachines } from '../../../../packages/remote-boxes/fake-machines.ts';
import { BoxCloud } from '../../../../packages/remote-boxes/lifecycle.ts';
import { liveTestTag } from './live-tag.ts';

test('the in-app live run tags what it makes act:test=1 only with both ACT_BOX_LIVE=1 and ACT_BOX_TEST_TAG=1, so the sweep removes it', async () => {
  assert.equal(liveTestTag({ ACT_BOX_LIVE: '1', ACT_BOX_TEST_TAG: '1' }), true);
  for (const env of [{}, { ACT_BOX_TEST_TAG: '1' }, { ACT_BOX_LIVE: '1' }, { ACT_BOX_LIVE: '0', ACT_BOX_TEST_TAG: '1' }, { ACT_BOX_LIVE: 'yes', ACT_BOX_TEST_TAG: 'true' }])
    assert.equal(liveTestTag(env), false, JSON.stringify(env));
  const machines = new FakeMachines(), cloud = new BoxCloud(machines, { test: liveTestTag({ ACT_BOX_LIVE: '1', ACT_BOX_TEST_TAG: '1' }), sleep: async () => {}, pollMs: 0, waitMs: 2000 });
  machines.runScriptAnswer = () => ({ status: 'success', exitCode: 0, stdout: 'ssh-ed25519 AAAA root@box\n', stderr: '' });
  await cloud.create({ boxId: '5d0c6f1e-8a2b-4c3d-9e4f-a1b2c3d4e5f6', itemId: 'agent', workspaceHash: 'cafe', installationId: 'install' }, { size: 'small', diskGb: 40, market: 'spot', instanceProfile: 'box-profile', securityGroupName: 'act-box' }, () => {}, () => {});
  const { machines: [machine], disks: [disk] } = machines.inventory();
  assert.equal(machine.tags['act:test'], '1'); assert.equal(disk.tags['act:test'], '1');
  assert.match(readFileSync(new URL('./service.ts', import.meta.url), 'utf8'), /new BoxCloud\(new CliMachines\([^)]*\), \{ test: liveTestTag\(process\.env\),/, 'the service builds its provider with the switch');
});
