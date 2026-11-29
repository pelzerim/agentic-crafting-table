/** The variables a box setup agent's session gets so that the provider's command reaches the box's account and region:
 * its profile, its region (in both names the command reads) and no pager. The session protocol allows these and no other. */
export const SETUP_AGENT_VARIABLES = ['AWS_PROFILE', 'AWS_REGION', 'AWS_DEFAULT_REGION', 'AWS_PAGER'] as const;
export type SetupAgentVariable = typeof SETUP_AGENT_VARIABLES[number];

/** The session variables of a box setup agent for the box's profile and region. */
export function setupAgentEnvironment(account: { profile: string; region: string }): Record<SetupAgentVariable, string> {
  return { AWS_PROFILE: account.profile, AWS_REGION: account.region, AWS_DEFAULT_REGION: account.region, AWS_PAGER: '' };
}

/** Where the provider's command reads its profiles: the only provider variables of the person's environment a box setup agent keeps. */
export const PROVIDER_FILE_VARIABLES = ['AWS_CONFIG_FILE', 'AWS_SHARED_CREDENTIALS_FILE'] as const;
/** The environment without the provider's variables (credentials, role, endpoints, another profile or region), except where its
 * profiles are: a box setup agent's session then gets its profile and region from its bindings alone, as the app's own provider
 * calls do. */
export function withoutProviderVariables(environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(environment).filter(([name]) => !name.startsWith('AWS_') || (PROVIDER_FILE_VARIABLES as readonly string[]).includes(name)));
}
