import { useState } from 'react';
import type { KeyboardEvent } from 'react';
import type { AgentGoalInput, AgentGoalView } from '../../../src/resource-plugins/types.ts';
import { GOAL_HOURS_INPUT, goalHoursText, goalStatusText } from '../../../src/agents/goal-text.ts';
import { shownArguments } from '../../../src/agents/command-text.ts';

export const isGoalRunning = (goal: AgentGoalView | undefined) => goal?.state === 'proposed' || goal?.state === 'running' || goal?.state === 'paused';

export function GoalStatus({ goal, onBox }: { goal: AgentGoalView; onBox?: boolean }) {
  return <div className="terminal-goal-status" role="status" data-state={goal.state} title={goal.text}>{goalStatusText(goal, { onBox })}</div>;
}

/** Gives the agent a goal, or shows and stops the one it has. */
export function GoalForm({ goal, busy, onBox, start, confirm, resume, stop, cancel }: { goal?: AgentGoalView; busy: boolean; onBox?: boolean; start(input: AgentGoalInput): void; confirm(): void; resume(): void; stop(): void; cancel(): void }) {
  const [text, setText] = useState(''), [check, setCheck] = useState(''), [iterations, setIterations] = useState('30'), [hours, setHours] = useState('12'), [repeats, setRepeats] = useState('3');
  const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancel(); } };
  if (goal?.state === 'proposed') return <div className="terminal-goal-form" role="group" aria-label="Proposed goal" data-owns-escape onKeyDown={escape}>
    <p><b>The agent proposes this goal</b> {goal.text}</p>
    <p>Its check runs as you, without asking, each time the agent’s turn ends:</p>
    <p className="terminal-goal-argv">{shownArguments(goal.check).map((token, index) => <code key={index}>{token}</code>)}</p>
    <p>At most {goal.limits.iterations} instructions, {goal.limits.hours} hours, {goal.limits.repeats} turns in a row without progress.</p>
    <div className="terminal-goal-actions"><button type="button" onClick={cancel}>Close</button><button type="button" disabled={busy} onClick={stop}>Decline</button><button type="button" disabled={busy} onClick={confirm}>Accept goal</button></div>
  </div>;
  if (isGoalRunning(goal)) return <div className="terminal-goal-form" role="group" aria-label="Goal" data-owns-escape onKeyDown={escape}>
    <p><b>Goal</b> {goal!.text}</p>
    <p>Check: <code>{goal!.check.join(' ')}</code></p>
    <div className="terminal-goal-actions"><button type="button" onClick={cancel}>Close</button><button type="button" disabled={busy} onClick={stop}>Stop goal</button>
      {goal!.agentStopped && <button type="button" disabled={busy} onClick={resume}>Resume goal</button>}</div>
  </div>;
  const argv = check.split('\n').map(line => line.trim()).filter(Boolean);
  return <form className="terminal-goal-form" aria-label="Goal" data-owns-escape onKeyDown={escape}
    onSubmit={event => { event.preventDefault(); start({ text: text.trim(), check: argv, limits: { iterations: Number(iterations), hours: Number(hours), repeats: Number(repeats) } }); }}>
    <label>Goal<textarea required autoFocus rows={2} value={text} onChange={event => setText(event.target.value)} placeholder="All tests pass on this branch" /></label>
    <label>Check command<textarea required rows={2} value={check} onChange={event => setCheck(event.target.value)} placeholder={'npm\ntest'} />
      <small>One argument per line. It runs without a shell in the session’s folder each time the agent’s turn ends; exit 0 means the goal is met.</small></label>
    {onBox && <small>On a box the agent runs without permission prompts, so a goal it sets itself starts at once, without a proposal for you.</small>}
    <div className="terminal-goal-limits">
      <label>Instructions<input type="number" required min={1} max={1000} value={iterations} onChange={event => setIterations(event.target.value)} /></label>
      <label>Hours<input type="number" required min={GOAL_HOURS_INPUT.min} max={GOAL_HOURS_INPUT.max} step={GOAL_HOURS_INPUT.step} value={hours} onChange={event => setHours(event.target.value)} />
        {Number(hours) > 0 && <small>{goalHoursText(Number(hours))}</small>}</label>
      <label>Idle turns in a row<input type="number" required min={2} max={100} value={repeats} onChange={event => setRepeats(event.target.value)} />
        <small>A turn is idle when the agent used no tool and the check exited and printed as before.</small></label>
    </div>
    <div className="terminal-goal-actions"><button type="button" onClick={cancel}>Cancel</button><button type="submit" disabled={busy || !text.trim() || !argv.length}>Start goal</button></div>
  </form>;
}
