/** Who is interrupting an agent or typing into it: a coffee (AGENT-COFFEE-01) or a moved subagent's note (AGENT-HANDOFF-01). */
export type InterruptOwner = 'coffee' | 'handoff';
export const BEING_TOLD_NOTICE = 'Claude is being told something else; try again in a moment.';

/** One holder per agent node at a time, shared by `agent.hurry` and the hand-off, so an Escape or a typed line of one
 * never lands in the middle of the other's. */
export class AgentInterrupts {
  private holders = new Map<string, InterruptOwner>();
  /** Takes the node for `owner`; undefined when taken, otherwise who holds it. */
  take(nodeId: string, owner: InterruptOwner): InterruptOwner | undefined {
    const holder = this.holders.get(nodeId);
    if (holder) return holder;
    this.holders.set(nodeId, owner);
    return undefined;
  }
  held(nodeId: string) { return this.holders.has(nodeId); }
  release(nodeId: string, owner: InterruptOwner) { if (this.holders.get(nodeId) === owner) this.holders.delete(nodeId); }
}
