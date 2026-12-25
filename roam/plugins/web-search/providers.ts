// Which of the session's models search, and one search through one of them: the provider's own web search tool, added
// to the request pi-ai builds and read back from the provider's stream events (pi-ai keeps none of them).
//
// Requests go the way `text-generator/model-writer.ts` sends them: the harness's `Models` offers only models the
// session's settings name, so any other model is defined by `SessionModels` and authorized on its provider directly.
import {
	type Context,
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
	type Message,
	type Model,
	type Models,
	mergeHeaders,
	normalizeContext,
	type SimpleStreamOptions,
	type Usage,
} from "@earendil-works/pi-roam/v1/worker";
import type { InterfaceHeld } from "@earendil-works/pi-roam/v1/worker/harness";
import type { ModelProviderRequests } from "@earendil-works/pi-roam/v1/worker/providers";
import {
	type CitationSpan,
	dedupeResults,
	matchesDomainFilter,
	pageKey,
	readOpenaiSnippet,
	toResultItem,
} from "./citations.ts";
import {
	isSearchCapableModel,
	type Recency,
	type SearchDepth,
	type SearchMode,
	type SearchResultItem,
	type Settings,
	type SupportedSearchApi,
} from "./contract.ts";
import { webSearchPlugin } from "./plugin.ts";

/** The small OpenAI models picked while the settings name none, best first. */
export const PREFERRED_OPENAI_MODELS = ["gpt-6-luna", "gpt-5.4-mini", "gpt-5-mini", "gpt-5", "gpt-4o-mini"];
export const PREFERRED_ANTHROPIC_MODELS = ["claude-haiku-5-5", "claude-haiku-4-5", "claude-sonnet-4-5"];

const OPENAI = { types: ["openai", "openai-codex"], preferred: PREFERRED_OPENAI_MODELS };
const ANTHROPIC = { types: ["anthropic"], preferred: PREFERRED_ANTHROPIC_MODELS };

const MAX_PAUSES = 3;
const ANTHROPIC_MAX_USES: Record<SearchDepth, number> = { low: 2, medium: 4, high: 8 };
/** Enough for the list of pages a search returns, small enough to stay fast. */
const SEARCH_TOKENS = { openai: 1200, anthropic: 1600 };
const ANSWER_TOKENS = 4096;

type ProviderHeld = InterfaceHeld<typeof ModelProvider>;

export type SearchSource = {
	readonly host: Host<PiRoamPrincipal>;
	readonly session: SessionId;
	readonly providers: () => readonly ProviderHeld[];
	readonly code: () => ReadonlyMap<KindName, TableItem<ModelProviderRequests>>;
	/** The harness's models as its last request had them; none before the worker's first. */
	readonly models: () => Models | undefined;
	/** The session's own model, if the caller knows it. */
	readonly currentModel?: () => ModelChoice | undefined;
	/** Answers the requests instead of a provider: tests call the options' `onPayload` and `onProviderStreamEvent`. */
	readonly executeStream?: (
		model: Model<Api>,
		request: { readonly systemPrompt: string; readonly messages: Message[] },
		options: SimpleStreamOptions,
	) => Promise<AssistantMessage>;
};

export type ResolvedSearchModel = {
	/** The model provider's thing. */
	readonly provider: ModelChoice["provider"];
	readonly model: ModelChoice["model"];
	readonly providerType: string;
	readonly api: SupportedSearchApi;
	readonly definition: Model<Api>;
};

export type SearchRequest = {
	readonly query: string;
	readonly mode: SearchMode;
	readonly depth: SearchDepth;
	readonly maxResults: number;
	readonly allowedDomains?: readonly string[];
	readonly blockedDomains?: readonly string[];
	readonly recency?: Recency;
};

export type ProviderSearchOutcome = {
	readonly results: SearchResultItem[];
	/** The model's text, which `annotations` index; only `answer` mode shows it. */
	readonly answer: string;
	readonly annotations: CitationSpan[];
};

/** The models to search with, in the order to try them. */
export async function resolveCandidates(
	source: SearchSource,
	settings: Settings,
	context: Context,
): Promise<ResolvedSearchModel[]> {
	return source.host.root(async (ctx) => {
		const session = await ctx.get(SessionModels, { workspace: source.session, agents: "own" });
		await until(session.complete, (complete) => complete, ctx);
		const models = withTicks(session, "worker")!;
		const rows = await models.list({}, ctx);

		type Choice = { readonly provider: ModelChoice["provider"]; readonly model: ModelChoice["model"] };
		const define = async ({ provider, model }: Choice): Promise<Model<Api> | undefined> => {
			// A chosen model that nothing here offers any more is refused; the next candidate takes its place.
			if (!rows.some((row) => row.provider === provider && row.models.some((offer) => offer.model === model)))
				return undefined;
			return (await models.definition({ provider, model }, ctx)) as Model<Api>;
		};
		const capable = ({ provider, model }: Choice, definition: Model<Api>): ResolvedSearchModel | undefined =>
			isSearchCapableModel(definition)
				? {
						provider,
						model,
						providerType: definition.provider,
						api: definition.api as SupportedSearchApi,
						definition,
					}
				: undefined;
		const chosen = async (choice: Choice | null | undefined) => {
			const definition = choice ? await define(choice) : undefined;
			return definition === undefined ? undefined : capable(choice!, definition);
		};
		const automatic = async ({ types, preferred }: typeof OPENAI) => {
			for (const id of preferred) {
				for (const { provider } of rows) {
					const found = await chosen({ provider, model: id as ModelChoice["model"] });
					if (found !== undefined && types.includes(found.providerType)) return found;
				}
			}
			for (const { provider, models: offers } of rows) {
				for (const { model } of offers) {
					const definition = await define({ provider, model });
					// A provider's models share its type, but a custom one may have another API.
					if (definition === undefined || !types.includes(definition.provider)) break;
					const found = capable({ provider, model }, definition);
					if (found !== undefined) return found;
				}
			}
			return undefined;
		};

		const current = settings.preferCurrentModel ? await chosen(source.currentModel?.()) : undefined;
		const primary = (await chosen(settings.pinnedModel)) ?? (await automatic(OPENAI));
		const family = (primary ?? current)?.providerType === "anthropic" ? OPENAI : ANTHROPIC;
		const fallback = (await chosen(settings.fallbackModel)) ?? (await automatic(family));

		const candidates = new Map<string, ResolvedSearchModel>();
		for (const candidate of [current, primary, fallback]) {
			if (candidate !== undefined) candidates.set(`${candidate.provider}::${candidate.model}`, candidate);
		}
		return [...candidates.values()];
	}, context);
}

/** A provider's error for the model and the transcript, which may quote a key. */
export function redact(message: string): string {
	return message
		.replace(/\b(bearer|basic)\s+[\w.~+/=-]+/gi, "$1 [redacted]")
		.replace(/\b(sk|sess|rt|ya29)[-_.][\w.-]{6,}/g, "[redacted]")
		.replace(/[\w+/=-]{32,}(\.[\w+/=-]+)*/g, "[redacted]")
		.replace(/\s+/g, " ")
		.slice(0, 300);
}

const failed = (message: string) => new PluginError(webSearchPlugin.id("search-failed"), `web-search: ${message}`);

/** What a dialect collects from one search, over as many requests as it takes. */
type Collected = {
	searched: boolean;
	/** Why the search tool itself failed, if it did. */
	toolError?: string;
	/** How an OpenAI search call that did not finish ended. */
	failedCall?: string;
	/** Pages the search tool returned. */
	readonly hits: SearchResultItem[];
	answer: string;
	readonly annotations: CitationSpan[];
};

// The parts of the providers' stream events that are read here.
type RawHit = { url?: unknown; title?: unknown; snippet?: unknown; text?: unknown; date?: unknown };
type Annotation = { type?: string; url?: unknown; title?: unknown; start_index?: unknown; end_index?: unknown };
type OutputContent = { type?: string; text?: unknown; annotations?: Annotation[] };
type OpenAIEvent = {
	type?: string;
	output_index?: number;
	content_index?: number;
	annotation?: Annotation;
	part?: OutputContent;
	item?: {
		type?: string;
		status?: string;
		content?: OutputContent[];
		results?: (RawHit & { published_date?: unknown })[];
		action?: { sources?: RawHit[] };
	};
};
type Citation = { url?: unknown; title?: unknown; cited_text?: unknown };
type Block = {
	type?: string;
	text?: string;
	citations?: Citation[] | null;
	content?: unknown;
	input?: unknown;
	thinking?: string;
	signature?: string;
};
type AnthropicEvent = {
	type?: string;
	index: number;
	content_block?: Block;
	delta?: {
		type?: string;
		text?: string;
		citation?: Citation;
		partial_json?: string;
		thinking?: string;
		signature?: string;
	};
};

type Dialect = {
	payload(payload: Record<string, unknown>): Record<string, unknown>;
	event(event: unknown): void;
	/** After a request ended: takes the answer in. */
	finish(message: AssistantMessage): void;
};

function openaiDialect(request: SearchRequest, codex: boolean, into: Collected): Dialect {
	const parts = new Map<string, { order: [number, number]; text: string; annotations: Map<string, CitationSpan> }>();
	const part = (output: number, content: number) => {
		const key = `${output}:${content}`;
		let found = parts.get(key);
		if (found === undefined) {
			found = { order: [output, content], text: "", annotations: new Map() };
			parts.set(key, found);
		}
		return found;
	};
	const cite = (target: ReturnType<typeof part>, annotation: Annotation | undefined) => {
		if (annotation?.type !== "url_citation" || typeof annotation.url !== "string") return;
		const { url, title, start_index: startIndex, end_index: endIndex } = annotation;
		target.annotations.set(`${url} ${startIndex} ${endIndex}`, {
			url,
			...(typeof title === "string" ? { title } : {}),
			...(typeof startIndex === "number" ? { startIndex } : {}),
			...(typeof endIndex === "number" ? { endIndex } : {}),
		});
	};
	const take = (target: ReturnType<typeof part>, content: OutputContent | undefined) => {
		if (content?.type !== "output_text") return;
		if (typeof content.text === "string") target.text = content.text;
		for (const annotation of content.annotations ?? []) cite(target, annotation);
	};
	const hit = (raw: RawHit & { published_date?: unknown }) => {
		const { snippet, published } = readOpenaiSnippet(raw.snippet ?? raw.text);
		const item = toResultItem({
			url: raw.url,
			title: raw.title,
			snippet,
			date: raw.date || raw.published_date || published,
		});
		if (item !== null) into.hits.push(item);
	};

	return {
		payload: (payload) => ({
			...payload,
			tools: [
				{
					type: "web_search",
					...(codex ? {} : { search_context_size: request.depth }),
					...(request.allowedDomains?.length ? { filters: { allowed_domains: request.allowedDomains } } : {}),
				},
			],
			include: codex
				? ["web_search_call.action.sources"]
				: ["web_search_call.results", "web_search_call.action.sources"],
			...(codex ? { tool_choice: "required" } : {}),
			store: false,
		}),
		event(raw) {
			const event = raw as OpenAIEvent;
			if (event.type === "response.output_item.done") {
				const item = event.item;
				if (item?.type === "web_search_call") {
					if (item.status !== undefined && item.status !== "completed") {
						into.failedCall = item.status;
						return;
					}
					into.searched = true;
					for (const result of item.results ?? []) hit(result);
					for (const source of item.action?.sources ?? []) hit(source);
				} else if (item?.type === "message") {
					for (const [index, content] of (item.content ?? []).entries())
						take(part(event.output_index ?? 0, index), content);
				}
			} else if (event.type === "response.output_text.annotation.added") {
				cite(part(event.output_index ?? 0, event.content_index ?? 0), event.annotation);
			} else if (event.type === "response.content_part.done") {
				take(part(event.output_index ?? 0, event.content_index ?? 0), event.part);
			}
		},
		finish(message) {
			const written = [...parts.values()].sort((a, b) => a.order[0] - b.order[0] || a.order[1] - b.order[1]);
			for (const { text, annotations } of written) {
				if (into.answer !== "") into.answer += "\n\n";
				const offset = into.answer.length;
				into.answer += text;
				for (const annotation of annotations.values()) {
					into.annotations.push({
						...annotation,
						...(annotation.startIndex === undefined ? {} : { startIndex: annotation.startIndex + offset }),
						...(annotation.endIndex === undefined ? {} : { endIndex: annotation.endIndex + offset }),
					});
				}
			}
			if (into.answer === "") into.answer = textOf(message);
		},
	};
}

function anthropicDialect(request: SearchRequest, into: Collected): Dialect & { resume(): void } {
	// The paused turn as the API sent it, which continuing it takes back; pi-ai's message keeps only the text.
	const turn: Block[] = [];
	const open = new Map<number, { block: Block; json: string }>();

	const text = (block: Block) => {
		const startIndex = into.answer.length;
		into.answer += block.text ?? "";
		for (const citation of block.citations ?? []) {
			if (typeof citation?.url !== "string") continue;
			into.annotations.push({
				url: citation.url,
				...(typeof citation.title === "string" ? { title: citation.title } : {}),
				// `cited_text` quotes the page, not the answer: the block it is on is what it supports.
				startIndex,
				endIndex: into.answer.length,
			});
			const item = toResultItem({ url: citation.url, title: citation.title, snippet: citation.cited_text });
			if (item !== null) into.hits.push(item);
		}
	};
	const results = (content: unknown) => {
		// What the model says before its first search only announces it.
		if (!into.searched) {
			into.answer = "";
			into.annotations.length = 0;
		}
		into.searched = true;
		if (!Array.isArray(content)) {
			into.toolError = String((content as { error_code?: unknown } | undefined)?.error_code ?? "unknown error");
			return;
		}
		for (const result of content as { url?: unknown; title?: unknown; page_age?: unknown }[]) {
			const item = toResultItem({ url: result.url, title: result.title, date: result.page_age });
			if (item !== null) into.hits.push(item);
		}
	};

	let resumed = false;
	return {
		payload: (payload) => ({
			...payload,
			...(resumed ? { messages: [...(payload.messages as unknown[]), { role: "assistant", content: turn }] } : {}),
			// A small model else answers from memory. The first request only: a continued turn has searched. And only
			// without thinking: the API refuses a forced tool with a thinking budget, and the newest models refuse it
			// at all, which are those whose thinking cannot be switched off.
			...(!resumed && ((payload.thinking as { type?: string } | undefined)?.type ?? "disabled") === "disabled"
				? { tool_choice: { type: "tool", name: "web_search" } }
				: {}),
			tools: [
				{
					type: "web_search_20250305",
					name: "web_search",
					max_uses: ANTHROPIC_MAX_USES[request.depth],
					// The API refuses both lists at once; the other is applied to the results.
					...(request.allowedDomains?.length
						? { allowed_domains: request.allowedDomains }
						: request.blockedDomains?.length
							? { blocked_domains: request.blockedDomains }
							: {}),
				},
			],
		}),
		event(raw) {
			const event = raw as AnthropicEvent;
			if (event.type === "content_block_start") {
				const block = { ...event.content_block };
				open.set(event.index, { block, json: "" });
				if (block.type === "web_search_tool_result") results(block.content);
			} else if (event.type === "content_block_delta") {
				const current = open.get(event.index);
				const delta = event.delta;
				if (current === undefined) return;
				const { block } = current;
				if (delta?.type === "text_delta") block.text = (block.text ?? "") + delta.text;
				else if (delta?.type === "citations_delta" && delta.citation)
					block.citations = [...(block.citations ?? []), delta.citation];
				else if (delta?.type === "input_json_delta") current.json += delta.partial_json;
				else if (delta?.type === "thinking_delta") block.thinking = (block.thinking ?? "") + delta.thinking;
				else if (delta?.type === "signature_delta") block.signature = (block.signature ?? "") + delta.signature;
			} else if (event.type === "content_block_stop") {
				const current = open.get(event.index);
				if (current === undefined) return;
				open.delete(event.index);
				const { block, json } = current;
				if (json !== "") block.input = parseJson(json) ?? {};
				if (block.type === "text") {
					if (!block.citations?.length) delete block.citations;
					text(block);
					if (block.text === "") return;
				}
				turn.push(block);
			}
		},
		resume() {
			resumed = true;
		},
		finish(message) {
			if (into.answer === "") into.answer = textOf(message);
		},
	};
}

const textOf = (message: AssistantMessage) =>
	message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("");

function parseJson(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		return undefined;
	}
}

/** The pages of the JSON list a `search` asks for, read one object at a time so a cut-off list still counts. */
function listedPages(answer: string): SearchResultItem[] {
	const objects = answer.match(/\{(?:[^{}"]|"(?:\\.|[^"\\])*")*\}/g) ?? [];
	return objects.flatMap((object) => {
		const parsed = parseJson(object) as Parameters<typeof toResultItem>[0] | undefined;
		const item = parsed === undefined ? null : toResultItem(parsed);
		return item === null ? [] : [item];
	});
}

/** The model's list first (it ranks and summarizes), completed by what the search tool returned. */
function searchResults({ hits, answer, annotations }: Collected): SearchResultItem[] {
	const cited = annotations.flatMap((annotation) => toResultItem(annotation) ?? []);
	// The provider's own of each page, a returned one before a cited one.
	const found = new Map([...hits, ...cited].reverse().map((hit) => [pageKey(hit.url), hit]));
	// A page the search neither returned nor cited is one the model made up. Of one it lists, the address stays the
	// provider's: the model's may drop `https` or change the path's end.
	const ranked = listedPages(answer).flatMap((item) => {
		const hit = found.get(pageKey(item.url));
		if (hit === undefined) return [];
		const date = hit.date ?? item.date;
		return [
			{
				...item,
				url: hit.url,
				title: hit.title === hit.domain ? item.title : hit.title,
				...(date === undefined ? {} : { date }),
			},
		];
	});
	const results = dedupeResults([...ranked, ...hits, ...cited]);
	// An address the search only consulted tells the reader nothing beside pages with a title or a snippet.
	const described = results.filter((result) => result.snippet !== undefined || result.title !== result.domain);
	return described.length > 0 ? described : results;
}

function prompts(request: SearchRequest, anthropic: boolean): { system: string; user: string } {
	const task =
		request.mode === "search"
			? "You are a web search backend. Search the web for the query. Then reply with only a JSON array of the " +
				`most relevant pages you found, best first, at most ${request.maxResults}: ` +
				'[{"url":"…","title":"…","snippet":"one factual sentence with what the page says about the query"}]. ' +
				"Use only URLs the search returned. Write no other text."
			: "You are a web search backend for a coding agent. Search the web, then answer the query concisely and " +
				"factually from what you found, citing your sources. Say so when the results do not answer it. Do not " +
				"announce the search and do not append a list of sources.";
	// Claude decides for itself whether to search, and takes much for known.
	const system = anthropic
		? `${task} Always invoke the web_search tool first before answering; never answer from memory.`
		: task;
	const user = [
		`Today is ${new Date().toISOString().slice(0, 10)}.`,
		`Query: ${request.query}`,
		request.recency && `Prefer pages published within the past ${request.recency}, and search for recent ones.`,
		request.allowedDomains?.length && `Use only pages from: ${request.allowedDomains.join(", ")}.`,
		request.blockedDomains?.length && `Do not use pages from: ${request.blockedDomains.join(", ")}.`,
	];
	return { system, user: user.filter(Boolean).join("\n") };
}

async function send(
	source: SearchSource,
	candidate: ResolvedSearchModel,
	request: { systemPrompt: string; messages: Message[] },
	options: SimpleStreamOptions,
	context: Context,
): Promise<AssistantMessage> {
	if (source.executeStream !== undefined) return source.executeStream(candidate.definition, request, options);
	const inUse = source.models()?.getModel(candidate.provider, candidate.model);
	if (inUse !== undefined) return source.models()!.streamSimple(inUse, request, options).result();

	const held = source.providers().find(({ thing, granted }) => thing === candidate.provider && granted.has("use"));
	const authorize = held?.ref.authorize;
	const requests = held === undefined ? undefined : source.code().get(held.kind)?.value;
	if (authorize === undefined || requests === undefined) throw failed(`${candidate.model} is not offered here`);
	const { auth, env } = await authorize({}, context);
	const provider = await requests.load();
	const model = candidate.definition;
	return provider
		.streamSimple(
			{ ...model, provider: provider.id, baseUrl: auth.baseUrl ?? model.baseUrl },
			normalizeContext(request),
			{
				...options,
				headers: mergeHeaders(model.headers, auth.headers),
				...(auth.apiKey === undefined ? {} : { apiKey: auth.apiKey }),
				...(env === undefined ? {} : { env }),
			},
		)
		.result();
}

/**
 * One query on one model; throws when the request or the search fails, so the caller can try the next. `spend` is told
 * what every request cost, failed ones too.
 */
export async function runProviderSearch(
	source: SearchSource,
	candidate: ResolvedSearchModel,
	request: SearchRequest,
	spend: (usage: Usage) => void,
	context: Context,
): Promise<ProviderSearchOutcome> {
	const anthropic = candidate.api === "anthropic-messages";
	const into: Collected = { searched: false, hits: [], answer: "", annotations: [] };
	const claude = anthropic ? anthropicDialect(request, into) : undefined;
	const dialect: Dialect = claude ?? openaiDialect(request, candidate.api === "openai-codex-responses", into);
	const { system, user } = prompts(request, anthropic);
	const options: SimpleStreamOptions = {
		cacheRetention: "none",
		sessionId: `web-search-${source.session}`,
		transport: "sse",
		maxTokens: request.mode === "answer" ? ANSWER_TOKENS : anthropic ? SEARCH_TOKENS.anthropic : SEARCH_TOKENS.openai,
		// Claude searches without thinking, unless the model cannot switch it off.
		...(!anthropic
			? { reasoning: request.mode === "search" ? "low" : request.depth }
			: candidate.definition.thinkingLevelMap?.off === null
				? { reasoning: "low" }
				: {}),
		onPayload: (payload) => dialect.payload(payload as Record<string, unknown>),
		onProviderStreamEvent: (event) => dialect.event(event),
		...(context.abortSignal === undefined ? {} : { signal: context.abortSignal }),
	};
	const messages: Message[] = [{ role: "user", content: user, timestamp: Date.now() }];

	let answer: AssistantMessage;
	for (let pauses = 0; ; pauses++) {
		answer = await send(source, candidate, { systemPrompt: system, messages }, options, context);
		spend(answer.usage);
		if (answer.stopReason === "error" || answer.stopReason === "aborted") {
			throw failed(`${candidate.model} ${answer.stopReason}: ${redact(answer.errorMessage ?? "no reason given")}`);
		}
		if (claude === undefined || answer.rawStopReason !== "pause_turn" || pauses === MAX_PAUSES) break;
		claude.resume();
	}
	dialect.finish(answer);
	// Also beside a call that completed: an answer to a search that partly failed is not to be trusted.
	if (into.failedCall) throw failed(`${candidate.model} search failed: a search call ended ${into.failedCall}`);
	if (!into.searched) throw failed(`${candidate.model} did not search the web`);
	if (into.toolError !== undefined && into.hits.length === 0)
		throw failed(`${candidate.model} search failed: ${into.toolError}`);

	const allowed = (url: string) => matchesDomainFilter(url, request.allowedDomains, request.blockedDomains);
	return {
		results: searchResults(into)
			.filter((item) => allowed(item.url))
			.slice(0, request.maxResults),
		answer: into.answer,
		annotations: into.annotations.filter((annotation) => allowed(annotation.url)),
	};
}
