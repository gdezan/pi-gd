// The text side of cloning a project's repository, ported from T3 Code's rules: text only, no I/O.
export type Remote = { readonly name: string; readonly url: string };

const HELPER = /^[a-z][a-z0-9+.-]*::/i;

// Local paths such as GitButler's gb-local=. would give unrelated repositories one identity.
function isLocal(url: string): boolean {
	if (/^file:/i.test(url)) return true;
	if (/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) return false;
	if (/^[a-z]:[\\/]/i.test(url)) return true;
	// Git treats `host:path` as scp-style only when the colon precedes any slash.
	const colon = url.indexOf(":");
	const slash = url.search(/[\\/]/);
	return colon === -1 || (slash !== -1 && slash < colon);
}

function pathSegment(segment: string): string {
	try {
		// Lower case before encoding: lower-casing the escape `%C3%84` never reaches the `Ä` it names.
		return encodeURIComponent(decodeURIComponent(segment).toLowerCase()).toLowerCase();
	} catch {
		return segment.toLowerCase();
	}
}
const repositoryPath = (path: string) => path.split("/").map(pathSegment).join("/");

/** A non-ASCII host in punycode, as `URL` spells it for https; scp keeps it raw and ssh:// escapes it. */
function asciiHost(host: string): string {
	try {
		const decoded = decodeURIComponent(host);
		return /[^\p{ASCII}]/u.test(decoded) ? new URL(`https://${decoded}`).hostname : host;
	} catch {
		return host;
	}
}

/** The host and repository path a remote names, in lower case, without a port and with its `.git`. */
function hostAndPath(url: string): { host: string; path: string } | undefined {
	const normalized = url.replace(/\/+$/, "").toLowerCase();
	if (/^(?:ssh|https?|git):\/\//.test(normalized)) {
		try {
			const parsed = new URL(url.toLowerCase());
			const segments = repositoryPath(parsed.pathname).split("/").filter(Boolean);
			if (parsed.hostname && segments.length > 1) {
				return { host: asciiHost(parsed.hostname), path: segments.join("/") };
			}
		} catch {
			return undefined;
		}
	}
	// A userless one-letter prefix is a Windows drive, not an scp host.
	const scp = /^[a-z]:/.test(normalized)
		? null
		: /^(?:[^-@/\\:\s][^/\\:\s]*@)?(\[[0-9a-f:.]+\]|[^@:/\\\s[\]]+):\/?((?:[^/\s]| )+(?:\/+(?:[^/\s]| )+)+)$/i.exec(
				normalized,
			);
	const [, host, written] = scp ?? [];
	if (!host || !written) return undefined;
	const path = repositoryPath(written.replace(/\/+/g, "/"));
	if (!host.startsWith("[")) return { host: asciiHost(host), path };
	try {
		return { host: new URL(`ssh://${host}`).hostname, path };
	} catch {
		return undefined;
	}
}

/** `host/path` as the host itself names the repository, whatever its SSH address says. */
function spelledByHost(key: string): string {
	const azure = /^(ssh\.dev\.azure\.com|vs-ssh\.visualstudio\.com)\/v3\/([^/]+)\/([^/]+)\/([^/]+)$/u.exec(key);
	if (azure) {
		const [, host, organization, project, repository] = azure;
		return host === "ssh.dev.azure.com"
			? `dev.azure.com/${organization}/${project}/_git/${repository}`
			: `${organization}.visualstudio.com/${project}/_git/${repository}`;
	}
	// Azure takes a name as written, so its keys keep the `.git` other hosts drop.
	if (/^(?:(?:[^/]+\.)?dev\.azure\.com|[^/]+\.visualstudio\.com)\//.test(key)) return key;
	return key
		.replace(/^ssh\.github\.com\//, "github.com/")
		.replace(/^altssh\.gitlab\.com\//, "gitlab.com/")
		.replace(/^(?:alt)?ssh\.bitbucket\.org\/(?=[^/]+\/[^/]+$)/, "bitbucket.org/")
		.replace(/\.git$/, "")
		.replace(/\/+$/, "");
}

/** "host/owner/repo" in lower case, or undefined for a local or unreadable URL. */
export function repositoryKey(url: string): string | undefined {
	const trimmed = url.trim();
	if (isLocal(trimmed) || HELPER.test(trimmed)) return undefined;
	const named = hostAndPath(trimmed);
	if (named) return spelledByHost(`${named.host}/${named.path}`);
	// A key is shown and saved, so an unparsed URL keeps no password, query or fragment, and a user only over SSH.
	const lower = trimmed.replace(/\/+$/, "").toLowerCase();
	const parts = /^([a-z][a-z0-9+.-]*):\/\/(?:([^/?#]*)@)?([^?#]*)/.exec(lower);
	const [, scheme, userinfo = "", rest] = parts ?? [];
	const user = scheme === "ssh" ? userinfo.split(":", 1)[0] : "";
	return (parts ? `${scheme}://${user ? `${user}@` : ""}${rest}` : lower).replace(/\/+$/, "").replace(/\.git$/, "");
}

/**
 * The remote a repository is told by: origin, else the gh mark, else upstream, else the first by name. Input: the output
 * of git config --get-regexp '^remote\..*\.(url|gh-resolved)$'.
 */
export function repositoryRemote(config: string): Remote | undefined {
	const urls = new Map<string, string>();
	const marks: { name: string; value: string }[] = [];
	for (const line of config.split(/\r?\n/)) {
		const mark = /^remote\.([^ ]+)\.gh-resolved\s+(\S+)$/.exec(line.trim());
		if (mark) marks.push({ name: mark[1]!, value: mark[2]! });
		const [, name, url] = /^remote\.([^ ]+)\.url(?: (.*))?$/.exec(line) ?? [];
		if (!name) continue;
		// Git fetches from the first of several URLs, and an empty one clears those before it.
		if (!url) urls.delete(name);
		else if (!urls.has(name)) urls.set(name, url);
	}
	for (const [name, url] of urls) if (isLocal(url)) urls.delete(name);

	// `gh repo set-default` marks one remote with `base`, or with the OWNER/REPO of the repository it picked.
	const markedName = (): string | undefined => {
		const [mark, ...others] = marks.filter(({ name }) => urls.has(name));
		if (!mark || others.length > 0) return undefined;
		if (mark.value === "base") return mark.name;
		const host = repositoryKey(urls.get(mark.name)!)?.split("/")[0];
		const wanted = `${host}/${mark.value.toLowerCase()}`;
		return [...urls].find(([, url]) => repositoryKey(url) === wanted)?.[0];
	};
	const name = urls.has("origin")
		? "origin"
		: (markedName() ?? (urls.has("upstream") ? "upstream" : [...urls.keys()].sort((a, b) => a.localeCompare(b))[0]));
	return name === undefined ? undefined : { name, url: withoutLogin(urls.get(name)!) };
}

/**
 * The URL without a login (an ssh user such as git@ stays), and without a query or an HTTPS fragment, which can hold a
 * token.
 */
export function withoutLogin(url: string): string {
	const trimmed = url.trimStart();
	const helper = /^([a-z][a-z0-9+.-]*::)([\s\S]*)$/i.exec(trimmed);
	if (helper) return helper[1]! + withoutLogin(helper[2]!);
	const parts = /^([a-z][a-z0-9+.-]*:\/\/)([\s\S]*)$/i.exec(trimmed);
	if (!parts) return trimmed;
	const [, scheme = "", rest = ""] = parts;
	// A password may hold `/`, `?`, `#` and `@`, so it ends at the last `@`. `host:8443/a@b` is a port, not a login.
	const login = /^(?:[^/@]*:(?!\d*(?:\/|$))[\s\S]*|[^/]+)@/.exec(rest)?.[0] ?? "";
	const address = rest.slice(login.length);
	// Git reaches these schemes over SSH (`get_protocol` in connect.c compares them exactly), where `#` is in the path.
	if (!["ssh://", "git+ssh://", "ssh+git://"].includes(scheme)) return scheme + address.replace(/[?#].*/s, "");
	const user = login.slice(0, -1).split(":", 1)[0];
	return `${scheme}${user ? `${user}@` : ""}${address.replace(/\?.*/s, "")}`;
}

export type Protocol = "ssh" | "https";

type CloneUrl = {
	readonly protocol: Protocol;
	readonly user: string;
	readonly host: string;
	readonly path: string;
	readonly port: boolean;
	readonly scp: boolean;
};

// Userinfo may contain `@`; the last one before the first slash separates the host.
const SSH_URL = /^ssh:\/\/(?:([^/\s]*)@)?(\[[^\]@/\s]+\]|[^@:/\s]+)(:\d+)?\/(.+)$/;
const HTTPS_URL = /^https?:\/\/(?:([^/\s]*)@)?(\[[^\]@/\s]+\]|[^@:/\s]+)(:\d+)?\/(.+)$/;
const SCP_URL = /^(?:([^@/\s]+)@)?(\[[^\]@/\s]+\]|[^:/\s[\]]+):(?!\/\/)(.+)$/;

function cloneUrl(url: string): CloneUrl | undefined {
	const trimmed = url.trim();
	if (/^[a-z]:([/\\]|$)/i.test(trimmed)) return undefined;
	const ssh = SSH_URL.exec(trimmed);
	const full = ssh ?? HTTPS_URL.exec(trimmed);
	if (full) {
		const [, user = "", host = "", port, path = ""] = full;
		return { protocol: ssh ? "ssh" : "https", user, host, path, port: !!port, scp: false };
	}
	const scp = SCP_URL.exec(trimmed);
	if (!scp) return undefined;
	const [, user = "", host = "", path = ""] = scp;
	return { protocol: "ssh", user, host, path, port: false, scp: true };
}

/** True only for https://, ssh:// and scp-like URLs that are safe to give to git. */
export function mayClone(url: string): boolean {
	// A query or fragment can hold a token, and no repository's address needs one.
	if (/^[-\s]|^http:|^[a-z]:|\p{Cc}|[?#]/iu.test(url) || HELPER.test(url)) return false;
	const parsed = cloneUrl(url);
	if (!parsed) return false;
	// Git decodes an ssh:// address before ssh reads it, and ssh reads a leading `-` as an option.
	const read = (part: string) => (parsed.protocol === "ssh" && !parsed.scp ? part.replace(/%2d/gi, "-") : part);
	return ![parsed.user, parsed.host, parsed.scp ? parsed.path : ""].some((part) => /^\[?-/.test(read(part)));
}

export function protocolOf(url: string): Protocol | undefined {
	return cloneUrl(url)?.protocol;
}

// GitHub.com and GitLab.com serve SSH on port 443 from these hosts, so HTTPS fails there.
const SSH_ONLY_HOSTS: Readonly<Record<string, string>> = {
	"ssh.github.com": "github.com",
	"altssh.gitlab.com": "gitlab.com",
};

/** The same repository over the other protocol; undefined where it can't be written safely. */
export function overProtocol(url: string, protocol: Protocol): string | undefined {
	const parsed = cloneUrl(url);
	if (!parsed) return undefined;
	if (parsed.protocol === protocol) return url.trim();
	const { path, scp } = parsed;
	const host = parsed.host.toLowerCase();
	if (parsed.port || (scp && path.startsWith("/"))) return undefined;
	// Scp treats a raw URL query or fragment as part of the host or repository path.
	if (parsed.protocol === "https" && /[?#]/.test(url)) return undefined;
	// Azure's two transports use different hosts and put the repository marker in different places.
	const v3 = () => /^v3\/([^/?#]+)\/([^/?#]+)\/([^/?#]+)\/*$/.exec(path);
	if (protocol === "https" && host === "ssh.dev.azure.com") {
		const azure = v3();
		return azure ? `https://dev.azure.com/${azure[1]}/${azure[2]}/_git/${azure[3]}` : undefined;
	}
	if (protocol === "https" && host === "vs-ssh.visualstudio.com") {
		const azure = v3();
		return azure ? `https://${azure[1]}.visualstudio.com/${azure[2]}/_git/${azure[3]}` : undefined;
	}
	if (protocol === "ssh" && host === "dev.azure.com") {
		const azure = /^([^/?#]+)\/(?:([^/?#]+)\/)?_git\/([^/?#]+)\/*$/.exec(path);
		return azure ? `git@ssh.dev.azure.com:v3/${azure[1]}/${azure[2] ?? azure[3]}/${azure[3]}` : undefined;
	}
	const organization = /^([^.]+)\.visualstudio\.com$/i.exec(parsed.host)?.[1];
	if (protocol === "ssh" && organization) {
		const azure = /^(?:([^/?#]+)\/)?_git\/([^/?#]+)\/*$/i.exec(path.replace(/^DefaultCollection\//i, ""));
		return azure
			? `${organization}@vs-ssh.visualstudio.com:v3/${organization}/${azure[1] ?? azure[2]}/${azure[2]}`
			: undefined;
	}
	// Bitbucket Cloud serves SSH only from `ssh.bitbucket.org` and HTTPS only from `bitbucket.org`.
	const target = /^(?:(?:alt)?ssh\.)?bitbucket\.org$/.test(host)
		? protocol === "ssh"
			? "ssh.bitbucket.org"
			: "bitbucket.org"
		: ((protocol === "https" ? SSH_ONLY_HOSTS[host] : undefined) ?? parsed.host);
	// Scp paths are literal; URI paths use percent escapes.
	try {
		if (protocol === "ssh") return `git@${target}:${decodeURIComponent(path)}`;
		const encoded = scp
			? path.split("/").map(encodeURIComponent).join("/")
			: // Git sends an ssh:// path's space, `#`, `?` and lone `%` as typed.
				path.replace(/%(?![\da-f]{2})|[#? ]/gi, encodeURIComponent);
		return `https://${target}/${encoded}`;
	} catch {
		return undefined;
	}
}

/** "owner/repo" for people, in the URL's own case. */
export function repositoryName(url: string): string {
	const trimmed = url.trim();
	const address = /^(?:ssh|https?|git):\/\//i.test(trimmed) ? trimmed.split(/[?#]/, 1)[0]! : trimmed;
	const path =
		/^(?:[^@/:\s]+@[^:/\s]+:\/?|[^@:/\\\s]{2,}:(?!:)\/?|(?:ssh|https?|git):\/\/[^/\s]+\/)((?:[^/\s]+(?: +[^/\s]+)*\/)+[^/\s]+?(?: +[^/\s]+?)*)(?:\.git)?\/?$/iu.exec(
			address,
		)?.[1];
	return path?.trim() ?? folderName(url);
}

const UNSAFE_FOLDER = /^\.{1,2}$|[\\:*?"<>|\p{Cc}]|[ .]$/u;
const WINDOWS_DEVICE = /^(?:con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])(?: *\.| *$)/i;

/** The folder a clone gets by default, safe on Linux and Windows. */
export function folderName(url: string): string {
	const parsed = cloneUrl(url);
	// Git sends `#` in an ssh:// or scp path, so only https treats it as a fragment.
	const path = !parsed
		? url.trim()
		: parsed.scp
			? parsed.path
			: parsed.path.split(parsed.protocol === "ssh" ? "?" : /[?#]/, 1)[0]!;
	const last = path.split(/[/\\:]+/).findLast((segment) => segment.trim()) ?? "";
	const name = last.trim().replace(/\.git$/, "");
	return !name || UNSAFE_FOLDER.test(name) || WINDOWS_DEVICE.test(name) ? "repository" : name;
}

const PUBLIC_HOSTS = new Set(["github.com", "gitlab.com", "bitbucket.org", "codeberg.org"]);

/** An ssh remote as scheme, user, host and the rest. A leading `-` would be read by ssh as an option. */
function sshRemote(url: string): string[] | undefined {
	const trimmed = url.trim();
	const overSsh =
		/^[^-@/\\:\s][^/\\:\s]*@[^@:/]+:/.test(trimmed) ||
		/^ssh:\/\//i.test(trimmed) ||
		/^[^@:/\\\s-][^@:/\\\s]+:(?!:)\/?(?:[^/\s]| )+(?:\/+(?:[^/\s]| )+)*\/*$/u.test(trimmed);
	if (!overSsh) return undefined;
	return /^((?:ssh:\/\/)?)((?:[^-@/:][^@/:]*@)?)([A-Za-z0-9][A-Za-z0-9._-]*)([:/].*)$/su.exec(trimmed)?.slice(1);
}

/** The host an ssh alias needs resolving for (ssh -G), or undefined. */
export function aliasHost(url: string): string | undefined {
	const host = sshRemote(url)?.[2];
	return host === undefined || PUBLIC_HOSTS.has(host.toLowerCase()) ? undefined : host;
}

/** The URL with what `ssh -G` calls the host, or as it was when that name must not replace it. */
export function withHost(url: string, host: string): string {
	const [scheme, user, alias, rest] = sshRemote(url) ?? [];
	const name = host.trim().toLowerCase();
	// A dotted host may be a forge whose SSH endpoint has another name, so only a public forge replaces it.
	const replaces =
		alias !== undefined &&
		/^[a-z0-9][a-z0-9.-]*$/.test(name) &&
		!/^[\d.]+$/.test(name) &&
		name !== alias.toLowerCase() &&
		(!alias.includes(".") || PUBLIC_HOSTS.has(name));
	return replaces ? `${scheme}${user}${name}${rest}` : url;
}

export type Stage = "connecting" | "counting" | "receiving" | "resolving" | "checkout";
export type Progress = { readonly stage: Stage; readonly percent: number | null; readonly detail: string };

const STAGES: readonly (readonly [RegExp, Stage])[] = [
	[/^remote: (?:Enumerating|Counting|Compressing) objects/, "counting"],
	[/^Receiving objects/, "receiving"],
	[/^Resolving deltas/, "resolving"],
	[/^(?:Updating files|Checking out files|Filtering content)/, "checkout"],
];
// Linear on hostile remote output: the tail is trimmed in code, and `s` lets it span U+2028.
const PERCENT = /:\s+(\d+)%\s+\((\d+)\/(\d+)\)(.*)$/s;
// What git prints after the counts: how much has moved, and how fast. Anything else may be the server's own words.
const AMOUNT = /^\d+(?:\.\d+)? (?:bytes?|[KMGT]i?B)(?: \| \d+(?:\.\d+)? (?:bytes?|[KMGT]i?B)\/s)?$/;

/** One line of git clone --progress, split at \r and \n; undefined for a line that is no progress. */
export function progressOf(line: string): Progress | undefined {
	const trimmed = line.trim();
	const stage = STAGES.find(([prefix]) => prefix.test(trimmed))?.[1];
	if (!stage) return undefined;
	const match = PERCENT.exec(trimmed);
	const tail = (match?.[4] ?? "")
		.trimEnd()
		.replace(/, done\.$/, "")
		.trimEnd();
	if (!match || (tail && !tail.startsWith(","))) return { stage, percent: null, detail: "" };
	const detail = tail.slice(1).trim();
	return { stage, percent: Math.min(100, Number(match[1])), detail: AMOUNT.test(detail) ? detail : "" };
}

// SSH never got as far as a login: HTTPS may still get through.
const UNREACHABLE = /^ssh: (?:connect to host|Could not resolve hostname) /im;

/** Why git refused, from its stderr. */
export function refusalOf(stderr: string): "login" | "host-key" | "unreachable" | undefined {
	// Git's own lines and SSH's unprefixed refusals: `remote:` lines are the server's text.
	const said = stderr
		.split(/\r?\n/)
		.filter(
			(line) =>
				/^(?:fatal|error):|^\s*!\s/.test(line) ||
				UNREACHABLE.test(line) ||
				(!/^remote:/.test(line) &&
					/Permission denied \((?:publickey|password|keyboard-interactive)|Permission denied, please try again|Host key verification failed/i.test(
						line,
					)),
		)
		.join("\n");
	if (
		/authentication failed|could not read Username|could not read Password|permission denied \([a-z-]+(?:,[a-z-]+)*\)|permission denied, please try again/i.test(
			said,
		)
	)
		return "login";
	if (/host key verification failed/i.test(said)) return "host-key";
	return UNREACHABLE.test(said) ? "unreachable" : undefined;
}

// Git leaves quotes inside query tokens unescaped, so a quoted URL's query runs to the closing quote.
const QUOTED_URL_QUERY = /(['"])([a-z][a-z0-9+.-]*:\/\/[^\s?#]*)[?#].*\1(?=[\s:]|$)/gi;
const URL_QUERY = /\b([a-z][a-z0-9+.-]*:\/\/[^\s?#]*)[?#]\S*/gi;
// As `withoutLogin` reads a login; it goes first, for a password may hold what starts a query.
const URL_USERINFO = /\b([a-z][a-z0-9+.-]*:\/\/)(?:[^\s/@]*:(?!\d*(?:[/\s'"]|$))\S*|[^\s/]+)@/gi;

/** What people read of a failure: the last lines that are no progress, without logins, cut at 1000 characters. */
export function failureText(stderr: string): string {
	const last = stderr
		.split(/[\r\n]+/)
		.map((line) => line.trim())
		.filter((line) => line && !line.startsWith("Cloning into") && !progressOf(line))
		.slice(-4)
		.map((line) => line.replace(URL_USERINFO, "$1").replace(QUOTED_URL_QUERY, "$1$2$1").replace(URL_QUERY, "$1"))
		.join("\n");
	// The cut must not leave half of a surrogate pair.
	return last.slice(0, 1000).replace(/[\uD800-\uDBFF]$/, "") || "The repository could not be cloned.";
}

const ENV_FILE = /^(?:\.env(?:\..+)?|\.envrc|\.dev\.vars)$/;

/** Names chosen for copying at first: .env, .env.*, .envrc, .dev.vars. */
export function chosenAtFirst(path: string): boolean {
	return ENV_FILE.test(path.slice(path.lastIndexOf("/") + 1));
}
