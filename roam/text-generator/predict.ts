// The next prompt as the session's own model predicts it: the run's last request once more, with its answer and the
// instruction after it, so the provider's prompt cache serves the whole conversation. Also what is kept of one, and
// the log line each answer gets.
import { PluginError, type SessionId } from "@earendil-works/pi-roam/v1";
import {
	type AssistantMessage,
	defineDoc,
	type Message,
	type ModelRef,
	type Models,
	type ModelThinkingLevel,
} from "@earendil-works/pi-roam/v1/worker";
import { textGeneratorPlugin } from "./plugin.ts";
import { SUGGESTION_INSTRUCTION } from "./prompts.ts";

/** A conversation's last request and its answer, as the session made them. */
export type Answered = {
	readonly models: Models;
	readonly model: ModelRef;
	readonly thinkingLevel: ModelThinkingLevel;
	readonly messages: readonly Message[];
	readonly answer: AssistantMessage;
	/** The conversation's provider session ID; `undefined` when it has none. */
	readonly cacheKey: string | undefined;
};

/** The last suggestion of a conversation, so it outlives the session's worker. */
export const StoredSuggestion = defineDoc<{ last: { answer: number; text: string } | null }>({
	kind: textGeneratorPlugin.id("suggestion"),
	version: 1,
	scope: "conversation",
	history: "latest",
	fork: "initial",
	initial: () => ({ last: null }),
	checkpointWhen: () => true,
});

export async function predict(run: Answered, signal: AbortSignal | undefined): Promise<AssistantMessage> {
	const model = run.models.getModel(run.model.provider, run.model.modelId);
	if (model === undefined)
		throw new PluginError(
			textGeneratorPlugin.id("not-offered"),
			`text-generator: ${run.model.modelId} is not offered here`,
		);
	const { cacheKey, thinkingLevel } = run;
	const instruction = { role: "user" as const, content: SUGGESTION_INSTRUCTION, timestamp: Date.now() };
	return run.models.completeSimple(
		model,
		{ messages: [...run.messages, run.answer, instruction] },
		{
			...(signal === undefined ? {} : { signal }),
			// The session's level: another one would not read the cache its requests wrote.
			...(thinkingLevel === "off" ? {} : { reasoning: thinkingLevel }),
			// A session ID of its own leaves the session's provider state (a thread, a socket's continuation) as it is,
			// while the cache key stays the session's.
			...(cacheKey === undefined
				? {}
				: {
						sessionId: `${cacheKey}-suggest`,
						onPayload: (payload: unknown) => keyedBy(payload, cacheKey),
					}),
		},
	);
}

function keyedBy(payload: unknown, cacheKey: string): object | undefined {
	if (typeof payload !== "object" || payload === null || !("prompt_cache_key" in payload)) return undefined;
	return payload.prompt_cache_key === undefined ? undefined : { ...payload, prompt_cache_key: cacheKey };
}

/** What a suggestion's request took, for its log line. */
export function spent({ model, usage }: AssistantMessage, ms: number): string {
	return `${model}, ${(ms / 1000).toFixed(1)} s, ${usage.input} input, ${usage.cacheRead} cache read, ${usage.cacheWrite} cache write, ${usage.output} output tokens, $${usage.cost.total.toFixed(4)}`;
}

/** One line in the server's log for each answer of a main conversation. It never holds what was said. */
export function logOutcome(session: SessionId, entry: number | undefined, outcome: string): void {
	const answer = entry === undefined ? "" : `, answer ${entry}`;
	console.log(`${new Date().toISOString()} text-generator: session ${session}${answer}: ${outcome}`);
}
