import test from 'node:test';
import assert from 'node:assert/strict';
import { SECRET_PRESETS, secretEnvironmentSchema, secretNameRefusal } from './secret-names.ts';

test('every preset is a name a secret may have, with a source the person reviews before it runs', () => {
  for (const preset of SECRET_PRESETS) assert.equal(secretNameRefusal(preset.name), undefined, preset.name);
  assert.deepEqual(SECRET_PRESETS.map(preset => preset.label), ['Claude sign-in token', 'GitHub token']);
});

test('a session’s secret environment refuses reserved names, NUL characters and oversized values', () => {
  assert.equal(secretEnvironmentSchema.safeParse({ DEPLOY_TOKEN: 'value' }).success, true);
  assert.equal(secretEnvironmentSchema.safeParse({ PATH: '/tmp' }).success, false);
  assert.equal(secretEnvironmentSchema.safeParse({ ACT_SESSION_ID: 'x' }).success, false);
  assert.equal(secretEnvironmentSchema.safeParse({ DEPLOY_TOKEN: 'a\0b' }).success, false);
  assert.equal(secretEnvironmentSchema.safeParse({ DEPLOY_TOKEN: 'x'.repeat(16 * 1024 + 1) }).success, false);
  assert.equal(secretEnvironmentSchema.safeParse({ DEPLOY_TOKEN: '' }).success, false);
});

test('names that run code, redirect trust or reroute traffic are refused, in either case', () => {
  for (const name of ['GIT_SSH_COMMAND', 'GIT_ASKPASS', 'GIT_EXEC_PATH', 'GIT_CONFIG_GLOBAL', 'GIT_CONFIG_COUNT', 'SSH_ASKPASS', 'EDITOR', 'VISUAL', 'PAGER', 'GIT_PAGER',
    'BASH_ENV', 'ENV', 'ZDOTDIR', 'PROMPT_COMMAND', 'PYTHONSTARTUP', 'PYTHONPATH', 'PERL5OPT', 'RUBYOPT', 'HTTP_PROXY', 'https_proxy', 'ALL_PROXY', 'no_proxy',
    'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'ANTHROPIC_BASE_URL', 'OPENAI_BASE_URL', 'XDG_CONFIG_HOME'])
    assert.match(secretNameRefusal(name) ?? '', /used by the app/, name);
});

test('git’s external diff program cannot be a secret either', () => {
  assert.match(secretNameRefusal('GIT_EXTERNAL_DIFF') ?? '', /used by the app/);
});
