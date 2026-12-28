import { editor, obj, plugin, str } from "@earendil-works/pi-roam/v1";
import { type ModelId, ModelProvider, type ProviderTypeId } from "@earendil-works/pi-roam/v1/providers";

export const testLimitedPlugin = plugin("gdezan.test-limited");

export const LimitedProvider = testLimitedPlugin.thing("provider", {
	implements: ModelProvider,
	version: 1,
	make: { atLeast: editor, for: "people" },
	ticks: {},
	input: obj({ type: str(), token: str() }),
});

/** The pi-ai provider id of its models; `type` says whose usage it reads. */
export const LIMITED_PROVIDER = "test-limited" as ProviderTypeId;

/**
 * What the model does at a message marked with `scripted(step)`: runs `code` as a codemode script, fails at a limit
 * that resets `resetsIn` ms later, or fails with the words `fail`.
 */
export type Step = { readonly code: string } | { readonly resetsIn: number } | { readonly fail: string };

/** A mark for a message's text. In a conversation with one, a message without answers "Noted.". */
export const scripted = (step: Step) => `[[limited:${encodeURIComponent(JSON.stringify(step))}]]`;

/** What every request of a conversation with no mark answers: a spent allowance, with the wait until it resets. */
export const LIMIT_WORDS = "429 rate_limit_error: You've hit your usage limit for Claude. Try again in 1h 42m.";

export const LIMITED_MODELS = [
	{ id: "claude-sonnet-4-6" as ModelId, name: "Claude Sonnet 4.6" },
	{ id: "claude-haiku-4-5" as ModelId, name: "Claude Haiku 4.5" },
].map(({ id, name }) => ({
	id,
	name,
	api: "faux",
	provider: LIMITED_PROVIDER,
	baseUrl: "http://localhost:0",
	reasoning: true,
	input: ["text", "image"],
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	contextWindow: 200_000,
	maxTokens: 16_384,
}));

export type LimitedRequest = { readonly at: number; readonly model: string; readonly said: string };

/** Every request its models got in this process. The worker's code is another copy of this file, so it is global. */
export const requests = (): LimitedRequest[] => {
	const shared = globalThis as { limitedRequests?: LimitedRequest[] };
	shared.limitedRequests ??= [];
	return shared.limitedRequests;
};
