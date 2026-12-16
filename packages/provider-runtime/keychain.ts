import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { ONCALL_PROVIDER_NAME } from './checkly-oncall-name.ts';
export type KeychainProvider = 'linear' | 'slack' | 'checkly-oncall';
const PROVIDER_NAMES: Record<KeychainProvider, string> = { linear: 'Linear', slack: 'Slack', 'checkly-oncall': ONCALL_PROVIDER_NAME };
export type KeychainReader = (args: string[], signal: AbortSignal) => Promise<string>;
import { powerShell } from '../platform/shell.ts';
/** The OS credential store: macOS Keychain, on Linux the Secret Service keyring through libsecret's `secret-tool`, or Windows Credential Manager. */
export interface CredentialStore {
  name: string; place: string; tool: string; executable: string;
  readArguments(service: string): string[];
  storeCommand(service: string, label: string): string;
  concealedPrompt(secret: string): string;
  /** How the app keeps a value of its own here: the arguments, and the standard input that carries the value so it is never
   * an argument. Absent where no command takes the value that way. */
  writeCommand?(service: string, value: string): { arguments: string[]; input: string };
  deleteArguments?(service: string): string[];
}
const macKeychain: CredentialStore = {
  name: 'macOS Keychain', place: 'your Keychain', tool: 'Keychain Access', executable: '/usr/bin/security',
  readArguments: service => ['find-generic-password', '-s', service, '-a', 'default', '-w'],
  storeCommand: service => `security add-generic-password -U -s ${service} -a default -w`,
  concealedPrompt: secret => `Keep -w last and paste the ${secret} at the prompt; the input is hidden.`,
  // `security -i` reads its commands from standard input; -X takes the value as hexadecimal, so no quoting can change it.
  writeCommand: (service, value) => ({ arguments: ['-i'], input: `add-generic-password -U -s ${service} -a default -X ${Buffer.from(value).toString('hex')}\n` }),
  deleteArguments: service => ['delete-generic-password', '-s', service, '-a', 'default'],
};
const linuxKeyring: CredentialStore = {
  name: 'Linux keyring', place: 'your keyring', tool: 'secret-tool', executable: '/usr/bin/secret-tool',
  readArguments: service => ['lookup', 'service', service, 'account', 'default'],
  storeCommand: (service, label) => `secret-tool store --label '${label}' service ${service} account default`,
  concealedPrompt: secret => `Paste the ${secret} at the Password prompt; the input is hidden.`,
  writeCommand: (service, value) => ({ arguments: ['store', '--label', service, 'service', service, 'account', 'default'], input: value }),
  deleteArguments: service => ['clear', 'service', service, 'account', 'default'],
};
/** Windows ships no command that prints a stored secret, so PowerShell calls `CredRead` directly. `cmdkey` stores text as UTF-16. */
const credentialReadScript = (service: string) => `$ErrorActionPreference = 'Stop'
Add-Type -Namespace Act -Name Credentials -MemberDefinition @'
[DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)] public static extern bool CredReadW(string target, int type, int flags, out IntPtr credential);
[DllImport("advapi32.dll")] public static extern void CredFree(IntPtr credential);
'@
$credential = [IntPtr]::Zero
if (-not [Act.Credentials]::CredReadW('${service}', 1, 0, [ref]$credential)) { exit 1 }
$is64 = [IntPtr]::Size -eq 8
$size = [Runtime.InteropServices.Marshal]::ReadInt32($credential, $(if ($is64) { 32 } else { 24 }))
$blob = [Runtime.InteropServices.Marshal]::ReadIntPtr($credential, $(if ($is64) { 40 } else { 28 }))
[Console]::Out.Write([Runtime.InteropServices.Marshal]::PtrToStringUni($blob, $size / 2))
[Act.Credentials]::CredFree($credential)`;
const windowsCredentials: CredentialStore = {
  name: 'Windows Credential Manager', place: 'Windows Credential Manager', tool: 'Credential Manager', executable: powerShell(),
  readArguments: service => ['-NoProfile', '-NonInteractive', '-Command', credentialReadScript(service)],
  storeCommand: service => `cmdkey /generic:${service} /user:default /pass`,
  concealedPrompt: secret => `Paste the ${secret} at the password prompt; the input is hidden.`,
};
export function credentialStore(platform: string = process.platform): CredentialStore {
  if (platform === 'win32') return windowsCredentials;
  return platform === 'linux' ? linuxKeyring : macKeychain;
}
export const credentialService = (provider: KeychainProvider) => `dev.agentcraftingtable.${provider}`;
/** Where the app keeps the value of one secret it holds (SECRET-01). */
export const secretCredentialService = (secretId: string) => `dev.agentcraftingtable.secret.${secretId}`;

const nativeRead = (store: CredentialStore): KeychainReader => async (args, signal) => (await promisify(execFile)(store.executable, args, { signal, timeout: 10_000, maxBuffer: 8192, encoding: 'utf8' })).stdout;
/** Read a user-provisioned credential store item. No secret arguments, persistence,
 * credential prompts in the renderer, or fallback to another account. */
export function providerCredential(provider: KeychainProvider, read?: KeychainReader, store = credentialStore()) {
  if (!Object.hasOwn(PROVIDER_NAMES, provider)) throw new Error('Unsupported credential provider.');
  const reader = read ?? nativeRead(store);
  return async (signal: AbortSignal) => {
    signal.throwIfAborted();
    try {
      const token = (await reader(store.readArguments(credentialService(provider)), signal)).trim(); signal.throwIfAborted();
      if (!/^[A-Za-z0-9._~-]{10,4096}$/.test(token)) throw new Error(); return token;
    } catch { signal.throwIfAborted(); throw new Error(`${PROVIDER_NAMES[provider]} credentials are unavailable in ${store.name}. Complete the documented connection setup, then retry.`); }
  };
}
