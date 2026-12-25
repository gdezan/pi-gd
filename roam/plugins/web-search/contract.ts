// Web search's tool switches and settings (a thing each in Pi), the providers that can search, and what the tools
// report in `details`. Data only: every facet imports it.
import {
	admin,
	arr,
	bool,
	editor,
	type IdOf,
	int,
	method,
	nul,
	obj,
	oneOf,
	opt,
	Server,
	type Static,
	str,
	union,
	viewer,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { ModelChoice, toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { ProviderId, type ProviderRows } from "@earendil-works/pi-roam/v1/providers";
import { messages } from "./messages.ts";
import { webSearchPlugin } from "./plugin.ts";

export { messages };

export const WEB_SEARCH_TOOL = "web_search";
export const WEB_FETCH_TOOL = "web_fetch";
/** The tools, which are also the switches' names, in the order Settings shows them. */
export const WEB_TOOLS = [WEB_SEARCH_TOOL, WEB_FETCH_TOOL] as const;
export type WebToolName = (typeof WEB_TOOLS)[number];

export const WebSearchToolsKind = webSearchPlugin.thing("tools", toolSwitches(WEB_TOOLS, "Web search tools"));
export type WebSearchToolsId = IdOf<typeof WebSearchToolsKind>;

export const MAX_RESULTS_MIN = 1;
export const MAX_RESULTS_MAX = 25;
export const SEARCH_CACHE_MIN = 0;
export const SEARCH_CACHE_MAX = 120;
export const FETCH_CACHE_MIN = 0;
export const FETCH_CACHE_MAX = 180;
export const HTTP_TIMEOUT_MIN = 3_000;
export const HTTP_TIMEOUT_MAX = 120_000;
export const BROWSER_TIMEOUT_MIN = 5_000;
export const BROWSER_TIMEOUT_MAX = 120_000;
export const ALLOWED_HOSTS_MAX = 100;

export const SearchMode = oneOf("search", "answer");
export type SearchMode = Static<typeof SearchMode>;

export const SearchDepth = oneOf("low", "medium", "high");
export type SearchDepth = Static<typeof SearchDepth>;

export const Recency = oneOf("day", "week", "month", "year");
export type Recency = Static<typeof Recency>;

const FIELDS = {
	defaultMode: SearchMode,
	preferCurrentModel: bool(),
	pinnedModel: union([ModelChoice, nul()]),
	fallbackModel: union([ModelChoice, nul()]),
	defaultDepth: SearchDepth,
	maxResults: int({ min: MAX_RESULTS_MIN, max: MAX_RESULTS_MAX }),
	searchCacheMinutes: int({ min: SEARCH_CACHE_MIN, max: SEARCH_CACHE_MAX }),
	fetchCacheMinutes: int({ min: FETCH_CACHE_MIN, max: FETCH_CACHE_MAX }),
	browserFallback: bool(),
	allowedHosts: arr(str({ min: 1, max: 255 }), { max: ALLOWED_HOSTS_MAX }),
	httpTimeoutMs: int({ min: HTTP_TIMEOUT_MIN, max: HTTP_TIMEOUT_MAX }),
	browserTimeoutMs: int({ min: BROWSER_TIMEOUT_MIN, max: BROWSER_TIMEOUT_MAX }),
};

export const Settings = obj(FIELDS);
export type Settings = Static<typeof Settings>;

export const DEFAULT_SETTINGS: Settings = {
	defaultMode: "search",
	preferCurrentModel: true,
	pinnedModel: null,
	fallbackModel: null,
	defaultDepth: "low",
	maxResults: 10,
	searchCacheMinutes: 15,
	fetchCacheMinutes: 45,
	browserFallback: true,
	allowedHosts: [],
	httpTimeoutMs: 20_000,
	browserTimeoutMs: 30_000,
};

export const SettingsChange = obj({
	defaultMode: opt(FIELDS.defaultMode),
	preferCurrentModel: opt(FIELDS.preferCurrentModel),
	pinnedModel: opt(FIELDS.pinnedModel),
	fallbackModel: opt(FIELDS.fallbackModel),
	defaultDepth: opt(FIELDS.defaultDepth),
	maxResults: opt(FIELDS.maxResults),
	searchCacheMinutes: opt(FIELDS.searchCacheMinutes),
	fetchCacheMinutes: opt(FIELDS.fetchCacheMinutes),
	browserFallback: opt(FIELDS.browserFallback),
	allowedHosts: opt(FIELDS.allowedHosts),
	httpTimeoutMs: opt(FIELDS.httpTimeoutMs),
	browserTimeoutMs: opt(FIELDS.browserTimeoutMs),
});
export type SettingsChange = Static<typeof SettingsChange>;

export const WebSearchSettingsKind = webSearchPlugin.thing("settings", {
	version: 1,
	state: { settings: Settings },
	methods: { setFields: method(SettingsChange) },
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["settings"], atLeast: viewer },
		use: { label: messages.message("tickUse"), for: "agents", gives: ["read"], atLeast: viewer },
		edit: {
			label: messages.message("tickEdit"),
			gives: ["read", "setFields"],
			// Agents only at Admin: the settings say which private hosts web_fetch may open, for every session.
			atLeast: { people: editor, agents: admin },
		},
	},
	seed: { name: "Web search", input: {} },
});

export const SUPPORTED_SEARCH_APIS = ["openai-responses", "openai-codex-responses", "anthropic-messages"] as const;
export type SupportedSearchApi = (typeof SUPPORTED_SEARCH_APIS)[number];
export function isSupportedSearchApi(api: string): api is SupportedSearchApi {
	return (SUPPORTED_SEARCH_APIS as readonly string[]).includes(api);
}

/**
 * The pi-ai providers whose logins can search. Gateways and compatible endpoints speak the same APIs without the
 * search tool behind them, so the API alone does not tell.
 */
export const SEARCH_PROVIDER_TYPES: readonly string[] = ["openai", "openai-codex", "anthropic"];

/**
 * Whether a model can search, by its definition as `SessionModels` gives it: there `provider` is the pi-ai provider's
 * id. A session's own model object names the provider's thing instead.
 */
export function isSearchCapableModel({ provider, api }: { readonly provider: string; readonly api: string }): boolean {
	return SEARCH_PROVIDER_TYPES.includes(provider) && isSupportedSearchApi(api);
}

/** What `SessionModels` answers of the models a session may use. */
type ModelList<C> = {
	list(args: Record<string, never>, ctx: C): Promise<readonly ProviderRows[]>;
	definition(choice: Pick<ModelChoice, "provider" | "model">, ctx: C): Promise<unknown>;
};

/** The models that can search, by provider: what the pickers and `config` offer. */
export async function searchCapableModels<C>(session: ModelList<C>, ctx: C) {
	const found: { provider: ModelChoice["provider"]; models: ModelChoice["model"][] }[] = [];
	for (const { provider, models: offers } of await session.list({}, ctx)) {
		const models: ModelChoice["model"][] = [];
		for (const { model } of offers) {
			const definition = (await session.definition({ provider, model }, ctx)) as { provider: string; api: string };
			// A provider's models share its type, but a custom one may have another API.
			if (!SEARCH_PROVIDER_TYPES.includes(definition.provider)) break;
			if (isSearchCapableModel(definition)) models.push(model);
		}
		if (models.length > 0) found.push({ provider, models });
	}
	return found;
}

/**
 * The models a new session in `workspace` may use that can search, for the model pickers; `null` until they are known.
 */
export const SearchCapableProviders = webSearchPlugin.remote("search-capable-providers", {
	version: 1,
	params: { workspace: WorkspaceId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: { providers: union([arr(obj({ provider: ProviderId, models: arr(str()) })), nul()]) },
});

export type SearchResultItem = {
	readonly title: string;
	readonly url: string;
	readonly domain: string;
	readonly snippet?: string;
	readonly date?: string;
	readonly query?: string;
};

export type SearchUsageSummary = {
	readonly input: number;
	readonly output: number;
	readonly cacheRead: number;
	readonly totalTokens: number;
	readonly costUsd?: number;
};

/** `web_search`'s `details`. */
export type WebSearchDetails = {
	readonly phase: "searching" | "done" | "error";
	readonly mode: SearchMode;
	// Mutable arrays: a tool's `details` is Chord's JSON.
	readonly queries: string[];
	readonly completedQueries: number;
	readonly results: SearchResultItem[];
	readonly answer?: string;
	readonly model?: string;
	readonly provider?: string;
	readonly durationMs?: number;
	readonly cached?: boolean;
	readonly failover?: string;
	readonly usage?: SearchUsageSummary;
	readonly error?: string;
};

export type FetchSourceKind = "html" | "browser" | "pdf" | "github" | "youtube" | "text" | "json";

/** `web_fetch`'s `details`. */
export type WebFetchDetails = {
	readonly phase: "fetching" | "done" | "error";
	readonly url: string;
	readonly finalUrl?: string;
	readonly domain: string;
	readonly title?: string;
	readonly source?: FetchSourceKind;
	readonly totalChars?: number;
	readonly offset?: number;
	readonly returnedChars?: number;
	readonly truncated?: boolean;
	readonly cached?: boolean;
	readonly durationMs?: number;
	readonly findQuery?: string;
	readonly matchCount?: number;
	readonly preview?: string;
	readonly error?: string;
};
