import test from 'node:test';
import assert from 'node:assert/strict';
import { INSTANCE_PROFILE_DEFAULT, accountDefaults } from './account-defaults.ts';

test('the account defaults are the profile the command line uses, its region and the instance profile the quick setup makes', async () => {
  const calls: string[][] = [];
  const defaults = await accountDefaults({ AWS_PROFILE: 'person-profile' }, async (executable, argv) => { calls.push([executable, ...argv]); return 'xx-test-1\n'; });
  assert.deepEqual(defaults, { profile: 'person-profile', region: 'xx-test-1', instanceProfile: INSTANCE_PROFILE_DEFAULT });
  assert.deepEqual(calls, [['aws', 'configure', 'get', 'region', '--profile', 'person-profile']]);
});

test('without a profile in the environment the default profile is offered, and a region the command does not know is left empty', async () => {
  assert.deepEqual(await accountDefaults({}, async () => { throw new Error('the profile has no region'); }), { profile: 'default', region: '', instanceProfile: INSTANCE_PROFILE_DEFAULT });
  assert.deepEqual(await accountDefaults({ AWS_PROFILE: '--debug' }, async () => 'not a region'), { profile: 'default', region: '', instanceProfile: INSTANCE_PROFILE_DEFAULT });
});
