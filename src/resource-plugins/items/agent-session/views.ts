import { providerLabels } from '../../../agents/display-names.ts';
import { agentModelLabel } from '../../../agents/model-label.ts';
import { GOAL_PROVIDERS } from '../../../agents/goal-text.ts';
import type { AgentGoalView, AgentPromptStatus, ResourcePluginViews } from '../../types.ts';

export const agentViews: ResourcePluginViews = {
  identity: resource => String(resource.data.sessionId),
  mountDetail(container, resource, services) {
    let requestId: string | undefined, promptRequestId: string | undefined;
    const terminal = services.attachTerminal(String(resource.data.sessionId), container, {
      launchLabel: agentModelLabel(resource.data), observeLaunchLabel: services.observeData && (listener => services.observeData!(data => listener(agentModelLabel(data)))),
      agentMenu: true, ...(typeof resource.data.runsOn === 'string' ? { boxId: resource.data.runsOn, awaitingBox: Boolean(resource.data.awaitingBox),
        observeAwaitingBox: services.observeData && (listener => services.observeData!(data => listener(Boolean(data.awaitingBox)))) } : {}), agentProvider: String(resource.data.provider), nativePaste: resource.data.provider === 'codex', selectionCut: resource.data.provider === 'claude' ? 'end-included' : 'end-excluded', agentName: providerLabels[String(resource.data.provider)],
      prompt: ['claude', 'codex'].includes(String(resource.data.provider)) ? async operation => {
        if (operation === 'queue') promptRequestId ??= crypto.randomUUID();
        const status = await services.runAction('agent.context.inject', { operation, sessionId: String(resource.data.sessionId), ...(operation === 'queue' ? { requestId: promptRequestId! } : {}) }) as unknown as AgentPromptStatus;
        if (operation === 'queue') promptRequestId = undefined;
        return status;
      } : undefined,
      goal: GOAL_PROVIDERS.includes(String(resource.data.provider)) ? {
        read: async () => {
          const goal = await services.runAction('agent.goal', { operation: 'status' }) as unknown as AgentGoalView | { state: 'none' };
          return goal.state === 'none' ? undefined : goal;
        },
        set: input => services.runAction('agent.goal', { operation: 'set', text: input.text, check: input.check, limits: { ...input.limits } }),
        confirm: () => services.runAction('agent.goal', { operation: 'confirm' }),
        resume: () => services.runAction('agent.goal', { operation: 'resume' }),
        stop: () => services.runAction('agent.goal', { operation: 'stop' }),
      } : undefined,
      messages: GOAL_PROVIDERS.includes(String(resource.data.provider)) ? { run: input => services.runAction('agent.messages', input) } : undefined,
      // A box agent's subagent transcripts are on its box (AGENT-HANDOFF-01).
      subagents: resource.data.provider === 'claude' && !resource.data.runsOn ? { run: input => services.runAction('agent.subagents', input) } : undefined,
      resume: async () => {
        requestId ??= crypto.randomUUID();
        try { await services.runAction('agent.resume', { requestId }); requestId = undefined; }
        catch (error) {
          if (['REVISION_CONFLICT', 'INVALID_REQUEST', 'LAUNCH_FAILED'].includes((error as { code: string }).code)) requestId = undefined;
          throw error;
        }
      },
    });
    return { update() {}, setActive: active => terminal.setActive?.(active), dispose() { terminal.dispose(); } };
  },
};
