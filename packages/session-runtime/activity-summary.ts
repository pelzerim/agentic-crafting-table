import { redactSecrets } from './redact.ts';
import { probeClaude } from './claude.ts';
import { sessionPath } from '../platform/shell.ts';
import type { ActivitySummaryClient } from '../../src/agents/activity-summary.ts';

export { redactSecrets };

/** Redacted before bounding the dispatched evidence to its latest 6,000 characters. */
export const summaryEvidence = (output: string): string => redactSecrets(output).slice(-6000).trim();

/** One tool-free helper turn, isolated from project settings and conversations.
 * The installed CLI handles the user's existing authentication. */
export function nativeSummaryClient(cwd: string): ActivitySummaryClient {
  return { async complete(request, signal) {
    signal.throwIfAborted();
    if (process.env.ACT_TEST_DATA_DIR && !process.env.ACT_SUMMARY_FIXTURE_LOG) throw new Error('AI helpers are disabled in desktop tests without an explicit fixture.');
    const installed = await probeClaude(), { query } = await import('@anthropic-ai/claude-agent-sdk');
    signal.throwIfAborted();
    const path = await sessionPath();
    signal.throwIfAborted();
    const abortController = new AbortController(), abort = () => abortController.abort();
    signal.addEventListener('abort', abort, { once: true });
    let run: ReturnType<typeof query> | undefined;
    try {
      run = query({ prompt: request.messages[0].content, options: {
      cwd, pathToClaudeCodeExecutable: installed.executable, abortController,
      model: request.model, systemPrompt: request.system, thinking: request.thinking,
      tools: [], mcpServers: {}, strictMcpConfig: true, settingSources: [],
      persistSession: false, maxTurns: 1, maxBudgetUsd: request.budgetUsd ?? .02, verbatimPrompts: true,
      settings: { disableAllHooks: true, disableRemoteControl: true, autoMemoryEnabled: false, disableClaudeAiConnectors: true },
      env: { ...process.env, PATH: path, CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(request.max_tokens), CLAUDE_CODE_MAX_RETRIES: '0' },
      stderr: () => {},
      } });
      for await (const message of run) if (message.type === 'result') {
        if (message.subtype === 'success' && !message.is_error && message.result.length <= (request.resultLimit ?? 256)) return message.result;
        const why = message.subtype !== 'success' ? message.subtype : message.is_error ? message.result.slice(0, 200) : `${message.result.length} characters, more than ${request.resultLimit ?? 256}`;
        throw new Error(`Claude activity summary was unavailable: ${why}`);
      }
      throw new Error('Claude activity summary returned no result');
    } finally { signal.removeEventListener('abort', abort); run?.close(); }
  } };
}
