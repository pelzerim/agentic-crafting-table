/** The agent provider a validation the table starts runs on (VALIDATION-AGENT): the rollout package's app-wide `validationAgentProvider`
 * setting. An agent already on the map is asked as it is, whatever its provider. */
export const VALIDATION_AGENT_PROVIDERS = ['claude', 'codex'] as const;
export type ValidationAgentProvider = typeof VALIDATION_AGENT_PROVIDERS[number];
export const VALIDATION_AGENT_PROVIDER_LABELS: Readonly<Record<ValidationAgentProvider, string>> = { claude: 'Claude', codex: 'Codex' };
/** The provider a saved setting names; Claude for anything that is not a choice. */
export const validationAgentProviderSetting = (value: unknown): ValidationAgentProvider => value === 'codex' ? 'codex' : 'claude';
