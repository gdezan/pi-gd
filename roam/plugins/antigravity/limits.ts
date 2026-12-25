// How long the plugin waits for agy. The tests run them faster.
const pace = Number(process.env.ANTIGRAVITY_TEST_PACE) || 1;
const seconds = (count: number) => (count * 1_000) / pace;

/** A request other than a prompt. */
export const REQUEST_MS = seconds(45);
/** agy ends an MCP call at 180 s, whatever it is told. */
export const PI_TOOL_MS = seconds(150);
/** No sign of life while nothing runs and nobody is asked, as T3 Code's `promptInactivityTimeout`. */
export const SILENT_MS = seconds(15 * 60);
/** The same after a message was added to a turn, which agy can lose (antigravity-cli issue 2794). */
export const SILENT_STEER_MS = seconds(120);
/** How long a running action may keep what agy does next out of the transcript. */
export const HOLD_MS = 1_000;
/** Actions this close together are one round. */
export const TOGETHER_MS = 60;
/** How long a question waits for its card, to stand under it. */
export const CARD_MS = 1_500;
