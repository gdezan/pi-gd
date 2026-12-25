// `web_fetch`: reads one URL on this machine alone, with its cache, its browser fallback and paging.
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { isIP } from "node:net";
import { tmpdir } from "node:os";
import { promisify } from "node:util";
import { bool, int, obj, oneOf, opt, type Static, str } from "@earendil-works/pi-roam/v1";
import type { FetchSourceKind, Settings, WebFetchDetails } from "./contract.ts";
import { extractHtmlToMarkdown } from "./extract.ts";
import { assertSafeUrl, type LookupFn, MAX_FETCH_BYTES, safeFetch, tooLarge } from "./security.ts";
import { extractPdfBytes, type SpecialContent, tryFetchGithub, tryFetchYoutube } from "./special-handlers.ts";

const run = promisify(execFile);

const DEFAULT_LIMIT = 12_000;
const MIN_LIMIT = 500;
const MAX_LIMIT = 40_000;
const MAX_MATCHES = 20;
const MATCH_CONTEXT = 200;
const PREVIEW_CHARS = 400;
const CACHE_ENTRIES = 60;
const CACHE_CHARS = 20_000_000;
const BLOCKED_STATUSES = new Set([403, 429, 503]);
const CHALLENGE =
	/just a moment|enable javascript|verify(ing)? (that )?you(’|'| a)re (a )?human|checking your browser|attention required/i;

const HEADERS = {
	"user-agent": "Mozilla/5.0 (compatible; pi-roam-web-search/1.0)",
	accept: "text/html,application/xhtml+xml,text/markdown;q=0.9,text/plain;q=0.9,application/json;q=0.8,*/*;q=0.5",
	"accept-language": "en-US,en;q=0.9",
};

export class FetchCache {
	#entries = new Map<string, { readonly page: SpecialContent; readonly storedAt: number }>();
	#chars = 0;
	readonly #now: () => number;

	constructor(now: () => number = Date.now) {
		this.#now = now;
	}

	get size(): number {
		return this.#entries.size;
	}

	get(key: string, ttlMinutes: number): SpecialContent | undefined {
		const entry = this.#entries.get(key);
		if (!entry) return undefined;
		this.#delete(key);
		if (this.#now() - entry.storedAt >= ttlMinutes * 60_000) return undefined;
		// Put back at the end: the first entry is the one not used for longest.
		this.#entries.set(key, entry);
		this.#chars += entry.page.content.length;
		return entry.page;
	}

	set(key: string, page: SpecialContent): void {
		this.#delete(key);
		this.#entries.set(key, { page, storedAt: this.#now() });
		this.#chars += page.content.length;
		for (const oldest of this.#entries.keys()) {
			if (this.#entries.size <= CACHE_ENTRIES && this.#chars <= CACHE_CHARS) break;
			this.#delete(oldest);
		}
	}

	clear(): void {
		this.#entries.clear();
		this.#chars = 0;
	}

	#delete(key: string): void {
		const entry = this.#entries.get(key);
		if (!entry) return;
		this.#chars -= entry.page.content.length;
		this.#entries.delete(key);
	}
}

/** Each headless Chrome takes hundreds of MB, so only so many run at once. */
export class BrowserSemaphore {
	#running = 0;
	readonly #waiting: (() => void)[] = [];
	readonly limit: number;

	constructor(limit = 2) {
		this.limit = limit;
	}

	async run<T>(task: () => Promise<T>, signal?: AbortSignal): Promise<T> {
		signal?.throwIfAborted();
		if (this.#running < this.limit) this.#running++;
		else
			await new Promise<void>((resolve, reject) => {
				const wake = () => {
					signal?.removeEventListener("abort", abort);
					resolve();
				};
				const abort = () => {
					this.#waiting.splice(this.#waiting.indexOf(wake), 1);
					reject(signal?.reason);
				};
				this.#waiting.push(wake);
				signal?.addEventListener("abort", abort, { once: true });
			});
		try {
			return await task();
		} finally {
			const next = this.#waiting.shift();
			// The slot passes on to who waited, so the count stays.
			if (next) next();
			else this.#running--;
		}
	}
}

const browserSlots = new BrowserSemaphore();

export type BrowserOptions = {
	readonly allowedHosts: readonly string[];
	readonly timeoutMs: number;
	readonly signal?: AbortSignal | undefined;
	readonly lookupFn?: LookupFn | undefined;
};

/** The host and its `www.` twin, each only if it may be fetched. */
async function browserDomains(url: URL, opts: BrowserOptions): Promise<string[]> {
	const host = url.hostname;
	if (isIP(host.replace(/^\[|\]$/g, ""))) return [host];
	const twin = host.startsWith("www.") ? host.slice(4) : `www.${host}`;
	const allowed = await assertSafeUrl(`https://${twin}/`, opts.allowedHosts, opts.lookupFn).then(
		() => true,
		() => false,
	);
	return allowed ? [host, twin] : [host];
}

/** The loaded page's size: the larger of what came over the wire and what scripts made of it. */
const PAGE_BYTES =
	"Math.max(new TextEncoder().encode(document.documentElement?.outerHTML ?? '').length, " +
	"performance.getEntriesByType('navigation')[0]?.decodedBodySize || 0)";

export async function fetchWithAgentBrowser(
	rawUrl: string,
	opts: BrowserOptions,
): Promise<{ finalUrl: string; title: string; markdown: string }> {
	const { url, addresses } = await assertSafeUrl(rawUrl, opts.allowedHosts, opts.lookupFn);
	const domains = await browserDomains(url, opts);
	// Chrome resolves names itself: the rule sends the host and its `www.` twin to the address that was checked.
	const address = addresses.find((each) => isIP(each) === 4) ?? `[${addresses[0]}]`;
	const rule = isIP(url.hostname.replace(/^\[|\]$/g, ""))
		? undefined
		: `--host-resolver-rules=MAP *${url.hostname.replace(/^www\./, "")} ${address}`;
	const args = [process.env.AGENT_BROWSER_ARGS, rule].filter(Boolean).join("\n");
	return browserSlots.run(async () => {
		const session = `web-fetch-${randomUUID()}`;
		// The same flags and environment on every command: a change makes agent-browser start a new, blank browser.
		const flags = ["--session", session, "--allowed-domains", domains.join(","), "--idle-timeout", "60s"];
		if (args) flags.push("--args", args);
		const options = {
			cwd: tmpdir(),
			env: { ...process.env, AGENT_BROWSER_DEFAULT_TIMEOUT: String(opts.timeoutMs) },
			maxBuffer: MAX_FETCH_BYTES,
		};
		const timeout = AbortSignal.timeout(opts.timeoutMs);
		const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
		const command = async (...args: string[]) =>
			(await run("agent-browser", [...flags, ...args], { ...options, signal })).stdout;
		const data = async (...args: string[]) =>
			(JSON.parse(await command(...args, "--json")) as { data: Record<string, unknown> }).data;
		const value = async (what: "url" | "title") => String((await data("get", what))[what] ?? "");
		try {
			await command("open", url.href);
			// Lets scripts render. A page that never goes quiet is read as it is.
			await command("wait", "--load", "networkidle", "--timeout", "5000").catch(() => {});
			// `read`'s text can be small for a huge page: the page itself is held to the cap.
			if (Number((await data("eval", PAGE_BYTES)).result) > MAX_FETCH_BYTES)
				throw tooLarge("The page in the browser");
			const markdown = (await command("read")).trim();
			return { finalUrl: (await value("url")) || url.href, title: await value("title"), markdown };
		} catch (error) {
			opts.signal?.throwIfAborted();
			if (timeout.aborted) throw new Error(`The browser took more than ${opts.timeoutMs} ms`, { cause: error });
			// Only a command's failure is the browser's.
			if (!("cmd" in (error as object))) throw error;
			const failed = error as NodeJS.ErrnoException & { stderr?: string; stdout?: string };
			if (failed.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") throw tooLarge("The page in the browser");
			if (failed.code === "ENOENT")
				throw new Error("`agent-browser` is not installed on the machine Pi runs on", { cause: error });
			const said = `${failed.stderr ?? ""}\n${failed.stdout ?? ""}`.trim().split("\n").at(-1)?.replace(/^✗ /, "");
			throw new Error(`The browser failed: ${said || failed.message}`, { cause: error });
		} finally {
			await run("agent-browser", ["--session", session, "close"], { ...options, timeout: 5000 }).catch(() => {});
		}
	}, opts.signal);
}

export const WebFetchParams = obj({
	url: str({ min: 1, max: 4096 }),
	offset: opt(int({ min: 0 })),
	limit: opt(int({ min: MIN_LIMIT, max: MAX_LIMIT })),
	find: opt(str({ min: 1, max: 500 })),
	fresh: opt(bool()),
	render: opt(oneOf("auto", "http", "browser")),
});
export type WebFetchParams = Static<typeof WebFetchParams>;

export const WEB_FETCH_DESCRIPTION =
	"Reads one `url` as text, from this machine: web pages as Markdown of their main content, PDFs, JSON, plain text, " +
	"public GitHub repositories, files, issues and pull requests, and YouTube transcripts. Long content comes in pages: " +
	`\`offset\` (characters) and \`limit\` (default ${DEFAULT_LIMIT}, at most ${MAX_LIMIT}). \`find\` returns up to ` +
	`${MAX_MATCHES} excerpts around a literal text (ignoring case), from \`offset\` on, instead of a page. ` +
	"`render`: `auto` (default) uses headless Chrome only when a plain request reads nothing, `http` never, `browser` " +
	"always. `fresh` skips the cache. Local and private addresses are blocked unless the settings allow their host.";

export type FetchMatch = { offset: number; excerpt: string };

export const WebFetchOutput = obj({
	url: str(),
	finalUrl: str(),
	title: str(),
	source: opt(oneOf("html", "browser", "pdf", "github", "youtube", "text", "json")),
	totalChars: int(),
	offset: int(),
	content: str(),
	truncated: bool(),
	/** Where the next page starts, when there is one. */
	nextOffset: opt(int()),
	cached: bool(),
	matchCount: opt(int()),
	error: opt(str()),
});
export type WebFetchOutput = Static<typeof WebFetchOutput>;

export type WebFetchDeps = {
	readonly settings: Settings;
	readonly cache: FetchCache;
	readonly onProgress?: (details: WebFetchDetails) => void | Promise<void>;
	readonly lookupFn?: LookupFn;
	readonly browser?: typeof fetchWithAgentBrowser;
};

export type WebFetchResult = {
	output: string;
	structuredOutput: WebFetchOutput;
	details: WebFetchDetails;
	isError: boolean;
};

function decodeText(bytes: Uint8Array, contentType: string): string {
	const head = () => new TextDecoder("latin1").decode(bytes.subarray(0, 4096));
	const charset =
		/charset\s*=\s*["']?([\w.:-]+)/i.exec(contentType)?.[1] ??
		/<meta[^>]+charset\s*=\s*["']?([\w.:-]+)/i.exec(head())?.[1];
	try {
		return new TextDecoder(charset ?? "utf-8").decode(bytes);
	} catch {
		return new TextDecoder().decode(bytes);
	}
}

type Read = { page: SpecialContent; blocked?: string };

/** A response as text. `blocked` says why a browser might read more. */
async function readResponse(
	response: Awaited<ReturnType<typeof safeFetch>>,
	timeoutMs: number,
	signal: AbortSignal | undefined,
): Promise<Read> {
	const { bytes, contentType, finalUrl, status } = response;
	const url = new URL(finalUrl);
	const name = url.pathname.split("/").filter(Boolean).at(-1) ?? url.hostname;
	const type = contentType.split(";")[0]!.trim().toLowerCase();
	const page = (source: FetchSourceKind, content: string, title = name): SpecialContent => ({
		finalUrl,
		title,
		content,
		source,
	});
	const ok = status >= 200 && status < 300;
	const failed = `HTTP ${status}`;
	if (!ok && !BLOCKED_STATUSES.has(status)) throw new Error(failed);

	if (type === "application/pdf" || new TextDecoder().decode(bytes.subarray(0, 5)) === "%PDF-") {
		if (!ok) throw new Error(failed);
		const text = await extractPdfBytes(bytes, finalUrl, timeoutMs, signal);
		return { page: page("pdf", text || "(The PDF has no text: it may be scanned pages.)") };
	}
	const text = decodeText(bytes, contentType);
	const html = type === "text/html" || type === "application/xhtml+xml" || /^\s*<(!doctype html|html)\b/i.test(text);
	if (html) {
		const { title, markdown, isThinJsShell } = extractHtmlToMarkdown(text, finalUrl);
		const blocked = !ok ? failed : isThinJsShell ? "the page needs JavaScript" : undefined;
		return { page: page("html", markdown, title || name), ...(blocked && { blocked }) };
	}
	const blocked = ok ? undefined : failed;
	if (type === "application/json" || type.endsWith("+json")) {
		let pretty = text;
		try {
			pretty = JSON.stringify(JSON.parse(text), null, 2);
		} catch {
			// Not the JSON it says it is: read as it came.
		}
		return { page: page("json", pretty), ...(blocked && { blocked }) };
	}
	if (/^(image|audio|video|font)\//.test(type) && type !== "image/svg+xml")
		throw new Error(`Cannot read ${type} content as text`);
	if (bytes.subarray(0, 8000).includes(0)) throw new Error(`Cannot read ${type || "binary"} content as text`);
	return { page: page("text", text.trim()), ...(blocked && { blocked }) };
}

async function load(
	url: URL,
	render: NonNullable<WebFetchParams["render"]>,
	deps: WebFetchDeps,
	signal: AbortSignal | undefined,
	rendering: () => void | Promise<void>,
): Promise<SpecialContent> {
	const { settings, lookupFn } = deps;
	const { allowedHosts } = settings;
	const inBrowser = async (target: string): Promise<SpecialContent> => {
		await rendering();
		const { finalUrl, title, markdown } = await (deps.browser ?? fetchWithAgentBrowser)(target, {
			allowedHosts,
			timeoutMs: settings.browserTimeoutMs,
			signal,
			lookupFn,
		});
		return { finalUrl, title: title || new URL(finalUrl).hostname, content: markdown, source: "browser" };
	};
	if (render === "browser") return inBrowser(url.href);

	const http = { allowedHosts, timeoutMs: settings.httpTimeoutMs, signal, lookupFn };
	const special =
		(await tryFetchGithub(url, http)) ??
		(await tryFetchYoutube(url, { timeoutMs: settings.browserTimeoutMs, signal }));
	if (special) return special;

	const response = await safeFetch(url.href, { ...http, headers: HEADERS });
	const { page, blocked } = await readResponse(response, settings.httpTimeoutMs, signal);
	if (!blocked) return page;
	const readable = response.status < 300;
	let failure: string | undefined;
	if (render === "auto" && settings.browserFallback)
		try {
			const rendered = await inBrowser(response.finalUrl);
			const challenged = rendered.content.length < 600 && CHALLENGE.test(`${rendered.title}\n${rendered.content}`);
			// A refusing server often refuses the browser too, which cannot tell the status: only length tells.
			const needed = readable ? page.content.length : Math.max(500, page.content.length);
			if (!challenged && rendered.content.length > needed) return rendered;
			if (challenged) failure = "the site asks to prove a person is visiting";
		} catch (error) {
			signal?.throwIfAborted();
			failure = error instanceof Error ? error.message : String(error);
		}
	// What a plain request read beats nothing.
	if (readable && (page.content || !failure)) return page;
	throw new Error(failure ? `${blocked}; ${failure}` : blocked);
}

/** A cut that leaves no half of a surrogate pair. */
function boundary(text: string, at: number): number {
	const code = text.charCodeAt(at);
	return code >= 0xdc00 && code <= 0xdfff ? at - 1 : at;
}

/** Excerpts around the matches from `from` on; matches close together share one. */
function findExcerpts(content: string, find: string, from: number): { count: number; excerpts: FetchMatch[] } {
	const spans: { offset: number; start: number; end: number }[] = [];
	let count = 0;
	// Plain substring search: a pattern of the caller's over up to 10 MB of untrusted text could run for ever.
	// "İ" alone grows in lower case, which would move the offsets.
	const lower = (text: string) => text.replaceAll("İ", "i").toLowerCase();
	const hay = lower(content);
	const needle = lower(find);
	for (let at = hay.indexOf(needle, from); at >= 0; at = hay.indexOf(needle, at + needle.length)) {
		count++;
		const start = Math.max(0, at - MATCH_CONTEXT);
		const end = Math.min(content.length, at + needle.length + MATCH_CONTEXT);
		const last = spans.at(-1);
		if (last && start <= last.end && end - last.start <= 1600) last.end = Math.max(last.end, end);
		else if (spans.length < MAX_MATCHES) spans.push({ offset: at, start, end });
	}
	const excerpts = spans.map(({ offset, start, end }) => ({
		offset,
		excerpt: `${start > 0 ? "…" : ""}${content.slice(boundary(content, start), boundary(content, end))}${end < content.length ? "…" : ""}`,
	}));
	return { count, excerpts };
}

function present(page: SpecialContent, args: WebFetchParams) {
	const total = page.content.length;
	const offset = Math.min(args.offset ?? 0, total);
	const header = `# ${page.title}\nURL: ${page.finalUrl}\nSource: ${page.source}, ${total} characters`;
	if (args.find !== undefined) {
		const { count, excerpts } = findExcerpts(page.content, args.find, offset);
		const shown = excerpts.map((match) => `--- at offset ${match.offset} ---\n${match.excerpt}`).join("\n\n");
		const summary =
			count === 0
				? `No match for ${args.find}${offset ? ` from offset ${offset}` : ""}.`
				: `${count} match${count === 1 ? "" : "es"} for ${args.find}${offset ? ` from offset ${offset}` : ""}.`;
		const more =
			excerpts.length === MAX_MATCHES && count > MAX_MATCHES
				? `\n\n[Only the first matches are shown. For later ones, call again with offset=${excerpts.at(-1)!.offset + 1}.]`
				: "";
		return {
			output: `${header}\n\n${summary}${shown && `\n\n${shown}`}${more}`,
			content: shown,
			offset,
			truncated: false,
			matchCount: count,
		};
	}
	let end = Math.min(total, offset + (args.limit ?? DEFAULT_LIMIT));
	if (end < total) {
		// Ends at a line's end when one is near.
		const newline = page.content.lastIndexOf("\n", end - 1);
		end = newline > offset + (end - offset) * 0.8 ? newline + 1 : boundary(page.content, end);
	}
	const content = page.content.slice(offset, end);
	const footer =
		end < total
			? `\n\n[Characters ${offset} to ${end} of ${total} (totalChars). For more, call again with offset=${end}, or search with find.]`
			: offset >= total && total > 0
				? `\n\n[offset ${args.offset} is past the end: totalChars is ${total}.]`
				: "";
	return {
		output: `${header}\n\n${content || (total === 0 ? "(No readable text.)" : "")}${footer}`,
		content,
		offset,
		truncated: end < total,
		matchCount: undefined,
	};
}

export async function executeWebFetch(
	args: WebFetchParams,
	deps: WebFetchDeps,
	context?: { readonly abortSignal?: AbortSignal | undefined },
): Promise<WebFetchResult> {
	const startedAt = Date.now();
	const signal = context?.abortSignal;
	const render = args.render ?? "auto";
	const domain = URL.parse(args.url)?.hostname ?? "";
	const known = { url: args.url, domain, ...(args.find !== undefined && { findQuery: args.find }) };
	const progress = (more?: Partial<WebFetchDetails>) => deps.onProgress?.({ phase: "fetching", ...known, ...more });
	try {
		await progress();
		const { fetchCacheMinutes, allowedHosts } = deps.settings;
		// Checked before the cache too: a host may have left the allowed ones since its page was kept.
		const { url } = await assertSafeUrl(args.url, allowedHosts, deps.lookupFn);
		const key = `${render} ${url.href}`;
		const kept = args.fresh || fetchCacheMinutes === 0 ? undefined : deps.cache.get(key, fetchCacheMinutes);
		if (kept) await assertSafeUrl(kept.finalUrl, allowedHosts, deps.lookupFn);
		const page = kept ?? (await load(url, render, deps, signal, () => progress({ source: "browser" })));
		if (!kept && fetchCacheMinutes > 0 && page.content) deps.cache.set(key, page);

		const { output, content, offset, truncated, matchCount } = present(page, args);
		const found = {
			finalUrl: page.finalUrl,
			title: page.title,
			source: page.source,
			totalChars: page.content.length,
			offset,
			truncated,
			cached: kept !== undefined,
			...(matchCount !== undefined && { matchCount }),
		};
		return {
			output,
			structuredOutput: {
				url: args.url,
				content,
				...found,
				...(truncated && { nextOffset: offset + content.length }),
			},
			details: {
				phase: "done",
				...known,
				...found,
				returnedChars: content.length,
				durationMs: Date.now() - startedAt,
				preview:
					content.length > PREVIEW_CHARS ? `${content.slice(0, boundary(content, PREVIEW_CHARS))}…` : content,
			},
			isError: false,
		};
	} catch (error) {
		signal?.throwIfAborted();
		const message = error instanceof Error ? error.message : String(error);
		return {
			output: `web_fetch failed for ${args.url}: ${message}`,
			structuredOutput: {
				url: args.url,
				finalUrl: args.url,
				title: "",
				totalChars: 0,
				offset: 0,
				content: "",
				truncated: false,
				cached: false,
				error: message,
			},
			details: { phase: "error", ...known, error: message, durationMs: Date.now() - startedAt },
			isError: true,
		};
	}
}
