import * as z from 'zod/v4';

/** Variables the app, the supervisor or the agent CLIs set or read for their own operation; a secret never replaces one. */
const RESERVED_SECRET_NAMES = new Set(['PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'PWD', 'OLDPWD', 'TMPDIR', 'TERM', 'COLORTERM', 'LANG', 'LANGUAGE',
  'NODE_OPTIONS', 'NODE_PATH', 'ELECTRON_RUN_AS_NODE', 'NO_COLOR', 'FORCE_COLOR', 'CLICOLOR', 'CLICOLOR_FORCE',
  'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_FORCE_SYNC_OUTPUT', 'CODEX_HOME', 'OPENCODE_CONFIG', 'GEMINI_CLI_SYSTEM_DEFAULTS_PATH', 'GEMINI_SYSTEM_MD',
  // Variables that run a program, load code, change whom a tool trusts or where its traffic goes.
  'GIT_SSH_COMMAND', 'GIT_SSH', 'GIT_ASKPASS', 'GIT_EXEC_PATH', 'GIT_EXTERNAL_DIFF', 'SSH_ASKPASS', 'EDITOR', 'VISUAL', 'PAGER', 'GIT_PAGER', 'GIT_EDITOR',
  'BASH_ENV', 'ENV', 'ZDOTDIR', 'PROMPT_COMMAND', 'PYTHONSTARTUP', 'PYTHONPATH', 'PERL5OPT', 'PERL5LIB', 'RUBYOPT', 'RUBYLIB',
  'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'SSL_CERT_DIR',
  'ANTHROPIC_BASE_URL', 'OPENAI_BASE_URL', 'XDG_CONFIG_HOME']);
/** Prefixes of the same: the app's own `ACT_` variables, the locale, the dynamic loader's and git's configuration. */
const RESERVED_SECRET_PREFIXES = ['ACT_', 'LC_', 'DYLD_', 'LD_', 'GIT_CONFIG_'];
export const SECRET_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
/** The largest value a secret may have, in bytes. */
export const SECRET_VALUE_BYTES = 16 * 1024;

/** Why `name` cannot be a secret's name, or nothing when it can. */
export function secretNameRefusal(name: string): string | undefined {
  if (!SECRET_NAME_PATTERN.test(name)) return 'A secret’s name is an environment variable name: letters, digits and underscores, not starting with a digit, at most 128 characters.';
  const upper = name.toUpperCase();
  if (RESERVED_SECRET_NAMES.has(upper) || RESERVED_SECRET_PREFIXES.some(prefix => upper.startsWith(prefix))) return `${name} is used by the app or the agent CLIs themselves, so a secret cannot replace it.`;
  return undefined;
}
export const secretNameSchema = z.string().superRefine((name, context) => { const refusal = secretNameRefusal(name); if (refusal) context.addIssue({ code: 'custom', message: refusal }); });
/** A value an environment variable can hold: not empty, no NUL, at most `SECRET_VALUE_BYTES`. */
export const secretValueSchema = z.string().min(1).refine(value => !value.includes('\0') && new TextEncoder().encode(value).length <= SECRET_VALUE_BYTES, 'A secret’s value has no NUL character and is at most 16 KB.');
/** A session's secrets as the environment variables they become. */
export const secretEnvironmentSchema = z.record(secretNameSchema, secretValueSchema).refine(environment => Object.keys(environment).length <= 200, 'At most 200 secrets per session.');
export type SecretEnvironment = z.infer<typeof secretEnvironmentSchema>;

/** Settings → Secrets prefills these: a name and a suggested source the person can change. */
export const SECRET_PRESETS: readonly { label: string; name: string; source: { kind: 'keychain' } | { kind: 'command'; argv: string[] }; note: string }[] = [
  { label: 'Claude sign-in token', name: 'CLAUDE_CODE_OAUTH_TOKEN', source: { kind: 'keychain' }, note: 'Create a long-lived token with claude setup-token, then paste it here.' },
  { label: 'GitHub token', name: 'GH_TOKEN', source: { kind: 'command', argv: ['gh', 'auth', 'token'] }, note: 'Read from the GitHub CLI you are signed in to.' },
];
