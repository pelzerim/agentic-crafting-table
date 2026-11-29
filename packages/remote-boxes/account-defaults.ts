import { join } from 'node:path';
import { checkConfiguration, runCli } from './cli-machines.ts';
import type { CliRun } from './cli-machines.ts';

/** The instance profile the provider's quick setup of remote sessions makes in an account. */
export const INSTANCE_PROFILE_DEFAULT = 'AmazonSSMRoleForInstancesQuickSetup';
export interface AccountDefaults { profile: string; region: string; instanceProfile: string }

/** An environment whose command line configuration is the given folder, so nothing of the person's own is read. */
export const commandConfigurationIn = (directory: string) => ({ AWS_PROFILE: '', AWS_CONFIG_FILE: join(directory, 'config'), AWS_SHARED_CREDENTIALS_FILE: join(directory, 'credentials') });

const usable = (profile: string, region: string) => { try { checkConfiguration({ profile, region }); return true; } catch { return false; } };

/** What the account fields offer before the person saved any: the profile the `aws` command uses on this computer, the
 * region that profile is configured with (empty when it has none) and the quick setup's instance profile. Reads the
 * command's local configuration only; nothing is asked of the provider. */
export async function accountDefaults(env: NodeJS.ProcessEnv, run: CliRun = runCli): Promise<AccountDefaults> {
  const named = env.AWS_PROFILE?.trim() ?? '', profile = named && usable(named, 'xx-example-1') ? named : 'default';
  const region = (await run('aws', ['configure', 'get', 'region', '--profile', profile], 5000).catch(() => '')).trim();
  return { profile, region: usable(profile, region) ? region : '', instanceProfile: INSTANCE_PROFILE_DEFAULT };
}
