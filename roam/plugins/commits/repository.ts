// What a repository's state allows: its branch, its remote, what isn't pushed, and its pull request.
import type { Context } from "@earendil-works/pi-roam/v1";
import type { Repository } from "./contract.ts";
import { CommandFailed, type Machine } from "./git.ts";

const GH_MS = 15_000;

/** The repository holding the folder `at` runs in; `undefined` outside any. */
export async function rootOf(at: Machine, context: Context): Promise<string | undefined> {
	return at.ask(["rev-parse", "--show-toplevel"], context);
}

type Local = Omit<Repository, "pulls" | "pull"> & { readonly github: boolean };

export async function localState(git: Machine, root: string, context: Context): Promise<Local> {
	const [status, remotes, folder] = await Promise.all([
		git.read(["status", "--porcelain=v2", "--branch", "-z", "--untracked-files=normal"], context),
		git.ask(["remote"], context),
		git.ask(["rev-parse", "--absolute-git-dir"], context),
	]);
	const records = status.split("\0").filter((record) => record !== "");
	const header = (name: string) =>
		records.find((record) => record.startsWith(`# branch.${name} `))?.slice(name.length + 10);
	const head = header("head") ?? "";
	const branch = head === "(detached)" ? "" : head;
	const born = header("oid") !== "(initial)";
	const entries = records.filter((record) => !record.startsWith("# "));

	const names = (remotes ?? "").split("\n").filter((name) => name !== "");
	const chosen = branch === "" ? undefined : await git.ask(["config", "--get", `branch.${branch}.remote`], context);
	const remote = [chosen, "origin", names[0]].find((name) => name !== undefined && names.includes(name)) ?? "";
	const [url, base] = await Promise.all([
		remote === "" ? undefined : git.ask(["remote", "get-url", remote], context),
		baseOf(git, remote, branch, context),
	]);
	const upstream = header("upstream") ?? "";
	const tracked = remote !== "" && upstream.startsWith(`${remote}/`) ? upstream.slice(remote.length + 1) : "";
	// A branch started from `origin/main` may track it, and that is not where its own commits go.
	const target = tracked === "" || (tracked === base && branch !== base) ? branch : tracked;
	const [, aheadOfOwn, behind = "0"] =
		(target === tracked ? header("ab") : undefined)?.match(/^\+(\d+) -(\d+)$/) ?? [];
	const count = async (...range: string[]) => Number((await git.ask(["rev-list", "--count", ...range], context)) ?? 0);
	const baseRef = base === "" ? undefined : remote === "" ? base : `${remote}/${base}`;
	return {
		root,
		branch,
		base,
		onBase: branch !== "" && branch === base,
		remote,
		target,
		dirty: entries.length > 0,
		ahead:
			aheadOfOwn !== undefined
				? Number(aheadOfOwn)
				: born && remote !== ""
					? await count("HEAD", "--not", `--remotes=${remote}`)
					: 0,
		behind: Number(behind),
		beyondBase: born && baseRef !== undefined ? await count(`${baseRef}..HEAD`) : 0,
		blocked: entries.some((entry) => entry.startsWith("u "))
			? "conflicts"
			: await underWay(git, folder ?? "", context),
		github: url !== undefined && /(^|@|\/\/)([\w-]+\.)*github\.com[:/]/i.test(url),
	};
}

/** The branch pull requests go into, by its name on the remote. */
async function baseOf(git: Machine, remote: string, branch: string, context: Context): Promise<string> {
	if (remote !== "") {
		const named = await git.ask(["symbolic-ref", "--quiet", "--short", `refs/remotes/${remote}/HEAD`], context);
		if (named !== undefined) return named.slice(remote.length + 1);
	}
	for (const name of ["main", "master"]) {
		if (name === branch) return name;
		const ref = remote === "" ? `refs/heads/${name}` : `refs/remotes/${remote}/${name}`;
		if ((await git.ask(["rev-parse", "--verify", "--quiet", ref], context)) !== undefined) return name;
	}
	return "";
}

const UNDER_WAY = [
	["MERGE_HEAD", "merge"],
	["rebase-merge", "rebase"],
	["rebase-apply", "rebase"],
	["CHERRY_PICK_HEAD", "cherry-pick"],
	["REVERT_HEAD", "revert"],
] as const;

async function underWay(git: Machine, folder: string, context: Context): Promise<Repository["blocked"]> {
	const found = await Promise.all(UNDER_WAY.map(([name]) => git.files.exists(`${folder}/${name}`, context)));
	return UNDER_WAY.find((_, at) => found[at]?.ok === true && found[at].value)?.[1] ?? null;
}

/** Whether pull requests can be opened here, and the branch's open one. */
export async function pullState(
	git: Machine,
	{ github, target, onBase }: Local,
	context: Context,
): Promise<Pick<Repository, "pulls" | "pull">> {
	if (!github) return { pulls: "not-github", pull: null };
	const head = target === "" || onBase ? "~none" : target;
	try {
		const argv = ["gh", "pr", "list", "--head", head, "--state", "open", "--limit", "1", "--json", "number,url"];
		const { exitCode, stdout, stderr } = await git.run(argv, context, { timeout: GH_MS });
		if (exitCode === 0) {
			const [pull] = JSON.parse(stdout) as { number: number; url: string }[];
			return { pulls: "ready", pull: pull === undefined ? null : { number: pull.number, url: pull.url } };
		}
		// Offline or a slow GitHub says nothing about whether a pull request can be opened.
		return { pulls: /gh auth login|GH_TOKEN/i.test(stderr) ? "signed-out" : "ready", pull: null };
	} catch (error) {
		context.abortSignal?.throwIfAborted();
		return { pulls: error instanceof CommandFailed || error instanceof SyntaxError ? "ready" : "no-gh", pull: null };
	}
}

/** The repository at `root`; its pull request is asked of GitHub, unless `known` has it. */
export async function repositoryAt(
	git: Machine,
	root: string,
	context: Context,
	known?: Pick<Repository, "pulls" | "pull">,
): Promise<Repository> {
	const local = await localState(git, root, context);
	const { github: _, ...repository } = local;
	const { pulls, pull } = known ?? (await pullState(git, local, context));
	return { ...repository, pulls, pull };
}
