// URL cleanup, result merging and citation markers for what the search providers return. Pure text functions.
import type { SearchResultItem } from "./contract.ts";

/** One citation a provider reported. Indices are UTF-16 offsets into the answer text it came with. */
export type CitationSpan = {
	readonly url: string;
	readonly title?: string;
	readonly startIndex?: number;
	readonly endIndex?: number;
	readonly citedText?: string;
};

const TRACKING_PARAM =
	/^(utm_.*|fbclid|gclid|dclid|msclkid|mc_cid|mc_eid|igshid|srsltid|_hsenc|_hsmi|ref_src|ref_url|si|trk)$/i;

/** `raw` without tracking parameters; `null` when it is no web address. */
export function cleanUrl(raw: string): string | null {
	let url: URL;
	try {
		url = new URL(raw.trim());
	} catch {
		return null;
	}
	if ((url.protocol !== "http:" && url.protocol !== "https:") || url.pathname.endsWith("/%")) return null;
	url.username = "";
	url.password = "";
	// Rewriting the query re-encodes it, which some servers notice: only when something goes.
	const tracking = [...url.searchParams.keys()].filter((name) => TRACKING_PARAM.test(name));
	for (const name of tracking) url.searchParams.delete(name);
	if (url.hash.startsWith("#:~:")) url.hash = "";
	return url.href;
}

export function domainOf(url: string): string {
	try {
		return new URL(url).hostname.replace(/^www\./, "");
	} catch {
		return url;
	}
}

/** A domain as a filter takes it, from what a person or a model writes: no scheme, path, leading dot or `www.`. */
export function normalizeDomain(entry: string): string {
	const host = entry
		.trim()
		.toLowerCase()
		.replace(/^[a-z]+:\/\//, "")
		.replace(/^[*.]+/, "")
		.split(/[/?#:]/)[0]!;
	return host.replace(/^www\./, "");
}

export function matchesDomainFilter(url: string, allowed?: readonly string[], blocked?: readonly string[]): boolean {
	const host = domainOf(url).toLowerCase();
	const within = (entry: string) => {
		const domain = normalizeDomain(entry);
		return domain !== "" && (host === domain || host.endsWith(`.${domain}`));
	};
	return !blocked?.some(within) && (!allowed?.length || allowed.some(within));
}

/** What OpenAI's search puts before a page's text: ids for citing it, a word limit, and dates. */
const SNIPPET_HEADER = /^\s*(?:cite(?:turn\d+[a-z]+\d+)+|\[wordlim:[^\]]*\]|(Published|Crawled):([^;\n]*);)/;

/** A snippet of OpenAI's search without its markup and header, and the publication date the header names. */
export function readOpenaiSnippet(raw: unknown): { snippet?: string; published?: string } {
	if (typeof raw !== "string") return {};
	// ChatGPT's citation markup, set off by private-use characters.
	let snippet = raw.replace(/\uE200cite[^\uE201]*\uE201/g, "").replace(/[\uE200-\uE20F]/g, "");
	let published: string | undefined;
	for (let header = SNIPPET_HEADER.exec(snippet); header; header = SNIPPET_HEADER.exec(snippet)) {
		if (header[1] === "Published") published = header[2]!.trim();
		snippet = snippet.slice(header[0].length);
	}
	return { snippet, ...(published ? { published } : {}) };
}

export function capSnippet(text: string | undefined, maxChars = 480): string | undefined {
	const flat = text?.replace(/\s+/g, " ").trim();
	if (!flat) return undefined;
	if (flat.length <= maxChars) return flat;
	// One character is the ellipsis's.
	const cut = flat.slice(0, maxChars - 1);
	const space = cut.lastIndexOf(" ");
	return `${(space > maxChars / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:.]+$/, "")}…`;
}

/** A provider's raw hit as a result; `null` without a usable address. */
export function toResultItem(raw: {
	readonly url?: unknown;
	readonly title?: unknown;
	readonly snippet?: unknown;
	readonly date?: unknown;
	readonly query?: string;
}): SearchResultItem | null {
	const url = typeof raw.url === "string" ? cleanUrl(raw.url) : null;
	if (url === null) return null;
	const domain = domainOf(url);
	const snippet = capSnippet(typeof raw.snippet === "string" ? raw.snippet : undefined);
	return {
		title: (typeof raw.title === "string" && raw.title.replace(/\s+/g, " ").trim()) || domain,
		url,
		domain,
		...(snippet === undefined ? {} : { snippet }),
		...(typeof raw.date === "string" && raw.date !== "" ? { date: raw.date } : {}),
		...(raw.query === undefined ? {} : { query: raw.query }),
	};
}

/** What makes two addresses the same page. */
export function pageKey(url: string): string {
	const parsed = new URL(cleanUrl(url) ?? url);
	return `${parsed.host.replace(/^www\./, "")}${parsed.pathname.replace(/\/+$/, "")}${parsed.search}`;
}

export function dedupeResults(items: readonly SearchResultItem[]): SearchResultItem[] {
	const pages = new Map<string, SearchResultItem>();
	for (const item of items) {
		const url = cleanUrl(item.url);
		if (url === null) continue;
		const key = pageKey(url);
		const first = pages.get(key);
		if (first === undefined) {
			pages.set(key, { ...item, url });
			continue;
		}
		const named = (title: string) => title !== "" && title !== first.domain && title !== first.url;
		const snippet = (item.snippet?.length ?? 0) > (first.snippet?.length ?? 0) ? item.snippet : first.snippet;
		const date = first.date ?? item.date;
		pages.set(key, {
			...first,
			title: named(first.title) || !named(item.title) ? first.title : item.title,
			...(snippet === undefined ? {} : { snippet }),
			...(date === undefined ? {} : { date }),
		});
	}
	return [...pages.values()];
}

/** One Markdown link: its label, then its address in angle brackets or bare, and an optional title. */
const LINK = String.raw`\[([^\[\]]*)\]\(\s*(?:<(https?:\/\/[^<>\n]+)>|(https?:\/\/(?:[^()\s]|\([^()\s]*\))+))(?:\s+(?:"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|\((?:\\[\s\S]|[^()\\])*\)))?\s*\)`;
/** A parenthesized run of Markdown links (how OpenAI writes its citations), or one link in a sentence. */
const LINKS = new RegExp(String.raw`[ \t]*\(\s*${LINK}(?:\s*[,;]?\s*${LINK})*\s*\)|${LINK}`, "gi");
const LINK_PARTS = new RegExp(LINK, "gi");
/** ChatGPT's own citation tokens, which mean nothing outside it. */
const CITATION_TOKENS = /\uE200[^\uE201]*\uE201|【[^】]*†[^】]*】/g;
const SOURCE_HEADING = /\n[ \t]*(?:#+[ \t]*|\*\*)?(?:sources|references)[ \t]*:?(?:\*\*)?[ \t]*:?[ \t]*\n/gi;

/** `text` without a list of sources the model appended itself: ours replaces it. */
export function stripSourceList(text: string): string {
	for (const heading of text.matchAll(SOURCE_HEADING)) {
		const rest = text.slice(heading.index + heading[0].length).split("\n");
		if (rest.every((line) => line.trim() === "" || /https?:\/\//.test(line))) return text.slice(0, heading.index);
	}
	return text;
}

type Cited = { readonly url: string; readonly title?: string };
type Edit = { start: number; end: number; cites: Cited[]; label: string };

/**
 * `text` with every citation as a `[n]` marker and the cited pages listed below it; without any citation, the list is
 * `sources`. Links the model wrote become markers too, and links to no web page, or to one `allowed` refuses, keep only
 * their words.
 */
export function formatCitedAnswer(
	text: string,
	annotations: readonly CitationSpan[],
	sources: readonly SearchResultItem[],
	allowed: (url: string) => boolean = () => true,
): { text: string; sources: SearchResultItem[] } {
	const body = stripSourceList(text);
	const edits: Edit[] = [];
	for (const match of body.matchAll(LINKS)) {
		const links = [...match[0].matchAll(LINK_PARTS)];
		const grouped = match[0].trimStart().startsWith("(");
		const label = grouped ? "" : links[0]![1]!;
		edits.push({
			start: match.index,
			end: match.index + match[0].length,
			cites: links.map((link) => ({ url: (link[2] ?? link[3])! })),
			// A label that only repeats the address says nothing beside its marker.
			label: /^(https?:\/\/|www\.)|^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(label) ? "" : label,
		});
	}
	for (const match of body.matchAll(CITATION_TOKENS)) {
		edits.push({ start: match.index, end: match.index + match[0].length, cites: [], label: "" });
	}

	const unplaced: Cited[] = [];
	for (const annotation of annotations) {
		let at = annotation.endIndex;
		if (at === undefined && annotation.citedText) {
			const found = body.indexOf(annotation.citedText);
			if (found >= 0) at = found + annotation.citedText.length;
		}
		if (at === undefined || at > body.length) {
			unplaced.push(annotation);
			continue;
		}
		const end = at;
		const from = annotation.startIndex ?? end;
		// An annotation that covers a link the model wrote is that link's citation.
		const link = edits.find((edit) => edit.end > edit.start && from < edit.end && end > edit.start);
		if (link !== undefined) {
			link.cites.push(annotation);
			continue;
		}
		while (at > 0 && /\s/.test(body[at - 1]!)) at--;
		const same = edits.find((edit) => edit.start === at && edit.end === at);
		if (same !== undefined) same.cites.push(annotation);
		else edits.push({ start: at, end: at, cites: [annotation], label: "" });
	}

	const known = new Map(dedupeResults(sources).map((source) => [pageKey(source.url), source]));
	const listed = new Map<string, { n: number; source: SearchResultItem }>();
	const number = ({ url, title }: Cited): number | undefined => {
		const item = toResultItem({ url, title });
		if (item === null || !allowed(item.url)) return undefined;
		const key = pageKey(item.url);
		let entry = listed.get(key);
		if (entry === undefined) {
			entry = { n: listed.size + 1, source: known.get(key) ?? item };
			listed.set(key, entry);
		}
		return entry.n;
	};

	let answer = "";
	let done = 0;
	for (const edit of edits.sort((a, b) => a.start - b.start || a.end - b.end)) {
		if (edit.start < done) continue;
		const numbers = new Set(edit.cites.map(number).filter((n) => n !== undefined));
		const markers = [...numbers].map((n) => `[${n}]`).join("");
		const spaced = edit.label !== "" || /^[ \t]*\(/.test(body.slice(edit.start, edit.end));
		answer += body.slice(done, edit.start) + edit.label + (spaced && markers !== "" ? " " : "") + markers;
		done = edit.end;
	}
	answer = (answer + body.slice(done)).trim();
	for (const cited of unplaced) number(cited);

	const cited = listed.size > 0 ? [...listed.values()].map((entry) => entry.source) : [...known.values()];
	if (cited.length === 0) return { text: answer, sources: [] };
	const list = cited.map((source, index) => `[${index + 1}] ${source.title} - ${source.url}`).join("\n");
	return { text: `${answer}\n\nSources:\n${list}`, sources: cited };
}
