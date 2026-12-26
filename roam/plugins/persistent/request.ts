import type { Context } from "@earendil-works/pi-roam/v1";
import { type HookApi, LiveDoc } from "@earendil-works/pi-roam/v1/worker";

const DAY = 24 * 60 * 60 * 1000;
const INSTRUCTIONS = `Work toward the user's requested outcome. Check the result against their constraints. If an attempt fails, use the evidence to try a different approach. Continue while useful work remains and you can proceed safely. Respect approval requirements, stop requests and user updates. Finish as soon as the task is complete. If blocked, state what is needed. The deadline is a limit, not a target.`;

export async function persistentRequest(payload: unknown, api: HookApi, context: Context) {
	const body = payload as { reasoning?: Record<string, unknown>; input: unknown[] };
	const first = (await api.snapshot(LiveDoc, api.conversationId, context))?.run?.first;
	const started = first === undefined ? undefined : (await api.entry(first, context))?.model?.[0]?.timestamp;
	const now = api.now();
	const deadline = (started ?? (await api.memo("gdezan.persistent.start", now, context))) + DAY;
	if (now >= deadline) throw new Error("The Persistent reasoning deadline has passed. Start a new turn to continue.");
	const expires = new Date(deadline).toISOString();
	const message = `<persistent_mode>\n${INSTRUCTIONS}\nTask deadline: ${expires}. Current time: ${new Date(now).toISOString()}.\n</persistent_mode>`;
	// Codex encodes Persistent as disabled on the ChatGPT route. This is not reasoning.effort=none.
	return {
		deadline: expires,
		payload: {
			...body,
			reasoning: { ...body.reasoning, effort: "disabled" },
			input: [...body.input, { role: "developer", content: [{ type: "input_text", text: message }] }],
		},
	};
}
