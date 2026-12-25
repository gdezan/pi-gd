// One short text from a model, outside the conversation, as the session's agents: with the model provider's own request
// code and its sign-in at that moment.
//
// The harness's `Models` offers only models the session's settings name, so any other model is defined by
// `SessionModels` and authorized on its provider directly. A provider with a connection configuration refuses that
// (`needs-model`): only the providers plugin holds the revision it asks for. Such a provider works through `Models`.
import {
	type Context,
	type Ctx,
	type Host,
	type KindName,
	type PiRoamPrincipal,
	PluginError,
	type SessionId,
	type TableItem,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { type ModelProvider, SessionModels } from "@earendil-works/pi-roam/v1/providers";
import {
	type Api,
	type AssistantMessage,
	type Model,
	type Models,
	mergeHeaders,
	normalizeContext,
	type SimpleStreamOptions,
} from "@earendil-works/pi-roam/v1/worker";
import type { InterfaceHeld } from "@earendil-works/pi-roam/v1/worker/harness";
import type { ModelProviderRequests } from "@earendil-works/pi-roam/v1/worker/providers";
import { NO_WRITER } from "./contract.worker.ts";
import { conversationOnly, offeredConversationOnly } from "./conversation-only.ts";
import { messages } from "./messages.ts";
import { textGeneratorPlugin } from "./plugin.ts";
import type { Ask } from "./prompts.ts";

/** The small models used while the settings name none, best first. */
export const PREFERRED_MODELS = ["claude-haiku-5-5", "gpt-6-luna"];

const NEEDS_MODEL = "pi.providers.needs-model";
/** Enough for a name or a one-line message. */
const MAX_TOKENS = 200;

type ProviderHeld = InterfaceHeld<typeof ModelProvider>;

export type WriterSource = {
	readonly host: Host<PiRoamPrincipal>;
	readonly session: SessionId;
	readonly providers: () => readonly ProviderHeld[];
	readonly code: () => ReadonlyMap<KindName, TableItem<ModelProviderRequests>>;
	/** The harness's models as its last request had them; none before the worker's first. */
	readonly models: () => Models | undefined;
};

/**
 * `ask` answered by `chosen`, or without one that may write (`conversation-only.ts`) by the first model of
 * `PREFERRED_MODELS` offered, else by `own`.
 */
export async function write(
	source: WriterSource,
	ask: Ask,
	chosen: ModelChoice | null,
	own: ModelChoice | null,
	context: Context,
): Promise<string> {
	const writes = async (choice: ModelChoice) => {
		const inUse = source.models()?.getModel(choice.provider, choice.model);
		if (inUse !== undefined) return !conversationOnly(inUse);
		return source.host.root(
			async (ctx) => !(await offeredConversationOnly(await sessionModels(source, ctx), choice, ctx)),
			context,
		);
	};
	const chosenWrites = chosen !== null && (await writes(chosen));
	const choices = chosenWrites ? [chosen] : await automatic(source, own, context);
	let passedOver = chosen !== null && !chosenWrites;
	let refused: unknown;
	for (const choice of choices) {
		try {
			if (!chosenWrites && !(await writes(choice))) {
				passedOver = true;
				continue;
			}
			return await writeWith(source, ask, choice, context);
		} catch (error) {
			if (!(error instanceof PluginError) || error.code !== NEEDS_MODEL) throw error;
			refused = error;
		}
	}
	if (refused !== undefined) throw refused;
	if (passedOver)
		throw new PluginError(NO_WRITER, "text-generator: only models that hold conversations are left to write with", {
			message: messages.message("noWriter"),
		});
	throw new PluginError(textGeneratorPlugin.id("no-model"), "text-generator: no model to write with");
}

const sessionModels = (source: WriterSource, ctx: Ctx<PiRoamPrincipal>) =>
	ctx.get(SessionModels, { workspace: source.session, agents: "own" });

async function automatic(source: WriterSource, own: ModelChoice | null, context: Context): Promise<ModelChoice[]> {
	const rows = await source.host.root(async (ctx) => {
		const models = await sessionModels(source, ctx);
		await until(models.complete, (complete) => complete, ctx);
		return withTicks(models, "worker")!.list({}, ctx);
	}, context);
	const small = PREFERRED_MODELS.flatMap((id) =>
		rows.flatMap(({ provider, models }) =>
			models
				.filter(({ model }) => model === id)
				.map(({ model }): ModelChoice => ({ provider, model, thinking: "off" })),
		),
	);
	return own === null ? small : [...small, { ...own, thinking: "off" }];
}

async function writeWith(source: WriterSource, ask: Ask, choice: ModelChoice, context: Context): Promise<string> {
	const options: SimpleStreamOptions = {
		cacheRetention: "none",
		// OpenCode refuses a request without one. Apart from the conversation's own, whose cache and routing it would share.
		sessionId: `text-${source.session}`,
		...(choice.thinking === "off" ? { maxTokens: ask.tokens ?? MAX_TOKENS } : { reasoning: choice.thinking }),
		...(context.abortSignal === undefined ? {} : { signal: context.abortSignal }),
	};
	const messages = [{ role: "user" as const, content: ask.text, timestamp: Date.now() }];
	const inUse = source.models()?.getModel(choice.provider, choice.model);
	if (inUse !== undefined)
		return textOf(await source.models()!.completeSimple(inUse, { systemPrompt: ask.system, messages }, options));

	const held = source.providers().find(({ thing, granted }) => thing === choice.provider && granted.has("use"));
	const authorize = held?.ref.authorize;
	const requests = held === undefined ? undefined : source.code().get(held.kind)?.value;
	if (authorize === undefined || requests === undefined)
		throw new PluginError(
			textGeneratorPlugin.id("not-offered"),
			`text-generator: ${choice.model} is not offered here`,
		);
	const definition = await source.host.root(async (ctx) => {
		const models = await sessionModels(source, ctx);
		return withTicks(models, "worker")!.definition({ provider: choice.provider, model: choice.model }, ctx);
	}, context);
	// The providers plugin answers pi-ai's definition of a chat model its rows offer (`unknown` in its schema).
	const model = definition as Model<Api>;
	const { auth, env } = await authorize({}, context);
	const provider = await requests.load();
	const answer = await provider
		.streamSimple(
			{ ...model, provider: provider.id, baseUrl: auth.baseUrl ?? model.baseUrl },
			normalizeContext({ systemPrompt: ask.system, messages }),
			{
				...options,
				headers: mergeHeaders(model.headers, auth.headers),
				...(auth.apiKey === undefined ? {} : { apiKey: auth.apiKey }),
				...(env === undefined ? {} : { env }),
			},
		)
		.result();
	return textOf(answer);
}

/** The answer's text; a failed request throws without the provider's own words, which may quote a key. */
export function textOf(answer: AssistantMessage): string {
	if (answer.stopReason === "error" || answer.stopReason === "aborted")
		throw new PluginError(
			textGeneratorPlugin.id("request-failed"),
			`text-generator: ${answer.model} ended with ${answer.stopReason}`,
		);
	return answer.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("");
}
