import { connectWorkspace } from '../workspace-service/client.ts';
import { connectSupervisor } from './client.ts';
import { followedConversation, hookFields, localArtifactTitle } from './agent-hook-event.ts';
import { hookGoalSignal, runningBackgroundWork } from './goals.ts';

async function main() {
  const observedAt = Date.now();
  // With --supervisor the directory is the data folder of this machine's supervisor, which journals the event for a
  // workspace service on another machine; without it, the workspace service's data folder on this machine, followed by
  // the data folder of this machine's supervisor, which is told how the turn goes for a goal's loop.
  const toSupervisor = process.argv[2] === '--supervisor';
  const [directory, nodeId, processSessionId, launchedOn, supervisorDirectory] = process.argv.slice(toSupervisor ? 3 : 2);
  if (!directory || !nodeId || !processSessionId || !launchedOn) throw new Error('Missing hook binding');
  const nativeSessionId = followedConversation(directory, processSessionId) ?? launchedOn;
  const chunks: Buffer[] = []; let bytes = 0;
  for await (const chunk of process.stdin) { bytes += chunk.length; if (bytes > 1024 * 1024) return; chunks.push(chunk); }
  const event = JSON.parse(Buffer.concat(chunks).toString('utf8')), fields = hookFields(event, nativeSessionId);
  if (!fields) return;
  // The page's own <title> names an untitled artifact; its path never leaves this process.
  const { artifact, ...observed } = fields;
  const title = artifact && (artifact.title ?? (artifact.filePath ? localArtifactTitle(artifact.filePath) : undefined));
  const published = artifact && { url: artifact.url, ...(title ? { title } : {}) };
  const report = { nodeId, processSessionId, nativeSessionId, observedAt, ...observed, ...(published ? { artifact: published } : {}) };
  // A supervisor that journals the event reads the turn from it. This report runs beside the one to the workspace
  // service and keeps the process alive until it is done, also when that one fails.
  const turn = !toSupervisor && supervisorDirectory ? hookGoalSignal(observed) : undefined;
  const turnReported = turn ? connectSupervisor(supervisorDirectory).then(async supervisor => {
    const background = turn === 'turn-ended' ? runningBackgroundWork(observed) : [];
    try { await supervisor.call('goals.signal', { sessionId: processSessionId, signal: turn, conversationId: nativeSessionId, ...(background.length ? { background } : {}) }); } finally { supervisor.close(); }
  }).catch(() => {}) : undefined;
  const client = toSupervisor ? await connectSupervisor(directory) : await connectWorkspace(directory);
  try {
    type Reply = { context?: Record<string, unknown>; sessionTitle?: string };
    const result = toSupervisor ? await client.call<Reply>('hooks.report', { sessionId: processSessionId, event: report }) : await client.call<Reply>('agent.hook', report);
    // Claude takes a session title only from UserPromptSubmit; it names the conversation as `/rename` would.
    const sessionTitle = event.hook_event_name === 'UserPromptSubmit' && typeof result.sessionTitle === 'string' && result.sessionTitle ? result.sessionTitle : undefined;
    let additionalContext: string | undefined;
    if (result.context) {
      const { guide, guideRequestId, guideRequested, ...reference } = result.context;
      const instructions = guideRequested && guide && typeof guide === 'object' && 'prompt' in guide ? String(guide.prompt) : '';
      additionalContext = [instructions, `Agentic Crafting Table context offer. Read ${guideRequested ? 'the workbench guide above and ' : ''}this reference material and acknowledge its deliveryId with workspace_run action agent.context.ack.\n${JSON.stringify(reference)}`].filter(Boolean).join('\n\n');
    }
    if (additionalContext || sessionTitle) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: event.hook_event_name, ...(additionalContext ? { additionalContext } : {}), ...(sessionTitle ? { sessionTitle } : {}) } }));
  } finally { client.close(); await turnReported; }
}
// Hooks never block native work if the local table is temporarily unavailable.
const unsynchronized = () => { process.stderr.write('Agentic Crafting Table could not synchronize this hook.\n'); };
// Claude Code does not time out an asynchronous hook, so a stalled table must not leave this process behind.
setTimeout(() => { unsynchronized(); process.exit(0); }, 5_000).unref();
main().catch(unsynchronized);
