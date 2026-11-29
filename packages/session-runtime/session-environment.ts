import { isShadowedPath, sessionPath } from '../platform/shell.ts';
import { terminalLocale } from './terminal-locale.ts';

/** The environment a session's processes and the commands run for it start from: the person's login PATH and locale,
 * without the app's own variables or ones that would change how the terminal or the app's tools behave. */
export async function sessionEnvironment() {
  const environment = terminalLocale({ ...process.env, PATH: await sessionPath() });
  for (const key of Object.keys(environment)) if (key.startsWith('ACT_') || ['ELECTRON_RUN_AS_NODE', 'NO_COLOR', 'FORCE_COLOR', 'CLICOLOR', 'CLICOLOR_FORCE'].includes(key) || isShadowedPath(key)) delete environment[key];
  return environment;
}
