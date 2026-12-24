// git and files on a machine, over its `ExecutionEnv`: the same on This device, a Windows one and a remote one.
import {
	appendedPath,
	BACKGROUND_CONTEXT,
	type Caller,
	type Context,
	callerKeyOf,
	type FolderPath,
	invalid,
	isFullPath,
	lastName,
	parentPath,
	pathBelow,
	pathParts,
	type Reference,
	resolvedPath,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { type FileError, placedFolder, type Result, type Things } from "@earendil-works/pi-roam/v1/server";
import {
	checkMachine,
	type MachineHost,
	type MachineKeep,
	machineAnswer,
	reachMachine,
} from "@earendil-works/pi-roam/v1/server/environments";
import { FILE_MAX, IGNORED_MAX } from "./contract.ts";
import { aliasHost, chosenAtFirst, failureText, repositoryKey, repositoryRemote, withHost } from "./remote.ts";

/** Nothing waits on a prompt or a window nobody sees, and git answers in the words this code reads. */
const QUIET = {
	GIT_TERMINAL_PROMPT: "0",
	GCM_INTERACTIVE: "never",
	GIT_ASKPASS: "",
	SSH_ASKPASS: "",
	SSH_ASKPASS_REQUIRE: "never",
	GIT_PROGRESS_DELAY: "0",
	GIT_OPTIONAL_LOCKS: "0",
	LANGUAGE: "C",
};

export type Reach = (
	workspace: WorkspaceId,
	machine: MachineId,
	caller: Caller,
	context: Context,
) => Promise<MachineHost>;

/** A machine the caller may use there, connected now. Never kept: a host is good for one piece of work. */
export function reacher(things: Reference<typeof Things>, keep: () => MachineKeep): Reach {
	return async (workspace, machine, caller, context) => {
		checkMachine(machine, caller, await machineAnswer(things, workspace, machine, caller, context));
		return connected(things, keep(), workspace, machine, context);
	};
}

export async function connected(
	things: Reference<typeof Things>,
	keep: MachineKeep,
	workspace: WorkspaceId,
	machine: MachineId,
	context: Context,
): Promise<MachineHost> {
	let at: MachineHost | undefined;
	try {
		at = await reachMachine(things, keep, workspace, machine, context);
	} catch (error) {
		context.abortSignal?.throwIfAborted();
		const answer = await things.answerOf(
			{ workspace, thing: machine, callerKey: callerKeyOf({ kind: "server" }) },
			context,
		);
		const why = error instanceof Error ? error.message : String(error);
		throw invalid("args", `${answer?.name ?? "The machine"} can't be reached: ${why}`);
	}
	if (at === undefined) throw invalid("args", "That machine is not available here.");
	return at;
}

export function must<T>(result: Result<T, FileError>): T {
	if (result.ok) return result.value;
	throw result.error;
}

export type Ran = { readonly exitCode: number; readonly stdout: string; readonly stderr: string };

export async function run(
	at: MachineHost,
	argv: readonly string[],
	options: {
		readonly cwd: string;
		/** Seconds. */
		readonly timeout?: number;
		readonly env?: Readonly<Record<string, string>>;
		readonly onOutput?: (text: string, stream: "stdout" | "stderr") => void;
	},
	context: Context,
): Promise<Ran> {
	let stdout = "";
	let stderr = "";
	const result = await at.env.exec(
		argv,
		{
			cwd: options.cwd,
			env: { ...QUIET, ...options.env },
			...(options.timeout === undefined ? {} : { timeout: options.timeout }),
			onOutput: (text, _context, { stream }) => {
				if (stream === "stdout") stdout += text;
				else stderr = (stderr + text).slice(-16_000);
				options.onOutput?.(text, stream);
			},
		},
		context,
	);
	if (!result.ok) throw result.error;
	return { exitCode: result.value.exitCode, stdout, stderr };
}

/** A git command that must succeed, its stdout. */
async function git(at: MachineHost, folder: string, args: readonly string[], timeout: number, context: Context) {
	const ran = await run(at, ["git", ...args], { cwd: folder, timeout }, context);
	if (ran.exitCode !== 0) throw invalid("args", failureText(ran.stderr));
	return ran.stdout;
}

/** The host a remote's ssh alias stands for (`ssh -G`), or the URL as it is. */
async function unaliased(at: MachineHost, url: string, context: Context): Promise<string> {
	const host = aliasHost(url);
	if (host === undefined) return url;
	try {
		const ran = await run(at, ["ssh", "-G", host], { cwd: at.home, timeout: 5 }, context);
		const name = /^hostname (\S+)/m.exec(ran.stdout)?.[1];
		return name === undefined ? url : withHost(url, name);
	} catch {
		context.abortSignal?.throwIfAborted();
		return url;
	}
}

export type Repository = {
	/** The remote's URL without a login; "" without a remote. */
	readonly url: string;
	/** "host/owner/repo", or "". */
	readonly key: string;
};

/** The repository folder `folder` is a checkout of, by its remote. */
export async function repositoryOf(at: MachineHost, folder: string, context: Context): Promise<Repository> {
	const argv = ["git", "config", "--get-regexp", "^remote\\..*\\.(url|gh-resolved)$"];
	const ran = await run(at, argv, { cwd: folder, timeout: 15 }, context);
	const remote = ran.exitCode === 0 ? repositoryRemote(ran.stdout) : undefined;
	if (remote === undefined) return { url: "", key: "" };
	return { url: remote.url, key: repositoryKey(await unaliased(at, remote.url, context)) ?? "" };
}

/** "" when detached, or no repository. */
export async function branchOf(at: MachineHost, folder: string, context: Context): Promise<string> {
	const ran = await run(at, ["git", "branch", "--show-current"], { cwd: folder, timeout: 15 }, context);
	return ran.exitCode === 0 ? ran.stdout.trim() : "";
}

export async function statusOf(at: MachineHost, folder: string, context: Context) {
	const ran = await run(at, ["git", "status", "--porcelain=v2", "--branch"], { cwd: folder, timeout: 30 }, context);
	const lines = ran.exitCode === 0 ? ran.stdout.split("\n").filter((line) => line !== "") : [];
	const head = lines.find((line) => line.startsWith("# branch.head "))?.slice("# branch.head ".length);
	return {
		branch: head === undefined || head === "(detached)" ? "" : head,
		changed: lines.filter((line) => !line.startsWith("#")).length,
	};
}

/** `folder`'s path below its repository's root, with `/`; "" at the root. */
export async function prefixOf(at: MachineHost, folder: string, context: Context): Promise<string> {
	return (await git(at, folder, ["rev-parse", "--show-prefix"], 15, context)).trim().replace(/\/$/, "");
}

/**
 * Every file git ignores below `folder`, but for the folders it ignores whole. T3 Code's command without
 * `--no-empty-directory`, which also hides the ignored files of a folder not committed yet.
 */
export async function ignoredPaths(at: MachineHost, folder: string, context: Context): Promise<string[]> {
	const args = [
		"-c",
		"core.fsmonitor=false",
		"ls-files",
		"--others",
		"--ignored",
		"--exclude-standard",
		"--directory",
		"-z",
	];
	return (await git(at, folder, args, 10, context)).split("\0").filter((path) => path !== "" && !path.endsWith("/"));
}

const AT_ONCE = 32;

async function each<T, U>(items: readonly T[], work: (item: T) => Promise<U>): Promise<U[]> {
	const done: U[] = [];
	for (let from = 0; from < items.length; from += AT_ONCE)
		done.push(...(await Promise.all(items.slice(from, from + AT_ONCE).map(work))));
	return done;
}

export async function ignoredFiles(at: MachineHost, folder: string, search: string, context: Context) {
	const wanted = search.toLowerCase();
	const matched = (await ignoredPaths(at, folder, context))
		.filter((path) => path.toLowerCase().includes(wanted))
		// The files chosen at first stand first, so that a cut list still has them.
		.sort((a, b) => Number(chosenAtFirst(b)) - Number(chosenAtFirst(a)) || a.localeCompare(b));
	const files = await each(matched.slice(0, IGNORED_MAX), async (path) => {
		const info = await at.env.fileInfo(appendedPath(folder, path)!, context);
		return info.ok && info.value.kind === "file" ? [{ path, size: info.value.size }] : [];
	});
	return { files: files.flat(), truncated: matched.length > IGNORED_MAX };
}

/** Copies a regular file's bytes; nobody else can read them before its mode is set. */
export async function copyFile(
	from: MachineHost,
	source: string,
	to: MachineHost,
	target: string,
	tag: string,
	context: Context,
): Promise<void> {
	const info = must(await from.env.fileInfo(source, context));
	if (info.kind !== "file") throw invalid("args", "Not a regular file.");
	if (info.size > FILE_MAX) throw invalid("args", "Too large to copy.");
	const bytes = must(await from.env.readBinaryFile(source, context));
	if (bytes.length > FILE_MAX) throw invalid("args", "Too large to copy.");
	// GNU's stat, else BSD's. Windows has no mode to keep.
	const read = ["sh", "-c", 'stat -c %a "$1" 2>/dev/null || stat -f %Lp "$1"', "sh", source];
	const mode =
		from.platform === "posix"
			? (await run(from, read, { cwd: from.home, timeout: 15 }, context)).stdout.trim()
			: "600";
	const temp = `${target}.pi-${tag}`;
	const setMode = async (value: string) => {
		if (to.platform !== "posix") return;
		const ran = await run(to, ["chmod", value, temp], { cwd: to.home, timeout: 15 }, context);
		if (ran.exitCode !== 0) throw invalid("args", failureText(ran.stderr));
	};
	try {
		must(await to.env.writeFile(temp, new Uint8Array(), context));
		await setMode("600");
		must(await to.env.appendFile(temp, bytes, context));
		await setMode(mode || "600");
		must(await to.env.renameFile(temp, target, context));
	} catch (error) {
		await to.env.remove(temp, { force: true }, BACKGROUND_CONTEXT);
		throw error;
	}
}

// NTFS reaches `.git` also as `GIT~1`, with a stream name and with trailing dots and spaces (T3 Code's rule).
const isGitName = (name: string) => /^(?:\.git|git~1)$/i.test(name.split(":")[0]!.replace(/[. ]+$/, ""));

/**
 * Why no file may be written at `path` (with `/`) below folder `root`, by its names or by the links on the way to it;
 * `undefined` when it may.
 */
export async function unwritable(
	at: MachineHost,
	root: string,
	path: string,
	context: Context,
): Promise<string | undefined> {
	const names = path.split("/");
	// Windows reads these as other names, or as more than one.
	if (at.platform === "windows" && names.some((name) => /[\\:]|[. ]$/.test(name)))
		return "Windows can't keep a file of that name.";
	if (names.some(isGitName)) return "Nothing is written into Git's own folder.";
	let step = parentPath(appendedPath(root, path)!)!;
	// The nearest folder that is there, links not followed.
	for (;;) {
		const info = await at.env.fileInfo(step, context);
		if (info.ok) break;
		const above = parentPath(step);
		if (info.error.code !== "not_found" || above === undefined || above === step) throw info.error;
		step = above;
	}
	const real = await at.env.canonicalPath(step, context);
	// A link that leads nowhere does not resolve.
	const below = real.ok && pathBelow(must(await at.env.canonicalPath(root, context)), real.value);
	if (!below) return "A link leads outside the clone.";
	return below.some(isGitName) ? "A link leads into Git's own folder." : undefined;
}

/** Whether `folder` is there and, links followed, a folder below `root` that is not Git's. */
export async function isFolderBelow(at: MachineHost, root: string, folder: string, context: Context): Promise<boolean> {
	const real = await at.env.canonicalPath(folder, context);
	if (!real.ok || must(await at.env.fileInfo(real.value, context)).kind !== "directory") return false;
	const below = pathBelow(must(await at.env.canonicalPath(root, context)), real.value);
	return below !== undefined && !below.some(isGitName);
}

/**
 * Removes a folder only if nothing is in it. The environment's own `remove` takes a folder only with all that is in it,
 * and what is put there after a look would go too.
 */
export async function removeEmpty(at: MachineHost, folder: string, context: Context): Promise<boolean> {
	// Windows has no program for it, and a path given to `cmd` can be read as a command: PowerShell takes it unread.
	const argv =
		at.platform === "windows"
			? ["powershell", "-NoProfile", "-NonInteractive", "-Command", "[IO.Directory]::Delete($env:PI_GD_FOLDER)"]
			: ["rmdir", folder];
	try {
		const ran = await run(at, argv, { cwd: at.home, timeout: 30, env: { PI_GD_FOLDER: folder } }, context);
		return ran.exitCode === 0;
	} catch {
		context.abortSignal?.throwIfAborted();
		return false;
	}
}

/** A typed path as a full one of the machine's system. */
export function fullPath(at: MachineHost, typed: string): string {
	const rooted = typed === "~" ? at.home : /^~[\\/]/.test(typed) ? appendedPath(at.home, typed.slice(2))! : typed;
	const system = isFullPath(rooted) ? pathParts(rooted)!.rules.system : undefined;
	if (system !== at.platform) throw invalid("args", "Give a full path on that machine, or one from ~.");
	return resolvedPath(rooted, "")!;
}

export type Destination = {
	/** As the machine spells it, as far as it is there. */
	readonly folder: FolderPath;
	readonly is: "new" | "empty" | "full" | "file";
};

export async function destination(at: MachineHost, typed: string, context: Context): Promise<Destination> {
	const full = fullPath(at, typed);
	const missing: string[] = [];
	let step = full;
	let info = await at.env.fileInfo(step, context);
	while (!info.ok) {
		const above = parentPath(step);
		if (info.error.code !== "not_found" || above === undefined || above === step) throw info.error;
		missing.unshift(lastName(step));
		step = above;
		info = await at.env.fileInfo(step, context);
	}
	let kind = info.value.kind;
	if (kind === "symlink") {
		const real = must(await at.env.canonicalPath(step, context));
		kind = must(await at.env.fileInfo(real, context)).kind;
	}
	if (kind !== "directory") {
		if (missing.length > 0) throw invalid("args", `${step} is not a folder.`);
		const parent = must(await placedFolder(at.env, parentPath(step)!, context));
		return { folder: appendedPath(parent, lastName(step)) as FolderPath, is: "file" };
	}
	const placed = must(await placedFolder(at.env, step, context));
	if (missing.length > 0) return { folder: appendedPath(placed, missing.join("/")) as FolderPath, is: "new" };
	return { folder: placed, is: must(await at.env.listDir(placed, context)).length === 0 ? "empty" : "full" };
}

/** The first of `folder-2`, `folder-3`, … with nothing there. */
export async function freeBeside(at: MachineHost, folder: string, context: Context): Promise<string> {
	for (let n = 2; ; n++) {
		const path = `${folder}-${n}`;
		if (!must(await at.env.exists(path, context))) return path;
	}
}

/** A checkout and its repository's key, "" without one. Its configuration, logins and all, is read and let go. */
export type Checkout = { readonly folder: string; readonly key: string };

const SKIPPED = new Set(["node_modules", "AppData", "Application Data", "Library", "vendor", "target", "__pycache__"]);
const DEPTH = 4;
const WALK_MS = 30_000;
const WALK_FOLDERS = 20_000;

/** The git checkouts up to four folders below the home, and right inside `parents`. */
export async function checkoutsOn(
	at: MachineHost,
	parents: readonly string[],
	context: Context,
): Promise<{ readonly checkouts: Checkout[]; readonly partial: boolean }> {
	const roots = new Set([at.home as string, ...parents]);
	const queue = [...parents.map((folder) => ({ folder, depth: DEPTH - 1 })), { folder: at.home as string, depth: 0 }];
	const seen = new Map<string, number>();
	const found = new Map<string, Checkout>();
	const until = Date.now() + WALK_MS;
	let next = 0;
	let partial = false;
	const visit = async ({ folder, depth }: { folder: string; depth: number }) => {
		if ((seen.get(folder) ?? Number.POSITIVE_INFINITY) <= depth) return;
		seen.set(folder, depth);
		const listed = await at.env.listDir(folder, context);
		if (!listed.ok) return;
		if (listed.value.some(({ name }) => name === ".git")) {
			const key = await repositoryOf(at, folder, context).then(
				(repository) => repository.key,
				() => "",
			);
			found.set(folder, { folder, key });
			// A home that is a repository still holds others.
			if (!roots.has(folder)) return;
		}
		if (depth === DEPTH) return;
		for (const { kind, name, path } of listed.value)
			if (kind === "directory" && !name.startsWith(".") && !SKIPPED.has(name))
				queue.push({ folder: path, depth: depth + 1 });
	};
	while (next < queue.length) {
		context.abortSignal?.throwIfAborted();
		if (Date.now() > until || next >= WALK_FOLDERS) {
			partial = true;
			break;
		}
		const batch = queue.slice(next, next + AT_ONCE);
		next += batch.length;
		await Promise.all(batch.map(visit));
	}
	return { checkouts: [...found.values()], partial };
}
