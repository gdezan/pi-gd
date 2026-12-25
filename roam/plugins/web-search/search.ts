// `web_search`: up to five queries at once, each failing over between the session's search models. A search costs
// money and can answer differently each time, so the tool must not be `replay: "safe"`.
import { arr, bool, type Context, described, int, obj, opt, type Static, str } from "@earendil-works/pi-roam/v1";
import type { Usage } from "@earendil-works/pi-roam/v1/worker";
import {
	type CitationSpan,
	dedupeResults,
	formatCitedAnswer,
	matchesDomainFilter,
	normalizeDomain,
	stripSourceList,
} from "./citations.ts";
import {
	MAX_RESULTS_MAX,
	MAX_RESULTS_MIN,
	Recency,
	SearchDepth,
	SearchMode,
	type SearchResultItem,
	type SearchUsageSummary,
	type Settings,
	type WebSearchDetails,
} from "./contract.ts";
import {
	type ProviderSearchOutcome,
	type ResolvedSearchModel,
	redact,
	resolveCandidates,
	runProviderSearch,
	type SearchRequest,
	type SearchSource,
} from "./providers.ts";

const MAX_QUERIES = 5;
const MAX_DOMAINS = 20;
const CACHE_ENTRIES = 100;

const Domains = arr(str({ min: 1, max: 255 }), { max: MAX_DOMAINS });

export const WebSearchParams = obj({
	query: opt(described(str({ max: 1000 }), "What to search for. Give `query` or `queries`.")),
	queries: opt(
		described(arr(str({ max: 1000 })), `Up to ${MAX_QUERIES} searches, run at once: vary the angle and wording.`),
	),
	mode: opt(described(SearchMode, "`search`: pages with snippets, to read with web_fetch. `answer`: a cited answer.")),
	allowed_domains: opt(described(Domains, "Only these domains and their subdomains.")),
	blocked_domains: opt(described(Domains, "Never these domains or their subdomains.")),
	recency: opt(described(Recency, "Prefer pages this recent.")),
	depth: opt(described(SearchDepth, "How much each search reads; higher is slower and costs more.")),
	max_results: opt(described(int({ min: MAX_RESULTS_MIN, max: MAX_RESULTS_MAX }), "Pages per query.")),
	fresh: opt(described(bool(), "true: search again instead of using an earlier result of this session.")),
});
export type WebSearchParams = Static<typeof WebSearchParams>;

const ResultSchema = obj({
	title: str(),
	url: str(),
	domain: str(),
	snippet: opt(str()),
	date: opt(str()),
	query: opt(str()),
});

export const WebSearchOutputSchema = obj({
	mode: SearchMode,
	queries: arr(str()),
	results: arr(ResultSchema),
	answer: opt(str()),
	errors: arr(obj({ query: str(), error: str() })),
});
export type WebSearchOutput = Static<typeof WebSearchOutputSchema>;

type Found = {
	readonly outcome: ProviderSearchOutcome;
	readonly provider: string;
	readonly model: string;
	readonly failover?: string;
};

function addUsage(a: Usage, b: Usage): Usage {
	return {
		input: a.input + b.input,
		output: a.output + b.output,
		cacheRead: a.cacheRead + b.cacheRead,
		cacheWrite: a.cacheWrite + b.cacheWrite,
		totalTokens: a.totalTokens + b.totalTokens,
		cost: {
			input: a.cost.input + b.cost.input,
			output: a.cost.output + b.cost.output,
			cacheRead: a.cost.cacheRead + b.cost.cacheRead,
			cacheWrite: a.cost.cacheWrite + b.cost.cacheWrite,
			total: a.cost.total + b.cost.total,
		},
	};
}

const NO_USAGE: Usage = {
	input: 0,
	output: 0,
	cacheRead: 0,
	cacheWrite: 0,
	totalTokens: 0,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

/** The session's recent searches. */
export class SearchCache {
	private readonly entries = new Map<string, { readonly at: number; readonly found: Found }>();

	get(key: string, ttlMs: number): Found | undefined {
		const entry = this.entries.get(key);
		if (entry === undefined || Date.now() - entry.at >= ttlMs) return undefined;
		return entry.found;
	}

	set(key: string, found: Found): void {
		this.entries.delete(key);
		this.entries.set(key, { at: Date.now(), found });
		if (this.entries.size > CACHE_ENTRIES) this.entries.delete(this.entries.keys().next().value!);
	}

	get size(): number {
		return this.entries.size;
	}

	clear(): void {
		this.entries.clear();
	}
}

export type WebSearchDeps = {
	readonly source: SearchSource;
	readonly settings: Settings;
	readonly cache: SearchCache;
	/** The transcript card's details as the queries finish. */
	readonly onProgress?: (details: WebSearchDetails) => void | Promise<void>;
};

export type WebSearchResult = {
	readonly output: { type: "text"; text: string }[];
	readonly structuredOutput: WebSearchOutput;
	readonly details: WebSearchDetails;
	readonly usage?: Usage;
	readonly isError: boolean;
};

export async function executeWebSearch(
	args: WebSearchParams,
	{ source, settings, cache, onProgress }: WebSearchDeps,
	context: Context,
): Promise<WebSearchResult> {
	const started = Date.now();
	const given = [
		...new Set(
			[args.query, ...(args.queries ?? [])]
				.map((query) => query?.replace(/\s+/g, " ").trim() ?? "")
				.filter((query) => query !== ""),
		),
	];
	const queries = given.slice(0, MAX_QUERIES);
	const mode = args.mode ?? settings.defaultMode;
	const domains = (list: string[] | undefined) => list?.map(normalizeDomain).filter((domain) => domain !== "");
	const allowedDomains = domains(args.allowed_domains);
	const blockedDomains = domains(args.blocked_domains);
	const shared: Omit<SearchRequest, "query"> = {
		mode,
		depth: args.depth ?? settings.defaultDepth,
		maxResults: args.max_results ?? settings.maxResults,
		...(allowedDomains?.length ? { allowedDomains } : {}),
		...(blockedDomains?.length ? { blockedDomains } : {}),
		...(args.recency === undefined ? {} : { recency: args.recency }),
	};

	const done: { query: string; found: Found; cached: boolean }[] = [];
	const errors: { query: string; error: string }[] = [];
	let spent = NO_USAGE;
	let completed = 0;
	const tagged = () => {
		// Each query's best pages first, so the cap drops none of them entirely.
		const lists = queries.flatMap((query) => {
			const entry = done.find((one) => one.query === query);
			if (entry === undefined) return [];
			const results = entry.found.outcome.results;
			return [queries.length > 1 ? results.map((result) => ({ ...result, query })) : results];
		});
		const length = Math.max(0, ...lists.map((list) => list.length));
		const interleaved = Array.from({ length }, (_, rank) => lists.flatMap((list) => list[rank] ?? [])).flat();
		return dedupeResults(interleaved).slice(0, MAX_RESULTS_MAX);
	};
	const progress = () =>
		onProgress?.({ phase: "searching", mode, queries, completedQueries: completed, results: tagged() });

	let candidates: Promise<ResolvedSearchModel[]> | undefined;
	const search = async (query: string): Promise<{ found: Found; cached: boolean }> => {
		const request = { ...shared, query };
		const key = JSON.stringify(request);
		const hit = args.fresh ? undefined : cache.get(key, settings.searchCacheMinutes * 60_000);
		if (hit !== undefined) return { found: hit, cached: true };
		candidates ??= resolveCandidates(source, settings, context);
		const failures: string[] = [];
		for (const candidate of await candidates) {
			try {
				const spend = (usage: Usage) => {
					spent = addUsage(spent, usage);
				};
				const outcome = await runProviderSearch(source, candidate, request, spend, context);
				const found = {
					outcome,
					provider: candidate.providerType,
					model: candidate.model,
					...(failures.length === 0 ? {} : { failover: failures.join("; ") }),
				};
				if (settings.searchCacheMinutes > 0) cache.set(key, found);
				return { found, cached: false };
			} catch (error) {
				if (context.abortSignal?.aborted) throw error;
				failures.push(redact(error instanceof Error ? error.message : String(error)));
			}
		}
		throw new Error(
			failures.join("; ") ||
				"No model here can search the web. Sign in to OpenAI or Anthropic under the model providers.",
		);
	};

	await progress();
	await Promise.all(
		queries.map(async (query) => {
			try {
				done.push({ query, ...(await search(query)) });
			} catch (error) {
				if (context.abortSignal?.aborted) throw error;
				errors.push({ query, error: redact(error instanceof Error ? error.message : String(error)) });
			}
			completed++;
			await progress();
		}),
	);
	done.sort((a, b) => queries.indexOf(a.query) - queries.indexOf(b.query));

	let results: SearchResultItem[] = tagged();
	let answer: string | undefined;
	let body: string;
	if (mode === "answer" && done.length > 0) {
		let text = "";
		const annotations: CitationSpan[] = [];
		for (const { query, found } of done) {
			if (text !== "") text += "\n\n";
			if (queries.length > 1) text += `### ${query}\n\n`;
			const offset = text.length;
			const part = stripSourceList(found.outcome.answer).trimEnd();
			text += part;
			for (const { startIndex, endIndex, ...annotation } of found.outcome.annotations) {
				const placed = endIndex !== undefined && endIndex <= part.length;
				annotations.push({
					...annotation,
					...(placed ? { endIndex: endIndex + offset } : {}),
					...(placed && startIndex !== undefined ? { startIndex: startIndex + offset } : {}),
				});
			}
		}
		const cited = formatCitedAnswer(text, annotations, results, (url) =>
			matchesDomainFilter(url, allowedDomains, blockedDomains),
		);
		answer = cited.text;
		results = cited.sources;
		body = cited.text;
	} else {
		body = results
			.map((result, index) => {
				const about = result.date === undefined ? result.domain : `${result.domain}, ${result.date}`;
				const head = `[${index + 1}] ${result.title} (${about})\n${result.url}`;
				return result.snippet === undefined ? head : `${head}\n${result.snippet}`;
			})
			.join("\n\n");
		if (body === "" && done.length > 0) body = "No results.";
	}

	const notes = errors.map(({ query, error }) => `Search failed for "${query}": ${error}`);
	if (given.length > MAX_QUERIES) notes.push(`Only the first ${MAX_QUERIES} of ${given.length} queries ran.`);
	if (queries.length === 0) notes.push("Give `query` or `queries`.");
	const isError = done.length === 0;
	const first = done[0]?.found;
	const failover = [...new Set(done.flatMap(({ found }) => found.failover ?? []))].join("; ");
	const usage: SearchUsageSummary = {
		input: spent.input,
		output: spent.output,
		cacheRead: spent.cacheRead,
		totalTokens: spent.totalTokens,
		costUsd: spent.cost.total,
	};
	const details: WebSearchDetails = {
		phase: isError ? "error" : "done",
		mode,
		queries,
		completedQueries: completed,
		results,
		...(answer === undefined ? {} : { answer }),
		...(first === undefined ? {} : { model: first.model, provider: first.provider }),
		durationMs: Date.now() - started,
		...(done.length > 0 && done.every(({ cached }) => cached) ? { cached: true } : {}),
		...(failover === "" ? {} : { failover }),
		...(spent.totalTokens > 0 ? { usage } : {}),
		...(isError ? { error: notes.join("\n") } : {}),
	};
	return {
		output: [{ type: "text", text: [body, notes.join("\n")].filter(Boolean).join("\n\n") }],
		structuredOutput: {
			mode,
			queries,
			results,
			...(answer === undefined ? {} : { answer }),
			errors,
		},
		details,
		...(spent.totalTokens > 0 ? { usage: spent } : {}),
		isError,
	};
}
