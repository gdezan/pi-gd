// What a plain page request reads badly: PDFs (poppler), GitHub (its public API) and YouTube (yt-dlp).
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { FetchSourceKind } from "./contract.ts";
import { decodeEntities } from "./extract.ts";
import { type LookupFn, MAX_FETCH_BYTES, safeFetch, tooLarge } from "./security.ts";

const run = promisify(execFile);

export type SpecialContent = {
	readonly finalUrl: string;
	readonly title: string;
	readonly content: string;
	readonly source: FetchSourceKind;
};

export async function extractPdfBytes(
	bytes: Uint8Array,
	url: string,
	timeoutMs: number,
	signal?: AbortSignal,
): Promise<string> {
	const file = join(tmpdir(), `web-fetch-${randomUUID()}.pdf`);
	try {
		await writeFile(file, bytes, { mode: 0o600 });
		const { stdout } = await run("pdftotext", ["-layout", "-enc", "UTF-8", file, "-"], {
			timeout: timeoutMs,
			maxBuffer: MAX_FETCH_BYTES,
			signal,
		});
		return stdout
			.replace(/\f/g, "\n\n")
			.replace(/[ \t]+$/gm, "")
			.replace(/\n{3,}/g, "\n\n")
			.trim();
	} catch (error) {
		signal?.throwIfAborted();
		if ((error as NodeJS.ErrnoException).code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER")
			throw tooLarge("The PDF's text");
		if ((error as NodeJS.ErrnoException).code === "ENOENT")
			throw new Error("Reading a PDF needs `pdftotext` (poppler) on the machine Pi runs on", { cause: error });
		throw new Error(`pdftotext could not read the PDF at ${url}`, { cause: error });
	} finally {
		await rm(file, { force: true });
	}
}

export type SpecialOptions = {
	readonly allowedHosts: readonly string[];
	readonly timeoutMs: number;
	readonly signal?: AbortSignal | undefined;
	readonly lookupFn?: LookupFn | undefined;
};

const LANGUAGES: Readonly<Record<string, string>> = {
	cjs: "javascript",
	h: "c",
	hpp: "cpp",
	cc: "cpp",
	js: "javascript",
	kt: "kotlin",
	md: "markdown",
	mjs: "javascript",
	py: "python",
	rb: "ruby",
	rs: "rust",
	sh: "bash",
	ts: "typescript",
	yml: "yaml",
};

function fenced(code: string, language: string): string {
	let fence = "```";
	while (code.includes(fence)) fence += "`";
	return `${fence}${language}\n${code.replace(/\n$/, "")}\n${fence}`;
}

type GithubUser = { readonly login?: string } | null;
type GithubIssue = {
	readonly title: string;
	readonly state: string;
	readonly state_reason?: string | null;
	readonly draft?: boolean;
	readonly user: GithubUser;
	readonly labels: readonly { readonly name: string }[];
	readonly body: string | null;
	readonly comments: number;
	readonly created_at: string;
	readonly pull_request?: unknown;
};
type GithubComment = { readonly user: GithubUser; readonly created_at: string; readonly body: string | null };
type GithubPull = {
	readonly merged: boolean;
	readonly additions: number;
	readonly deletions: number;
	readonly changed_files: number;
	readonly commits: number;
	readonly base: { readonly label: string };
	readonly head: { readonly label: string };
};
type GithubRepo = {
	readonly full_name: string;
	readonly description: string | null;
	readonly language: string | null;
	readonly stargazers_count: number;
	readonly forks_count: number;
	readonly open_issues_count: number;
	readonly default_branch: string;
	readonly license: { readonly spdx_id: string } | null;
	readonly homepage: string | null;
	readonly archived: boolean;
	readonly topics?: readonly string[];
	readonly pushed_at: string;
};

const author = (user: GithubUser) => (user?.login ? `@${user.login}` : "unknown");
const day = (timestamp: string) => timestamp.slice(0, 10);
const prose = (markdown: string | null) => (markdown ?? "").replace(/<!--[\s\S]*?-->/g, "").trim();

async function githubGet(url: string, opts: SpecialOptions, accept: string): Promise<Uint8Array> {
	const { status, bytes } = await safeFetch(url, {
		...opts,
		headers: { accept, "user-agent": "pi-roam-web-search" },
	});
	if (status !== 200) throw new Error(`GitHub answered ${status}`);
	return bytes;
}

const githubJson = async <T>(path: string, opts: SpecialOptions): Promise<T> =>
	JSON.parse(
		new TextDecoder().decode(
			await githubGet(`https://api.github.com/repos/${path}`, opts, "application/vnd.github+json"),
		),
	) as T;

async function githubFile(url: URL, repo: string, ref: string[], opts: SpecialOptions): Promise<SpecialContent | null> {
	const rawUrl = `https://raw.githubusercontent.com/${repo}/${ref.join("/")}`;
	const bytes = await githubGet(rawUrl, opts, "*/*");
	const name = decodeURIComponent(ref.at(-1)!);
	const found = { finalUrl: url.href, title: `${repo}: ${name}` };
	if (new TextDecoder().decode(bytes.subarray(0, 5)) === "%PDF-")
		return { ...found, content: await extractPdfBytes(bytes, rawUrl, opts.timeoutMs, opts.signal), source: "pdf" };
	if (bytes.subarray(0, 8000).includes(0)) return null;
	const extension = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1).toLowerCase() : "";
	const code = new TextDecoder().decode(bytes);
	return { ...found, content: fenced(code, LANGUAGES[extension] ?? extension), source: "github" };
}

async function githubIssue(url: URL, repo: string, number: string, opts: SpecialOptions): Promise<SpecialContent> {
	const [issue, comments] = await Promise.all([
		githubJson<GithubIssue>(`${repo}/issues/${number}`, opts),
		githubJson<readonly GithubComment[]>(`${repo}/issues/${number}/comments?per_page=20`, opts),
	]);
	const pull = issue.pull_request ? await githubJson<GithubPull>(`${repo}/pulls/${number}`, opts) : undefined;
	const state = pull?.merged
		? "merged"
		: issue.draft
			? `${issue.state} (draft)`
			: issue.state_reason
				? `${issue.state} (${issue.state_reason.replace(/_/g, " ")})`
				: issue.state;
	const lines = [
		`# ${issue.title}`,
		"",
		`${pull ? "Pull request" : "Issue"} ${repo}#${number}`,
		`- State: ${state}`,
		`- Author: ${author(issue.user)}, opened ${day(issue.created_at)}`,
		...(issue.labels.length > 0 ? [`- Labels: ${issue.labels.map((label) => label.name).join(", ")}`] : []),
		...(pull
			? [
					`- Branches: ${pull.head.label} into ${pull.base.label}`,
					`- Changes: +${pull.additions} -${pull.deletions} in ${pull.changed_files} files, ${pull.commits} commits`,
				]
			: []),
		"",
		prose(issue.body) || "(No description.)",
	];
	if (comments.length > 0) {
		const shown =
			issue.comments > comments.length ? `first ${comments.length} of ${issue.comments}` : String(comments.length);
		lines.push("", `## Comments (${shown})`);
		for (const comment of comments)
			lines.push("", `### ${author(comment.user)}, ${day(comment.created_at)}`, "", prose(comment.body));
	}
	return {
		finalUrl: url.href,
		title: `${issue.title} (${repo}#${number})`,
		content: lines.join("\n"),
		source: "github",
	};
}

async function githubRepo(
	url: URL,
	repo: string,
	ref: string | undefined,
	opts: SpecialOptions,
): Promise<SpecialContent> {
	const query = ref ? `?ref=${ref}` : "";
	const [about, readme] = await Promise.all([
		githubJson<GithubRepo>(repo, opts),
		githubGet(`https://api.github.com/repos/${repo}/readme${query}`, opts, "application/vnd.github.raw+json").then(
			(bytes) => new TextDecoder().decode(bytes),
			// A repository need not have a README.
			() => "",
		),
	]);
	const facts = [
		about.language && `Language: ${about.language}`,
		`Stars: ${about.stargazers_count}`,
		`Forks: ${about.forks_count}`,
		`Open issues and pull requests: ${about.open_issues_count}`,
		about.license && `License: ${about.license.spdx_id}`,
		`Default branch: ${about.default_branch}`,
		`Last push: ${day(about.pushed_at)}`,
		about.homepage && `Homepage: ${about.homepage}`,
		about.topics?.length && `Topics: ${about.topics.join(", ")}`,
		about.archived && "Archived: yes",
	].filter(Boolean);
	const content = [
		`# ${about.full_name}${ref ? ` at ${decodeURIComponent(ref)}` : ""}`,
		about.description ?? "",
		facts.map((fact) => `- ${fact}`).join("\n"),
		"## README",
		readme.trim() || "(No README.)",
	]
		.filter(Boolean)
		.join("\n\n");
	return { finalUrl: url.href, title: about.full_name, content, source: "github" };
}

/** `null` for what this cannot read, the API's refusals among it: the caller fetches the page itself then. */
export async function tryFetchGithub(url: URL, opts: SpecialOptions): Promise<SpecialContent | null> {
	if (url.hostname !== "github.com" && url.hostname !== "www.github.com") return null;
	const [owner, name, kind, ...rest] = url.pathname.split("/").filter(Boolean);
	if (!owner || !name) return null;
	const repo = `${owner}/${name.replace(/\.git$/, "")}`;
	try {
		if (kind === undefined) return await githubRepo(url, repo, undefined, opts);
		if (kind === "tree" && rest.length === 1) return await githubRepo(url, repo, rest[0], opts);
		if (kind === "blob" && rest.length > 1) return await githubFile(url, repo, rest, opts);
		if ((kind === "issues" || kind === "pull") && rest.length === 1 && /^\d+$/.test(rest[0]!))
			return await githubIssue(url, repo, rest[0]!, opts);
		return null;
	} catch {
		opts.signal?.throwIfAborted();
		return null;
	}
}

function youtubeId(url: URL): string | undefined {
	const host = url.hostname.replace(/^(www|m|music)\./, "");
	const [first, second] = url.pathname.split("/").filter(Boolean);
	const id =
		host === "youtu.be"
			? first
			: host !== "youtube.com"
				? undefined
				: first === "watch"
					? url.searchParams.get("v")
					: first === "shorts" || first === "live"
						? second
						: undefined;
	return id && /^[\w-]{11}$/.test(id) ? id : undefined;
}

function clock(seconds: number): string {
	const pad = (value: number) => String(Math.floor(value)).padStart(2, "0");
	const hours = Math.floor(seconds / 3600);
	return `${hours ? `${hours}:` : ""}${pad((seconds % 3600) / 60)}:${pad(seconds % 60)}`;
}

/**
 * The words of a WebVTT file in paragraphs of about half a minute. Automatic captions roll: each cue repeats the line
 * before it, so a line that was just written is skipped.
 */
function transcript(vtt: string): string {
	const paragraphs: { at: number; lines: string[] }[] = [];
	let start: number | undefined;
	let last = "";
	for (const line of vtt.split(/\r?\n/)) {
		const timing = /^(?:(\d+):)?(\d\d):(\d\d)\.\d{3} --> /.exec(line);
		if (timing) start = Number(timing[1] ?? 0) * 3600 + Number(timing[2]) * 60 + Number(timing[3]);
		else if (line === "") start = undefined;
		else if (start !== undefined) {
			const text = decodeEntities(line.replace(/<[^>]*>/g, ""))
				.replace(/\s+/g, " ")
				.trim();
			if (text === "" || text === last) continue;
			last = text;
			const paragraph = paragraphs.at(-1);
			if (paragraph && start - paragraph.at < 30) paragraph.lines.push(text);
			else paragraphs.push({ at: start, lines: [text] });
		}
	}
	return paragraphs.map(({ at, lines }) => `[${clock(at)}] ${lines.join(" ")}`).join("\n");
}

type YoutubeInfo = {
	readonly title?: string;
	readonly channel?: string;
	readonly uploader?: string;
	readonly duration?: number;
	readonly upload_date?: string;
	readonly description?: string;
};

// Named one by one: a pattern like `en.*` also takes dozens of translations, which YouTube refuses with 429.
const SUBTITLE_LANGUAGES = ["en", "en-US", "en-GB", "en-orig"];

export async function tryFetchYoutube(
	url: URL,
	opts: { readonly timeoutMs: number; readonly signal?: AbortSignal | undefined },
): Promise<SpecialContent | null> {
	const id = youtubeId(url);
	if (!id) return null;
	const finalUrl = `https://www.youtube.com/watch?v=${id}`;
	const folder = await mkdtemp(join(tmpdir(), "web-fetch-yt-"));
	try {
		const args = [
			"--ignore-config",
			"--no-playlist",
			"--skip-download",
			"--no-warnings",
			"--no-cache-dir",
			// One subtitle track that fails must not lose the rest.
			"--ignore-errors",
			"--write-info-json",
			"--write-subs",
			"--write-auto-subs",
			"--sub-langs",
			SUBTITLE_LANGUAGES.join(","),
			"--sub-format",
			"vtt",
			"--socket-timeout",
			"15",
			"-o",
			"video",
			"--",
			finalUrl,
		];
		// It exits with an error although it wrote what matters, so the files tell.
		await run("yt-dlp", args, {
			cwd: folder,
			timeout: opts.timeoutMs,
			maxBuffer: MAX_FETCH_BYTES,
			signal: opts.signal,
		}).catch((error: NodeJS.ErrnoException) => {
			if (error.code === "ENOENT")
				throw new Error("Reading a YouTube transcript needs `yt-dlp` on the machine Pi runs on", { cause: error });
		});
		opts.signal?.throwIfAborted();
		const files = await readdir(folder);
		if (!files.includes("video.info.json")) return null;
		const readCapped = async (file: string) => {
			const path = join(folder, file);
			if ((await stat(path)).size > MAX_FETCH_BYTES) throw tooLarge("The video's data");
			return readFile(path, "utf8");
		};
		const info = JSON.parse(await readCapped("video.info.json")) as YoutubeInfo;
		const track = SUBTITLE_LANGUAGES.map((language) => `video.${language}.vtt`).find((file) => files.includes(file));
		const words = track ? transcript(await readCapped(track)) : "";
		const uploaded = info.upload_date?.replace(/^(\d{4})(\d\d)(\d\d)$/, "$1-$2-$3");
		const facts = [
			`Channel: ${info.channel ?? info.uploader ?? "unknown"}`,
			info.duration !== undefined && `Duration: ${clock(info.duration)}`,
			uploaded && `Uploaded: ${uploaded}`,
		].filter(Boolean);
		const title = info.title ?? `YouTube video ${id}`;
		const content = [
			`# ${title}`,
			facts.map((fact) => `- ${fact}`).join("\n"),
			info.description?.trim() ? `## Description\n\n${info.description.trim()}` : "",
			`## Transcript\n\n${words || "(No English subtitles.)"}`,
		]
			.filter(Boolean)
			.join("\n\n");
		return { finalUrl, title, content, source: "youtube" };
	} finally {
		await rm(folder, { recursive: true, force: true });
	}
}
