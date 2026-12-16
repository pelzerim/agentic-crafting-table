import type { ProviderSetupStep } from '../core/connections.ts';
import type { ConnectionAdapter } from './connections.ts';
import { credentialService, credentialStore, providerCredential } from './keychain.ts';
import type { CredentialStore } from './keychain.ts';
import { ONCALL_PROVIDER_NAME } from './checkly-oncall-name.ts';
import { OncallClient, oncallTransport } from './checkly-oncall.ts';
import type { OncallTransport } from './checkly-oncall.ts';

export function oncallSetupSteps(store: CredentialStore): ProviderSetupStep[] {
  return [
    { text: 'In Checkly, open User settings → API keys and create a user API key. Acting on alerts also needs the alerts:respond permission, and declaring an incident the response-incidents:create permission.',
      link: { text: 'User settings → API keys', url: 'https://app.checklyhq.com/settings/user/api-keys' } },
    { text: `Store it in ${store.place}. ${store.concealedPrompt('key')}`, command: store.storeCommand(credentialService('checkly-oncall'), `Agentic Crafting Table ${ONCALL_PROVIDER_NAME}`) },
    { text: `Click Connect ${ONCALL_PROVIDER_NAME} and choose the account. Add one connection per account.` },
    { text: 'On the map, add an On-call item for the account. Alerts and incidents appear next to it by the settings in Settings → Items.' },
  ];
}
export function oncallSetupHint(store: CredentialStore) {
  return oncallSetupSteps(store).map((step, index) => `${index + 1}. ${step.text}${step.command ? `\n${step.command}` : ''}`).join('\n\n');
}
/** Lists the accounts the stored key may use, by name (ONCALL-CONN-03). The key itself never leaves the transport. */
export function oncallConnection(credential = providerCredential('checkly-oncall'), transport: (key: string) => OncallTransport = key => oncallTransport(key, undefined), store = credentialStore()): ConnectionAdapter {
  return { id: 'checkly-oncall', name: ONCALL_PROVIDER_NAME, setupHint: oncallSetupHint(store), setupSteps: oncallSetupSteps(store), async accounts(signal) {
    const accounts = await new OncallClient(transport(await credential(signal))).accounts(signal); signal.throwIfAborted();
    return accounts.map(account => ({ id: account.id, label: account.name.slice(0, 200), available: true, active: true, credentialSource: store.name }));
  } };
}
