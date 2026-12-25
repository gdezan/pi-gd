// The transcript's cards of `web_search` and `web_fetch`, drawn from their calls' arguments and `details`.

import { Markdown } from "@earendil-works/elanor-markdown/react";
import type { JsonValue, MessageData } from "@earendil-works/pi-roam/v1";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import type { CardCall, Label, ToolCall, ToolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import type { ReactNode } from "react";
import styles from "./cards.module.css";
import { stripSourceList } from "./citations.ts";
import type { FetchSourceKind, SearchResultItem, WebFetchDetails, WebSearchDetails } from "./contract.ts";
import { messages } from "./messages.ts";

const TARGET_MAX = 72;

export const webSearchCard: ToolCard = {
	describe: (call) => searchLabel(call, false),
	running: (call) => searchLabel(call, true),
	description: (call) => {
		const details = searchDetails(call);
		if (details === undefined) return undefined;
		if (details.phase === "error") return details.error;
		if (details.phase !== "done") return undefined;
		const facts = [details.model, seconds(details.durationMs)].filter(Boolean).join(" · ");
		const count = details.results.length;
		return facts === ""
			? messages.message("cardResultsExtra", count)
			: messages.message("cardSearchFacts", facts, count);
	},
	input: () => null,
	summary: (count, place) => ({ message: messages.message("cardSearchedTimes", count, place), count }),
	detail: SearchDetail,
};

export const webFetchCard: ToolCard = {
	describe: (call) => fetchLabel(call, false),
	running: (call) => fetchLabel(call, true),
	description: (call) => {
		const details = fetchDetails(call);
		if (details === undefined) return undefined;
		if (details.phase === "error") return details.error;
		if (details.phase !== "done") return undefined;
		const title = details.title || details.domain;
		const time = seconds(details.durationMs) ?? "";
		if (details.matchCount !== undefined) return messages.message("cardMatchFacts", title, details.matchCount, time);
		const chars = details.returnedChars ?? details.totalChars;
		if (chars === undefined) return [title, time].filter(Boolean).join(" · ");
		return messages.message("cardFetchFacts", title, compact(chars), time);
	},
	input: () => null,
	summary: (count, place) => ({ message: messages.message("cardFetchedTimes", count, place), count }),
	detail: FetchDetail,
};

function searchLabel(call: CardCall, running: boolean): Label {
	const queries = queriesOf(call);
	// Present only where the transcript hands the whole call over (a script's calls): a run's line gets the arguments.
	const details = searchDetails(call as Partial<ToolCall> & CardCall);
	const extra =
		details?.phase !== "done"
			? undefined
			: details.cached
				? messages.message("cardCached")
				: messages.message("cardResultsExtra", details.results.length);
	const rest = extra === undefined ? {} : { extra };
	const [query] = queries;
	if (queries.length === 1 && query !== undefined)
		return {
			kind: "search",
			verb: messages.message(running ? "cardSearching" : "cardSearched", query),
			object: query,
			...rest,
		};
	if (queries.length === 0 && !running)
		return { kind: "search", verb: messages.message("cardSearchedTimes", 1, "first"), ...rest };
	const count = Math.max(queries.length, 1);
	return {
		kind: "search",
		verb: messages.message(running ? "cardSearchingMulti" : "cardSearchedMulti", count),
		...rest,
	};
}

function fetchLabel(call: CardCall, running: boolean): Label {
	const details = fetchDetails(call as Partial<ToolCall> & CardCall);
	const url = fetchUrl(call, details);
	const extra = details === undefined ? undefined : fetchExtra(details);
	const rest = extra === undefined ? {} : { extra };
	if (url === undefined)
		return { kind: "read", verb: messages.message(running ? "cardFetchingGeneric" : "cardFetchedGeneric"), ...rest };
	const target = shortTarget(url);
	return {
		kind: "read",
		verb: messages.message(running ? "cardFetching" : "cardFetched", target),
		object: target,
		...rest,
	};
}

function fetchExtra(details: WebFetchDetails): MessageData | undefined {
	if (details.cached) return messages.message("cardCached");
	switch (details.source) {
		case "browser":
			return messages.message("sourceBrowser");
		case "pdf":
			return messages.message("sourceName", "PDF");
		case "github":
			return messages.message("sourceName", "GitHub");
		case "youtube":
			return messages.message("sourceName", "YouTube");
		default:
			return undefined;
	}
}

function SearchDetail({ call }: { readonly call: ToolCall }) {
	const { t } = useMessages(messages);
	const details = searchDetails(call);
	const queries = queriesOf(call);
	const searching = details?.phase === "searching";
	const results = details?.results ?? [];
	const error = details?.error ?? (details === undefined ? failureText(call) : undefined);
	return (
		<div className={styles.card} data-web-search-card={details?.phase ?? call.status}>
			{details === undefined ? null : (
				<div className={styles.meta}>
					<span className={styles.chip}>{t(details.mode === "answer" ? "modeAnswer" : "modeSearch")}</span>
					{details.model === undefined ? null : <span className={styles.fact}>{details.model}</span>}
					{details.durationMs === undefined ? null : (
						<span className={styles.fact}>{seconds(details.durationMs)}</span>
					)}
					{details.usage === undefined ? null : (
						<span className={styles.fact}>{t("cardTokens", compact(details.usage.totalTokens))}</span>
					)}
					{searching && queries.length > 1 ? (
						<span className={styles.fact}>
							{details.completedQueries}/{queries.length}
						</span>
					) : null}
					{details.cached ? <span className={styles.chip}>{t("cardCached")}</span> : null}
				</div>
			)}
			{details?.failover === undefined ? null : (
				<p className={styles.warning} data-web-search-failover="">
					{details.failover}
				</p>
			)}
			{queries.length > 1 || (queries.length === 1 && (searching || details === undefined)) ? (
				<ul aria-label={t("queriesHeading")} className={styles.pills}>
					{queries.map((query, at) => (
						// biome-ignore lint/suspicious/noArrayIndexKey: queries may repeat and never reorder.
						<li className={styles.pill} key={at}>
							{query}
						</li>
					))}
				</ul>
			) : null}
			{error === undefined ? null : <p className={styles.error}>{error}</p>}
			{details?.mode === "answer" && details.answer ? (
				<Section title={t("answerHeading")}>
					<div className={styles.answer} data-web-search-answer="">
						{/* The sources are listed below, numbered as the answer cites them. */}
						<Markdown text={stripSourceList(details.answer)} />
					</div>
				</Section>
			) : null}
			{results.length === 0 ? null : (
				<Section title={t("sourcesHeading")}>
					<ul className={styles.sources}>
						{results.map((result, at) => (
							// biome-ignore lint/suspicious/noArrayIndexKey: two queries may find the same page.
							<li key={at}>
								<Source number={details?.answer ? at + 1 : undefined} result={result} />
							</li>
						))}
					</ul>
				</Section>
			)}
			{details?.phase === "done" && results.length === 0 && !details.answer ? (
				<p className={styles.quiet}>{t("noResults")}</p>
			) : null}
		</div>
	);
}

function Source({ result, number }: { readonly result: SearchResultItem; readonly number: number | undefined }) {
	const content = (
		<>
			<span className={styles.title}>
				{number === undefined ? null : <span className={styles.fact}>[{number}] </span>}
				{result.title || result.url}
			</span>
			<span className={styles.sourceFacts}>
				<span className={styles.chip}>{result.domain}</span>
				{result.date === undefined ? null : <span className={styles.fact}>{result.date}</span>}
			</span>
			{result.snippet ? <span className={styles.snippet}>{result.snippet}</span> : null}
		</>
	);
	const href = webAddress(result.url);
	return href === undefined ? (
		<div className={styles.source}>{content}</div>
	) : (
		<a className={styles.source} href={href} rel="noopener noreferrer" target="_blank">
			{content}
		</a>
	);
}

function FetchDetail({ call }: { readonly call: ToolCall }) {
	const { t } = useMessages(messages);
	const details = fetchDetails(call);
	const url = fetchUrl(call, details);
	const href = url === undefined ? undefined : webAddress(url);
	const error = details?.error ?? (details === undefined ? failureText(call) : undefined);
	const source = details?.source === undefined ? undefined : sourceWord(details.source, t);
	return (
		<div className={styles.card} data-web-fetch-card={details?.phase ?? call.status}>
			{details?.title === undefined || details.title === "" ? null : (
				<span className={styles.title}>{details.title}</span>
			)}
			{url === undefined ? null : href === undefined ? (
				<span className={styles.url}>{url}</span>
			) : (
				<a className={styles.url} href={href} rel="noopener noreferrer" target="_blank">
					{url}
				</a>
			)}
			{details === undefined ? null : (
				<div className={styles.meta}>
					<span className={styles.chip}>{details.domain}</span>
					{source === undefined ? null : <span className={styles.chip}>{source}</span>}
					{details.cached ? <span className={styles.chip}>{t("cardCached")}</span> : null}
					{details.durationMs === undefined ? null : (
						<span className={styles.fact}>{seconds(details.durationMs)}</span>
					)}
					<FetchStats details={details} />
				</div>
			)}
			{details?.phase === "fetching" && url !== undefined ? (
				<p className={styles.quiet}>{t("cardFetching", shortTarget(url))}</p>
			) : null}
			{error === undefined ? null : <p className={styles.error}>{error}</p>}
			{details?.preview ? (
				<Section title={t("previewHeading")}>
					<pre className={styles.preview} data-web-fetch-preview="">
						{details.preview}
					</pre>
				</Section>
			) : null}
		</div>
	);
}

function FetchStats({ details }: { readonly details: WebFetchDetails }) {
	const { t } = useMessages(messages);
	const { findQuery, matchCount, offset = 0, returnedChars, totalChars } = details;
	if (findQuery !== undefined && matchCount !== undefined)
		return <span className={styles.fact}>{t("cardMatches", matchCount, findQuery)}</span>;
	if (totalChars === undefined) return null;
	return (
		<span className={styles.fact}>
			{returnedChars === undefined
				? t("cardChars", compact(totalChars))
				: t("cardRange", offset, offset + returnedChars, totalChars)}
		</span>
	);
}

function Section({ title, children }: { readonly title: string; readonly children: ReactNode }) {
	return (
		<section className={styles.section}>
			<h4 className={styles.heading}>{title}</h4>
			{children}
		</section>
	);
}

function sourceWord(source: FetchSourceKind, t: (key: "sourceBrowser" | "sourceText") => string): string {
	switch (source) {
		case "html":
			return "HTML";
		case "browser":
			return t("sourceBrowser");
		case "pdf":
			return "PDF";
		case "github":
			return "GitHub";
		case "youtube":
			return "YouTube";
		case "text":
			return t("sourceText");
		case "json":
			return "JSON";
	}
}

/** The call's `details`, if the tool got as far as reporting any: a refused or cut call has none. */
function searchDetails(call: { readonly details?: JsonValue }): WebSearchDetails | undefined {
	const details = call.details as Partial<WebSearchDetails> | undefined;
	return details?.phase !== undefined && Array.isArray(details.queries) && Array.isArray(details.results)
		? (details as WebSearchDetails)
		: undefined;
}

function fetchDetails(call: { readonly details?: JsonValue }): WebFetchDetails | undefined {
	const details = call.details as Partial<WebFetchDetails> | undefined;
	return details?.phase !== undefined && typeof details.url === "string" ? (details as WebFetchDetails) : undefined;
}

function queriesOf(call: CardCall & { readonly details?: JsonValue }): readonly string[] {
	const details = searchDetails(call);
	if (details !== undefined && details.queries.length > 0) return details.queries;
	if (call.args.kind !== "object") return [];
	const { query, queries } = call.args.value;
	const many = Array.isArray(queries) ? queries : [];
	return [query, ...many].filter((each): each is string => typeof each === "string" && each.trim() !== "");
}

function fetchUrl(call: CardCall, details: WebFetchDetails | undefined): string | undefined {
	if (details !== undefined) return details.finalUrl ?? details.url;
	const url = call.args.kind === "object" ? call.args.value.url : undefined;
	return typeof url === "string" && url !== "" ? url : undefined;
}

/** `url` if it is safe to open: results and arguments come from the web and the model. */
function webAddress(url: string): string | undefined {
	const protocol = URL.parse(url)?.protocol;
	return protocol === "http:" || protocol === "https:" ? url : undefined;
}

function shortTarget(url: string): string {
	const parsed = URL.parse(url);
	const whole = parsed?.host
		? `${parsed.host.replace(/^www\./, "")}${parsed.pathname === "/" ? "" : parsed.pathname}`
		: url;
	return whole.length > TARGET_MAX ? `${whole.slice(0, TARGET_MAX - 1)}…` : whole;
}

/** Why a call without `details` failed: its output, else its error diagnostics. */
function failureText(call: ToolCall): string | undefined {
	if (call.status !== "error" && call.status !== "interrupted") return undefined;
	const text =
		call.output.trim() ||
		call.diagnostics
			.filter((each) => each.severity === "error")
			.map((each) => each.message)
			.join("\n");
	return text || undefined;
}

function seconds(ms: number | undefined): string | undefined {
	return ms === undefined ? undefined : `${(ms / 1000).toFixed(1)}s`;
}

function compact(count: number): string {
	return count < 1000 ? String(count) : `${(count / 1000).toFixed(1)}k`;
}
