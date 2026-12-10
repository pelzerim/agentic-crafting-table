import test from 'node:test';
import assert from 'node:assert/strict';
import { createResourcePluginRegistry } from '../../builtins.ts';
import { validationAgentProviderSetting } from './validation-agent.ts';

test('the validation agent setting is Claude by default, round-trips Codex and refuses another provider', () => {
  const registry = createResourcePluginRegistry();
  assert.equal(registry.pluginSettings()['github.rollout'].validationAgentProvider, 'claude');
  assert.equal(validationAgentProviderSetting(registry.pluginSettings()['github.rollout'].validationAgentProvider), 'claude');
  const saved = registry.pluginSettings({ 'github.rollout': { validationAgentProvider: 'codex' } });
  assert.doesNotThrow(() => registry.validatePluginSettings({ 'github.rollout': { validationAgentProvider: 'codex' } }));
  assert.equal(validationAgentProviderSetting(saved['github.rollout'].validationAgentProvider), 'codex');
  assert.throws(() => registry.validatePluginSettings({ 'github.rollout': { validationAgentProvider: 'gemini' } }), /settings are invalid/);
  assert.deepEqual([undefined, '', 'gemini', 5].map(validationAgentProviderSetting), ['claude', 'claude', 'claude', 'claude'], 'a value that is not a choice runs on Claude');
});
