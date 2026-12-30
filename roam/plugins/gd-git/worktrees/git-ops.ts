// The git work of managed worktrees, on the machine that holds them: over its `ExecutionEnv`, so the server's cleanup
// and a session's worker run the same commands.
import { createHash, randomBytes } from "node:crypto";
import {
	appendedPath,
	BACKGROUND_CONTEXT,
	type Context,
	type FolderPath,
	invalid,
	lastName,
	parentPath,
} from "@earendil-works/pi-roam/v1";
import type { MachineHost } from "@earendil-works/pi-roam/v1/server/environments";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import { CommandFailed, Machine } from "../git.ts";
import { branchName } from "../plan.ts";
import type { BranchChoice, RepoBranches, WorktreePull } from "./contract.ts";
import { rememberPackages } from "./packages.ts";
import { setUpWorktree } from "./setup.ts";

export type Host = Pick<MachineHost, "env" | "home" | "platform">;

/** `ExecutionEnv.exec` timeouts are in seconds. */
const READ_S = 30;
const FETCH_S = 15;
const GH_S = 15;
/** A large checkout and its hooks take minutes. */
const CHECKOUT_S = 15 * 60;
const AT_ONCE = 16;

/** Nothing waits on a prompt or a window, and git answers in the words this code reads. */
const QUIET = { GIT_OPTIONAL_LOCKS: "0", GCM_INTERACTIVE: "never", SSH_ASKPASS_REQUIRE: "never", LANGUAGE: "C" };

export const run = (at: Machine, argv: readonly string[], context: Context, timeout = READ_S) =>
	at.run(argv, context, { timeout, env: QUIET });

export async function must(at: Machine, args: readonly string[], context: Context, timeout = READ_S): Promise<string> {
	const argv = ["git", ...args];
	const output = await run(at, argv, context, timeout);
	if (output.exitCode !== 0) throw new CommandFailed(argv, output);
	return output.stdout;
}

/** One line git answers, or `undefined` when it says no. */
export async function line(at: Machine, args: readonly string[], context: Context): Promise<string | undefined> {
	const { exitCode, stdout } = await run(at, ["git", ...args], context);
	return exitCode === 0 ? stdout.trim() : undefined;
}

const hasRef = async (at: Machine, ref: string, context: Context) =>
	(await line(at, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], context)) !== undefined;

export const exists = async (env: ExecutionEnv, path: string, context: Context) => {
	const found = await env.exists(path, context);
	if (!found.ok) throw found.error;
	return found.value;
};

/** A worktree is there with its `.git` file: a folder without one is only what a removal left. */
export const isCheckedOut = (env: ExecutionEnv, path: string, context: Context) =>
	exists(env, appendedPath(path, ".git")!, context);

type Repo = { readonly root: FolderPath; readonly current: string; readonly defaultBranch: string };

/** The repository `folder` is part of; `undefined` for one that is in none, or only lies untracked inside one. */
export async function repositoryOf(env: ExecutionEnv, folder: string, context: Context): Promise<Repo | undefined> {
	if (!(await exists(env, folder, context))) throw invalid("args", `git: there is no folder ${folder}`);
	const at = new Machine(env, folder);
	const top = await line(at, ["rev-parse", "--show-toplevel"], context);
	if (top === undefined) return undefined;
	// A home directory that is a repository of its own would otherwise take every folder below it.
	const prefix = await line(at, ["rev-parse", "--show-prefix"], context);
	if (prefix && !(await line(at, ["ls-files", "--", "."], context))) return undefined;
	const common = await line(at, ["rev-parse", "--path-format=absolute", "--git-common-dir"], context);
	const main = common !== undefined && lastName(common) === ".git" ? parentPath(common)! : top;
	const placed = await env.canonicalPath(main, context);
	if (!placed.ok) throw placed.error;
	const root = placed.value as FolderPath;
	const current = (await line(at, ["branch", "--show-current"], context)) ?? "";
	return { root, current, defaultBranch: await defaultBranchOf(at, current, context) };
}

async function defaultBranchOf(at: Machine, current: string, context: Context): Promise<string> {
	const onOrigin = await originDefault(at, context);
	if (onOrigin !== undefined) return onOrigin;
	for (const name of ["main", "master"]) if (await hasRef(at, `refs/heads/${name}`, context)) return name;
	return current;
}

const originDefault = async (at: Machine, context: Context) =>
	(await line(at, ["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"], context))?.replace(
		"refs/remotes/origin/",
		"",
	);

/**
 * The newest commit of the work the project accepted, as origin says it. No local branch tells: a ticket can make one of
 * any name from any work, and the next ticket would take it for the default.
 */
async function acceptedTip(at: Machine, context: Context): Promise<string | undefined> {
	const name = await originDefault(at, context);
	if (name === undefined) return undefined;
	return line(at, ["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${name}^{commit}`], context);
}

const NO_REPOSITORY: RepoBranches = {
	isGitRepo: false,
	repoRoot: "",
	currentBranch: "",
	defaultBranch: "",
	dirty: false,
	branches: [],
};

export async function inspectBranches(host: Host, folder: string, context: Context): Promise<RepoBranches> {
	const repo = await repositoryOf(host.env, folder, context);
	if (repo === undefined) return NO_REPOSITORY;
	const at = new Machine(host.env, folder);
	const [refs, status] = await Promise.all([
		must(
			at,
			["for-each-ref", "--sort=-committerdate", "--format=%(refname)", "refs/heads", "refs/remotes/origin"],
			context,
		),
		must(at, ["status", "--porcelain"], context),
	]);
	const refNames = refs.split("\n");
	const under = (prefix: string) =>
		new Set(refNames.filter((ref) => ref.startsWith(prefix)).map((ref) => ref.slice(prefix.length)));
	const local = under("refs/heads/");
	const remote = under("refs/remotes/origin/");
	remote.delete("HEAD");
	// Newest first, as git sorted them.
	const names = [...new Set(refNames.map((ref) => ref.replace(/^refs\/(heads|remotes\/origin)\//, "")))].filter(
		(name) => local.has(name) || remote.has(name),
	);
	const branches: BranchChoice[] = [];
	for (let from = 0; from < names.length; from += AT_ONCE)
		branches.push(
			...(await Promise.all(
				names.slice(from, from + AT_ONCE).map(async (name) => {
					const hasLocal = local.has(name);
					const hasRemote = remote.has(name);
					const range = `refs/heads/${name}...refs/remotes/origin/${name}`;
					const counts =
						hasLocal && hasRemote
							? await line(at, ["rev-list", "--left-right", "--count", range], context)
							: undefined;
					const [behind = 0, ahead = 0] = (counts ?? "").split(/\s+/).filter(Boolean).map(Number);
					return {
						name,
						isDefault: name === repo.defaultBranch,
						current: name === repo.current,
						hasLocal,
						hasRemote,
						remoteAhead: ahead,
						remoteBehind: behind,
					};
				}),
			)),
		);
	const rank = (branch: BranchChoice) => (branch.current ? 0 : branch.isDefault ? 1 : 2);
	return {
		isGitRepo: true,
		repoRoot: repo.root,
		currentBranch: repo.current,
		defaultBranch: repo.defaultBranch,
		dirty: status.trim() !== "",
		branches: branches.sort((a, b) => rank(a) - rank(b)),
	};
}

/** `wanted` as a branch name no local or remote branch takes (T3 Code's `resolveAvailableBranchName`). */
export async function freeBranchName(
	env: ExecutionEnv,
	folder: string,
	wanted: string,
	context: Context,
): Promise<string> {
	const at = new Machine(env, folder);
	const refs = await must(at, ["for-each-ref", "--format=%(refname)", "refs/heads", "refs/remotes/origin"], context);
	// Loose refs can live on a case-insensitive file system.
	const taken = new Set(
		refs
			.split("\n")
			.filter(Boolean)
			.map((ref) => ref.replace(/^refs\/(heads|remotes\/origin)\//, "").toLowerCase()),
	);
	const parents = (name: string) =>
		name
			.split("/")
			.map((_, at, parts) => parts.slice(0, at).join("/"))
			.slice(1);
	// A branch nested under a name blocks it as surely as one with the name.
	const blocked = new Set([...taken, ...[...taken].flatMap(parents)]);
	// An ancestor branch blocks every name beneath it, so flatten to a sibling.
	const name = parents(wanted.toLowerCase()).some((parent) => taken.has(parent))
		? wanted.replaceAll("/", "-")
		: wanted;
	let free = name;
	for (let suffix = 1; blocked.has(free.toLowerCase()); suffix++) free = `${name}-${suffix}`;
	return free;
}

/** Links one env file into a worktree, or copies it where no link can be made (Windows without the right). */
async function share(host: Host, source: string, target: string, context: Context): Promise<"linked" | "copied"> {
	const at = new Machine(host.env, host.home);
	const link =
		host.platform === "windows"
			? [
					"powershell",
					"-NoProfile",
					"-NonInteractive",
					"-Command",
					"New-Item -ItemType SymbolicLink -Path $env:PI_GD_LINK -Target $env:PI_GD_TARGET -ErrorAction Stop",
				]
			: ["ln", "-s", "--", source, target];
	const linked = await at.run(link, context, { timeout: READ_S, env: { PI_GD_LINK: target, PI_GD_TARGET: source } });
	if (linked.exitCode === 0) return "linked";
	if (host.platform === "windows") {
		const bytes = await host.env.readBinaryFile(source, context);
		if (!bytes.ok) throw bytes.error;
		const written = await host.env.writeFile(target, bytes.value, context);
		if (!written.ok) throw written.error;
	} else await at.must(["cp", "-p", "--", source, target], context, { timeout: READ_S });
	return "copied";
}

/**
 * Gives a worktree the main checkout's ignored `.env` files, which git leaves behind. Nothing there is overwritten, and
 * a file the worktree would not ignore is left out: it would show as a change, ready to be committed.
 */
async function shareEnvFiles(host: Host, root: string, path: string, context: Context) {
	const listed = await must(
		new Machine(host.env, root),
		[
			"ls-files",
			"--others",
			"--ignored",
			"--exclude-standard",
			"--directory",
			"-z",
			"--",
			":(glob)**/.env",
			":(glob)**/.env.*",
		],
		context,
	);
	const files = listed
		.split("\0")
		.filter((file) => /(^|\/)\.env(\.[^/]*)?$/.test(file) && !file.split("/").includes("node_modules"));
	const made = { linked: 0, copied: 0 };
	for (const file of files) {
		const target = appendedPath(path, file)!;
		if (await exists(host.env, target, context)) continue;
		if ((await line(new Machine(host.env, path), ["check-ignore", "--quiet", "--", file], context)) === undefined)
			continue;
		const parent = await host.env.createDir(parentPath(target)!, { recursive: true }, context);
		if (!parent.ok) throw parent.error;
		made[await share(host, appendedPath(root, file)!, target, context)]++;
	}
	return { envSymlinked: made.linked, envCopied: made.copied };
}

export type NewWorktree = {
	/** A folder of the repository it is made from. */
	readonly repoPath: string;
	/** Left out: the default branch, else the one checked out there. */
	readonly baseBranch?: string | undefined;
	readonly startFromOrigin?: boolean | undefined;
	/** Left out: a temporary name. */
	readonly branch?: string | undefined;
	/** Runs the project's own setup too, where the project accepted the start's commit; a worktree whose setup fails is taken back. */
	readonly setUp?: boolean | undefined;
	/** Its folder's name and temporary branch follow from this, so git itself refuses a second one for the same id. */
	readonly id?: string | undefined;
};

export async function createWorktree(
	host: Host,
	{ repoPath, baseBranch, startFromOrigin = true, branch: named, setUp = false, id }: NewWorktree,
	context: Context,
) {
	const { env } = host;
	const repo = await repositoryOf(env, repoPath, context);
	if (repo === undefined) throw invalid("args", `git: ${repoPath} is in no git repository`);
	const at = new Machine(env, repoPath);
	const begun = id === undefined ? undefined : await begunFor(host, repoPath, id, context);
	// Whether it was set up, and whose it is by now, nobody knows.
	if (begun !== undefined)
		throw invalid(
			"args",
			`git: an earlier start left an unfinished worktree at ${begun.path}, on branch ${begun.branch}. Nothing was changed. If nothing in it is needed, remove both (\`git worktree remove --force\`, then \`git branch -D\`) and start again.`,
		);
	const base = baseBranch ?? (repo.defaultBranch || repo.current || "HEAD");
	if (base !== "HEAD" && (await line(at, ["check-ref-format", "--branch", base], context)) === undefined)
		throw invalid("args", `git: ${base} is no branch name`);
	if (named !== undefined && (await hasRef(at, `refs/heads/${named}`, context)))
		throw invalid("args", `git: there is a branch ${named} already`);

	const local = `refs/heads/${base}`;
	const remote = `refs/remotes/origin/${base}`;
	let fetched = false;
	if (startFromOrigin && base !== "HEAD" && (await line(at, ["remote", "get-url", "origin"], context)) !== undefined) {
		try {
			await must(at, ["fetch", "--no-tags", "origin", base], context, FETCH_S);
			fetched = await hasRef(at, remote, context);
		} catch (error) {
			// Offline, or the remote has no such branch: the local one serves.
			context.abortSignal?.throwIfAborted();
			if (!(error instanceof CommandFailed)) throw error;
		}
	}
	let start = fetched ? remote : (await hasRef(at, local, context)) ? local : undefined;
	start ??= (await hasRef(at, remote, context)) ? remote : undefined;
	if (start === undefined && baseBranch !== undefined) throw invalid("args", `git: there is no branch ${base}`);
	const from = { root: repo.root, base, start: start ?? "HEAD", branch: named, setUp, short: id && shortOf(id) };
	return { ...(await addWorktree(host, from, context)), fetchedRemote: fetched };
}

const worktreesFolder = ({ home }: Host, repoRoot: string) => {
	const slug =
		lastName(repoRoot)
			.replace(/[^A-Za-z0-9._-]+/g, "-")
			.replace(/^[.-]+/, "") || "repository";
	return appendedPath(home, `.pi/worktrees/${slug}`)!;
};

const shortOf = (id: string) => createHash("sha256").update(id).digest("hex").slice(0, 12);

/** What is there of the worktree made for `id`: its folder or its branch, finished or not. */
export async function begunFor(host: Host, repoPath: string, id: string, context: Context) {
	const repo = await repositoryOf(host.env, repoPath, context);
	if (repo === undefined) return undefined;
	const short = shortOf(id);
	const path = appendedPath(worktreesFolder(host, repo.root), short)!;
	const branch = `pi/${short}`;
	const listed = (await worktreesIn(host, repo.root, context)).find((each) => lastName(each.path) === short);
	const isThere =
		listed !== undefined ||
		(await exists(host.env, path, context)) ||
		(await hasRef(new Machine(host.env, repo.root), `refs/heads/${branch}`, context));
	return isThere ? { path, branch: listed?.branch ?? branch } : undefined;
}

/** For a subagent: from the commit checked out in `folder`, on a branch of its name. `undefined`: there is no commit. */
export async function createWriterWorktree(
	host: Host,
	{ folder, name }: { readonly folder: string; readonly name: string },
	context: Context,
) {
	const { env } = host;
	const repo = await repositoryOf(env, folder, context);
	if (repo === undefined) return undefined;
	const start = await line(new Machine(env, folder), ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"], context);
	if (start === undefined) return undefined;
	const branch = await freeBranchName(env, repo.root, branchName(name), context);
	const from = { root: repo.root, base: repo.current || "HEAD", start, branch, setUp: true };
	return { ...(await addWorktree(host, from, context)), start };
}

async function addWorktree(
	host: Host,
	{
		root: repoRoot,
		base,
		start,
		branch: named,
		setUp,
		short: given,
	}: {
		readonly root: FolderPath;
		readonly base: string;
		readonly start: string;
		readonly branch: string | undefined;
		readonly setUp: boolean;
		readonly short?: string | undefined;
	},
	context: Context,
) {
	const { env } = host;
	const parent = worktreesFolder(host, repoRoot);
	const short = given ?? randomBytes(4).toString("hex");
	let path = appendedPath(parent, short)!;
	for (let n = 2; given === undefined && (await exists(env, path, context)); n++)
		path = appendedPath(parent, `${short}-${n}`)!;
	const made = await env.createDir(parent, { recursive: true }, context);
	if (!made.ok) throw made.error;
	const branch =
		named ?? (given === undefined ? await freeBranchName(env, repoRoot, `pi/${short}`, context) : `pi/${short}`);
	const root = new Machine(env, repoRoot);
	// Before the new branch is there: it may take the default branch's name.
	const accepted = setUp ? await acceptedTip(root, context) : undefined;
	let added = false;
	try {
		await must(root, ["worktree", "add", "--no-track", "-b", branch, "--", path, start], context, CHECKOUT_S);
		added = true;
		const placed = await env.canonicalPath(path, context);
		if (!placed.ok) throw placed.error;
		const place = { repoRoot, path: placed.value as FolderPath };
		const isAccepted = ["merge-base", "--is-ancestor", "HEAD", accepted ?? ""];
		const trusted =
			accepted !== undefined && (await line(new Machine(env, place.path), isAccepted, context)) !== undefined;
		// Before the env files: a setup that writes one would write through its link into the main checkout.
		const setup = setUp ? await setUpWorktree(host, { ...place, trusted }, context) : undefined;
		// Without the record the worktree works all the same, and only stays after its merge.
		if (setup?.ran) await rememberPackages(env, place.path, context).catch(() => undefined);
		const shared = await shareEnvFiles(host, repoRoot, place.path, context);
		context.abortSignal?.throwIfAborted();
		return {
			...place,
			branch,
			baseBranch: base,
			setup,
			...shared,
		};
	} catch (error) {
		// A post-checkout hook can fail after Git registered the worktree. A branch alone may be someone else's.
		if (!added) {
			const listed = await worktreesIn(host, repoRoot, BACKGROUND_CONTEXT).catch(() => []);
			added = listed.some((each) => each.path === path && each.branch === branch);
		}
		if (added) await discardWorktree(host, { repoRoot, path, branch });
		throw error;
	}
}

/** A path as git writes it, in the machine's own form. */
export const nativePath = ({ platform }: Pick<Host, "platform">, path: string) =>
	platform === "windows" ? path.replaceAll("/", "\\") : path;

/** Every worktree git knows in the repository, also one whose folder is gone. `branch` is `undefined` for a detached one. */
export async function worktreesIn({ env, platform }: Host, repoRoot: string, context: Context) {
	const list = await must(new Machine(env, repoRoot), ["worktree", "list", "--porcelain", "-z"], context);
	return list
		.split("\0\0")
		.filter(Boolean)
		.map((record) => {
			const field = (name: string) =>
				record
					.split("\0")
					.find((each) => each.startsWith(`${name} `))
					?.slice(name.length + 1);
			const path = field("worktree") ?? "";
			return {
				path: nativePath({ platform }, path),
				branch: field("branch")?.replace(/^refs\/heads\//, ""),
			};
		});
}

/** Takes back a worktree nobody has seen: its folder and its new branch. */
export async function discardWorktree(
	{ env }: Host,
	{ repoRoot, path, branch }: { readonly repoRoot: string; readonly path: string; readonly branch: string },
) {
	const root = new Machine(env, repoRoot);
	await env.remove(path, { recursive: true, force: true }, BACKGROUND_CONTEXT);
	await run(root, ["git", "worktree", "remove", "--force", "--", path], BACKGROUND_CONTEXT);
	await run(root, ["git", "branch", "-D", "--", branch], BACKGROUND_CONTEXT);
}

export type Inspected = {
	/** Its folder is there. */
	readonly exists: boolean;
	readonly dirty: boolean;
	readonly dirtyCount: number;
	readonly pull: WorktreePull | null;
	/** The pull request is merged, and its head is the commit checked out. */
	readonly headMerged: boolean;
};

export const GONE: Inspected = { exists: false, dirty: false, dirtyCount: 0, pull: null, headMerged: false };

/** The number of changed and untracked files in a checkout. */
export async function changesIn(env: ExecutionEnv, path: string, context: Context): Promise<number> {
	const status = await must(new Machine(env, path), ["status", "--porcelain", "--untracked-files=all"], context);
	return status.split("\n").filter(Boolean).length;
}

export async function inspectWorktree(
	{ env }: Host,
	{ path, branch }: { readonly path: string; readonly branch: string },
	context: Context,
	withPull = true,
): Promise<Inspected> {
	if (!(await isCheckedOut(env, path, context))) return GONE;
	const at = new Machine(env, path);
	const dirtyCount = await changesIn(env, path, context);
	if (!withPull) return { exists: true, dirty: dirtyCount > 0, dirtyCount, pull: null, headMerged: false };
	const current = (await line(at, ["branch", "--show-current"], context)) || branch;
	const pull = await pullOf(at, current, context);
	return { exists: true, dirty: dirtyCount > 0, dirtyCount, ...pull };
}

/** The branch's pull request, where `gh` can tell. */
async function pullOf(at: Machine, branch: string, context: Context) {
	const none = { pull: null, headMerged: false };
	if ((await line(at, ["remote"], context)) === "") return none;
	try {
		const fields = "number,url,state,mergedAt,headRefOid";
		const { exitCode, stdout } = await run(at, ["gh", "pr", "view", branch, "--json", fields], context, GH_S);
		if (exitCode !== 0) return none;
		const { number, url, state, mergedAt, headRefOid } = JSON.parse(stdout) as Record<string, unknown>;
		if (typeof number !== "number" || typeof url !== "string") return none;
		const merged = state === "MERGED" || typeof mergedAt === "string";
		const headMerged = merged && headRefOid === (await line(at, ["rev-parse", "HEAD"], context));
		return { pull: { number, url, merged }, headMerged };
	} catch {
		// No gh, or an answer that is none.
		context.abortSignal?.throwIfAborted();
		return none;
	}
}

/** Removes a worktree's folder, or forgets one already gone. Its branch stays. */
export async function removeWorktree(
	host: Host,
	place: { readonly repoRoot: string; readonly path: string },
	how: { readonly force: boolean },
	context: Context,
): Promise<void> {
	const { env } = host;
	const { repoRoot, path } = place;
	// Only this one is forgotten: `git worktree prune` would also drop one on a drive that is away.
	if (!(await isCheckedOut(env, path, context))) {
		if (await exists(env, repoRoot, context))
			await run(new Machine(env, repoRoot), ["git", "worktree", "remove", "--force", "--", path], context);
		return;
	}
	await removeCheckout(host, place, how, context);
}

/** Removes a worktree as `git worktree remove` does. Without `force`, git refuses one with changes or without its `.git`. */
export async function removeCheckout(
	{ env }: Host,
	{ repoRoot, path }: { readonly repoRoot: string; readonly path: string },
	{ force }: { readonly force: boolean },
	context: Context,
): Promise<void> {
	const args = [
		"-c",
		"status.showUntrackedFiles=all",
		"worktree",
		"remove",
		...(force ? ["--force"] : []),
		"--",
		path,
	];
	await must(new Machine(env, repoRoot), args, context, CHECKOUT_S);
}

/**
 * Makes a missing worktree again at its path, on its branch: the local one, else the one pushed to the remote, else a
 * new one from its base (T3 Code's `restoreMissingWorktree`). Answers whether there was anything to do.
 */
export async function restoreWorktree(
	host: Host,
	{ repoRoot, path, branch, baseBranch }: Readonly<Record<"repoRoot" | "path" | "branch" | "baseBranch", string>>,
	context: Context,
): Promise<boolean> {
	const { env } = host;
	if (await isCheckedOut(env, path, context)) return false;
	if (!(await exists(env, repoRoot, context))) throw invalid("args", `git: the repository ${repoRoot} is gone`);
	const root = new Machine(env, repoRoot);
	await run(root, ["git", "worktree", "remove", "--force", "--", path], context);
	const made = await env.createDir(parentPath(path)!, { recursive: true }, context);
	if (!made.ok) throw made.error;
	let add: string[];
	if (await hasRef(root, `refs/heads/${branch}`, context)) add = ["--", path, branch];
	else if (await hasRef(root, `refs/remotes/origin/${branch}`, context))
		add = ["--track", "-b", branch, "--", path, `refs/remotes/origin/${branch}`];
	else {
		let start = "HEAD";
		for (const ref of [`refs/heads/${baseBranch}`, `refs/remotes/origin/${baseBranch}`])
			if (await hasRef(root, ref, context)) {
				start = ref;
				break;
			}
		add = ["--no-track", "-b", branch, "--", path, start];
	}
	await must(root, ["worktree", "add", ...add], context, CHECKOUT_S);
	await shareEnvFiles(host, repoRoot, path, context);
	return true;
}
