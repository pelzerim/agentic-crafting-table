/** Whether the boxes this service makes carry the test tag (`act:test=1`) that `box-live sweep --terminate` removes: only
 * for a supervised in-app live run, which sets both variables. */
export function liveTestTag(env: Record<string, string | undefined>) { return env.ACT_BOX_LIVE === '1' && env.ACT_BOX_TEST_TAG === '1'; }
