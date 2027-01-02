import type { Context } from "@earendil-works/pi-roam/v1";
import { type HookApi, LiveDoc } from "@earendil-works/pi-roam/v1/worker";
import type { AudioCache } from "./audio-cache.ts";
import type { AudioClipRef, Settings } from "./contract.ts";

const DAY = 24 * 60 * 60 * 1000;
const INSTRUCTIONS = `Work toward the user's requested outcome. Check the result against their constraints. If an attempt fails, use the evidence to try a different approach. Continue while useful work remains and you can proceed safely. Respect approval requirements, stop requests and user updates. Finish as soon as the task is complete. If blocked, state what is needed. The deadline is a limit, not a target.`;

async function persistentRequest(payload: unknown, api: HookApi, context: Context) {
	const body = payload as { reasoning?: Record<string, unknown>; input: unknown[] };
	const first = (await api.snapshot(LiveDoc, api.conversationId, context))?.run?.first;
	const started = first === undefined ? undefined : (await api.entry(first, context))?.model?.[0]?.timestamp;
	const now = api.now();
	const deadline = (started ?? (await api.memo("gdezan.codex.start", now, context))) + DAY;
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

type Item = { type?: string; call_id?: string; output?: string | unknown[] };
export type Clips = Map<string, AudioClipRef[]>;
export async function projectAudio(input: Item[], clips: Clips, cache: AudioCache, budget = 50_000_000) {
	let audioClips = 0,
		omitted = 0;
	const items = input.slice();
	for (let i = items.length - 1; i >= 0; i--) {
		const item = items[i]!;
		if (!item.call_id || !(item.type === "function_call_output" || item.type === "custom_tool_call_output")) continue;
		const refs = clips.get(item.call_id);
		if (!refs?.length) continue;
		const output = Array.isArray(item.output) ? [...item.output] : [{ type: "input_text", text: item.output ?? "" }];
		let missing = 0;
		for (const ref of refs) {
			const length = 4 * Math.ceil(ref.bytes / 3) + ref.mimeType.length + 13;
			const url = length <= budget ? await cache.readDataUrl(ref) : undefined;
			if (!url || url.length > budget) {
				missing++;
				continue;
			}
			budget -= url.length;
			output.push({ type: "input_audio", audio_url: url });
			audioClips++;
		}
		if (missing)
			output.push({
				type: "input_text",
				text: `${missing} audio clip(s) unavailable (cache or request size limit).`,
			});
		omitted += missing;
		items[i] = { ...item, output };
	}
	return { items, audioClips, omitted };
}
function supportsVerbosity(modelId: string) {
	if (modelId.includes("-codex") || modelId.endsWith("-chat-latest")) return false;
	return /^gpt-(?:[56](?:\.\d+)?|reserve|daybreak)(?:-|$)/.test(modelId);
}
export async function rewrite(
	payload: unknown,
	options: {
		modelId: string;
		speed: Settings["defaultSpeed"];
		verbosity: Settings["defaultVerbosity"];
		persistent: boolean;
		clips?: Clips;
		cache: AudioCache;
	},
	api: HookApi,
	ctx: Context,
) {
	const { speed, persistent, clips, cache } = options;
	const verbosity = supportsVerbosity(options.modelId) ? options.verbosity : "default";
	const body = {
		...(payload as {
			input: Item[];
			text?: Record<string, unknown>;
			service_tier?: string;
			reasoning?: { effort?: string };
		}),
	};
	if (speed !== "default") body.service_tier = speed;
	if (verbosity !== "default") body.text = { ...body.text, verbosity };
	const audio = clips?.size && Array.isArray(body.input) ? await projectAudio(body.input, clips, cache) : undefined;
	if (audio) body.input = audio.items;
	const request = persistent ? await persistentRequest(body, api, ctx) : undefined;
	return {
		payload: request?.payload ?? body,
		summary: {
			speed,
			verbosity,
			effort: request?.payload.reasoning.effort ?? body.reasoning?.effort ?? null,
			deadline: request?.deadline ?? null,
			audioClips: audio?.audioClips ?? 0,
			omitted: audio?.omitted ?? 0,
		},
	};
}
