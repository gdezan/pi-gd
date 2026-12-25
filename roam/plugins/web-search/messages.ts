import { formatNumber } from "@earendil-works/pi-roam/v1";
import { webSearchPlugin } from "./plugin.ts";

type Place = "first" | "later";

export const messages = webSearchPlugin.messages({
	en: {
		kindTitle: "Web search",
		toolsKindTitle: "Web search tools",
		toolsNote: "Agents can search the web and read web pages.",
		toolsHidden: "Disabled here: agents here and below get no web search tools.",
		toolSearch: "Search the web",
		toolSearchDesc: "Uses the model provider's own web search.",
		toolFetch: "Read web pages",
		toolFetchDesc: "Fetches a page, PDF, GitHub repository or YouTube video and reads it as text.",
		tickRead: "Read",
		tickUse: "Use",
		tickEdit: "Edit",

		settingsNote: "Applies to every session. Web search runs through your OpenAI and Anthropic logins.",
		defaultModeLabel: "Default mode",
		defaultModeDesc: "What a search returns when the agent does not choose.",
		modeSearch: "Results",
		modeAnswer: "Answer with sources",
		preferCurrentLabel: "Prefer the current model",
		preferCurrentDesc: "Search with the session's model when its provider has web search.",
		pinnedModelLabel: "Search model",
		pinnedModelDesc: "The model that searches when the current model is not used.",
		fallbackModelLabel: "Fallback model",
		fallbackModelDesc: "Searches when the first model fails.",
		defaultDepthLabel: "Search depth",
		defaultDepthDesc: "How much each search reads. Higher depth is slower and costs more.",
		depthLow: "Low",
		depthMedium: "Medium",
		depthHigh: "High",
		maxResultsLabel: "Results per search",
		maxResultsHint: (min: number, max: number) => `A whole number from ${formatNumber(min)} to ${formatNumber(max)}.`,
		searchCacheLabel: "Keep search results (minutes)",
		searchCacheHint: (min: number, max: number) =>
			`A whole number from ${formatNumber(min)} to ${formatNumber(max)}. 0 turns the cache off.`,
		fetchCacheLabel: "Keep fetched pages (minutes)",
		fetchCacheHint: (min: number, max: number) =>
			`A whole number from ${formatNumber(min)} to ${formatNumber(max)}. 0 turns the cache off.`,
		browserFallbackLabel: "Use headless Chrome when needed",
		browserFallbackDesc: "Loads a page in Chrome when a plain request gets no readable text.",
		httpTimeoutLabel: "Request time limit (ms)",
		browserTimeoutLabel: "Browser time limit (ms)",
		timeoutHint: (min: number, max: number) =>
			`A whole number from ${formatNumber(min)} to ${formatNumber(max)} milliseconds.`,
		allowedHostsLabel: "Allowed private hosts",
		allowedHostsHint:
			"One host name or IP address per line. The page reader may open these even when they are local or private.",

		cardSearched: (query: string) => `Searched the web for “${query}”`,
		cardSearching: (query: string) => `Searching the web for “${query}”`,
		cardSearchedMulti: (count: number) =>
			`Searched the web for ${count === 1 ? "one query" : `${formatNumber(count)} queries`}`,
		cardSearchingMulti: (count: number) =>
			`Searching the web for ${count === 1 ? "one query" : `${formatNumber(count)} queries`}`,
		cardSearchedTimes: (count: number, place: Place) =>
			`${place === "first" ? "Searched" : "searched"} the web${count === 1 ? "" : ` ${formatNumber(count)} times`}`,
		cardFetched: (target: string) => `Read ${target}`,
		cardFetching: (target: string) => `Reading ${target}`,
		cardFetchedGeneric: "Read a web page",
		cardFetchingGeneric: "Reading a web page",
		cardFetchedTimes: (count: number, place: Place) =>
			`${place === "first" ? "Read" : "read"} ${count === 1 ? "a web page" : `${formatNumber(count)} web pages`}`,
		cardResultsExtra: (count: number) => (count === 1 ? "one result" : `${formatNumber(count)} results`),
		cardCached: "Cached",
		noResults: "No results",
		sourcesHeading: "Sources",
		queriesHeading: "Queries",
		answerHeading: "Answer",
		previewHeading: "Preview",
		cardTokens: (count: string) => `${count} tokens`,
		cardChars: (count: string) => `${count} characters`,
		cardRange: (from: number, to: number, total: number) =>
			`Characters ${formatNumber(from)}–${formatNumber(to)} of ${formatNumber(total)}`,
		cardMatches: (count: number, query: string) =>
			`${count === 1 ? "One match" : `${formatNumber(count)} matches`} for “${query}”`,
		cardSearchFacts: (before: string, count: number) =>
			`${before} · ${count === 1 ? "one result" : `${formatNumber(count)} results`}`,
		cardFetchFacts: (before: string, chars: string, after: string) =>
			[before, `${chars} characters`, after].filter(Boolean).join(" · "),
		cardMatchFacts: (before: string, count: number, after: string) =>
			[before, count === 1 ? "one match" : `${formatNumber(count)} matches`, after].filter(Boolean).join(" · "),
		sourceBrowser: "Browser",
		sourceText: "Text",
		sourceName: (name: string) => name,
	},
});
