// Work that goes from a worktree into its base: a merge or a pull request, and taking a merge back. A merge is one
// commit made from git's objects alone and pushed, so no checkout is touched. Without a remote the repository pushes to
// itself, which brings a clean checkout of the base along and refuses one with changes.
import { BACKGROUND_CONTEXT, type Context, invalid } from "@earendil-works/pi-roam/v1";
import { CommandFailed, LONG_S, Machine, type Output } from "../git.ts";
import { openPull, wrapped } from "../run.ts";
import type {
	IntegrateResult,
	MergeCheck,
	RevertResult,
	ShipRefusal,
	ShipResult,
	ShipWays,
	ShipWork,
	WorktreeRecord,
} from "./contract.ts";
import {
	changesIn,
	type Host,
	isCheckedOut,
	line,
	must,
	nativePath,
	removeWorktree,
	repositoryOf,
	run,
	worktreesIn,
} from "./git-ops.ts";

type Refused = Extract<ShipResult, { kind: "refused" }>;
type Conflict = Extract<ShipResult, { kind: "conflict" }>;
export type Onto = { readonly remote: string; readonly base: string };

const FETCH_S = 60;
const MERGE_S = 2 * 60;
const GH_S = 15;
const RETRIES = 3;
const SAID_LINES = 40;
/** The remote's name for the repository itself. */
export const ITSELF = ".";

const refused = (reason: ShipRefusal, said: string): Refused => ({ kind: "refused", reason, said });

/** The words `git revert` writes, so that one made by hand counts too. */
const reverts = (commit: string) => `This reverts commit ${commit}.`;

export function shipWork(
	host: Host,
	record: Pick<WorktreeRecord, "repoRoot" | "path" | "branch">,
	work: ShipWork,
	context: Context,
): Promise<ShipResult> {
	return inTurn(record.repoRoot, async () => {
		const repo = await repositoryIn(host, record.repoRoot, context);
		const { at, there } = await placeOf(host, record, repo.root, context);
		const onto = { remote: await remoteOf(at, context), base: work.base ?? repo.defaultBranch };
		const commit = await commitIn(at, work.commit, context);
		if (typeof commit !== "string") return commit;
		/** Asked only after an earlier call's result was looked for: the worktree may have changed since. */
		const unready = async () =>
			there ? notReady(at, commit, context) : refused("failed", `There is no worktree at ${record.path}.`);

		if (work.how === "pull") {
			if (onto.remote === ITSELF) return refused("no-remote", "The repository has no remote.");
			const branch = (there && (await line(at, ["branch", "--show-current"], context))) || record.branch;
			const lookup = async (name: string): Promise<Pull[] | ShipResult> => {
				const pulls = await pullsOf(at, name, context);
				if (!Array.isArray(pulls)) return pulls;
				const made = pulls.find(({ state, headRefOid }) => state !== "CLOSED" && headRefOid === commit);
				return made === undefined ? pulls : { kind: "pull", number: made.number, url: made.url };
			};
			if (branch !== record.branch) {
				const previous = await lookup(record.branch);
				if (!Array.isArray(previous)) return previous;
			}
			if (branch === onto.base) return refused("failed", `The worktree is on ${branch} itself.`);
			const pulls = await lookup(branch);
			if (!Array.isArray(pulls)) return pulls;
			const problem = (await unready()) ?? (await push(at, onto.remote, commit, branch, context))?.refusal;
			if (problem !== undefined) return problem;
			const open = pulls.find(({ state }) => state === "OPEN");
			const { number, url } = open ?? (await openPull(at, onto, branch, work, context));
			return { kind: "pull", number, url };
		}

		const marks = [`Ticket: ${work.ticket}`, `Ticket-Commit: ${commit}`];
		const tip = await tipOf(at, onto, context);
		const landed = await commitSaying(at, marks, `${commit}..${tip}`, context);
		if (
			landed !== undefined &&
			(await commitSaying(at, [reverts(landed)], `${landed}..${tip}`, context)) === undefined
		)
			return { kind: "merged", commit: landed, base: onto.base };
		const problem = await unready();
		if (problem !== undefined) return problem;
		const message = [work.title.trim(), wrapped(work.body), marks.join("\n")];
		const made = await commitOnto(at, onto, tip, { theirs: commit, message }, context);
		return typeof made === "string" ? { kind: "merged", commit: made, base: onto.base } : made;
	});
}

/** Tries the merge that `shipWork` would make now, without a commit or a push. */
export function checkMerge(
	host: Host,
	record: Pick<WorktreeRecord, "repoRoot" | "path">,
	work: Pick<ShipWork, "commit" | "base">,
	context: Context,
): Promise<MergeCheck> {
	return inTurn(record.repoRoot, async () => {
		const repo = await repositoryIn(host, record.repoRoot, context);
		const { at } = await placeOf(host, record, repo.root, context);
		const old = await oldGit(at, context);
		if (old !== undefined) return old;
		const theirs = await commitIn(at, work.commit, context);
		if (typeof theirs !== "string") return theirs;
		const onto = { remote: await remoteOf(at, context), base: work.base ?? repo.defaultBranch };
		const tip = await tipOf(at, onto, context);
		const merged = await mergeTree(at, { tip, theirs }, context);
		return typeof merged === "string" ? { kind: "clean", base: onto.base, tip } : merged;
	});
}

type OwnWorktree = Pick<WorktreeRecord, "repoRoot" | "path" | "branch"> & { readonly base: string };
type Integration = {
	readonly commit: string;
	readonly into: string;
	/** Why the worktree may not go now, by what is recorded of it; asked right before it goes. */
	readonly heldBy: () => Promise<string | undefined>;
	/** Forgets the worktree, once it and its branch are gone. */
	readonly forget: () => Promise<unknown>;
};

/**
 * Merges a subagent's worktree into the checkout at `into`, whose other changes stay, and then removes the worktree and
 * its branch, all in the repository's turn. What can't be removed safely stays with its record, and `kept` says why.
 */
export function integrateWork(
	host: Host,
	own: OwnWorktree,
	{ commit: id, into, heldBy, forget }: Integration,
	context: Context,
): Promise<IntegrateResult> {
	return inTurn(own.repoRoot, async () => {
		const repo = await repositoryIn(host, into, context);
		if (repo.root !== own.repoRoot) return refused("failed", `${into} is in another repository.`);
		// Without a branch nothing would hold the merge once the subagent's branch is gone.
		if (repo.current === "") return refused("failed", `No branch is checked out in ${into}.`);
		if (repo.current === own.branch) return refused("failed", `${into} has the subagent's own branch checked out.`);
		const root = new Machine(host.env, repo.root);
		const target = new Machine(host.env, into);
		const commit = await commitIn(root, id, context);
		if (typeof commit !== "string") return commit;
		const holds = async () =>
			(await line(target, ["merge-base", "--is-ancestor", commit, "HEAD"], context)) !== undefined;
		const headOf = async () => (await must(target, ["rev-parse", "HEAD"], context)).trim();

		const problem = await notOwn(host, own, commit, context);
		if (problem !== undefined) return problem;
		if (!(await holds())) {
			if (!(await isCheckedOut(host.env, own.path, context)))
				return refused(
					"failed",
					`There is no worktree at ${own.path}, and its branch ${own.branch} is not merged.`,
				);
			const old = await oldGit(target, context);
			if (old !== undefined) return old;
			const merging = ["rev-parse", "--verify", "--quiet", "MERGE_HEAD"];
			if ((await line(target, merging, context)) !== undefined)
				return refused("failed", `A merge is under way in ${into}.`);
			// Tried beside the checkout first, so that a conflict never touches it.
			const tree = await mergeTree(target, { tip: await headOf(), theirs: commit }, context);
			if (typeof tree !== "string") return tree;
			// The person's own merge options could leave it without a commit or a second parent.
			const merge = ["merge", "--ff", "--commit", "--no-squash", "--no-edit", "-m", `Merge ${own.branch}`, commit];
			const output = await run(target, ["git", ...merge], context, LONG_S);
			// Its exit code alone is no proof: hooks run in between.
			if (output.exitCode !== 0 || !(await holds())) {
				await run(target, ["git", "merge", "--abort"], BACKGROUND_CONTEXT);
				const { said } = new CommandFailed(["git", ...merge], output);
				return refused("failed", `${into} does not have ${commit} after the merge. ${said}`);
			}
		}
		const kept = async () => {
			const held = await heldBy();
			if (held !== undefined) return held;
			const changed = await notOwn(host, own, commit, context);
			if (changed !== undefined) return changed.said;
			if (!(await holds())) return `${into} no longer has ${commit}.`;
			return removeOwn(host, own, commit, context);
		};
		const why = await kept().catch((error: unknown) => {
			if (!(error instanceof CommandFailed)) throw error;
			return error.said;
		});
		if (why === undefined) await forget();
		return { kind: "integrated", commit: await headOf(), ...(why === undefined ? {} : { kept: why }) };
	});
}

/** Whether a subagent left nothing in its worktree: no change, and no commit there or on its branch. */
export async function isUntouched(host: Host, own: OwnWorktree, context: Context): Promise<boolean> {
	return (await notOwn(host, own, own.base, context)) === undefined;
}

/**
 * Why what is at the worktree's path can't go on as the subagent's work at `commit`: another checkout took its place, it
 * has changes, or it or its branch is at another commit. A folder that is gone has only its branch to ask.
 */
async function notOwn(
	host: Host,
	{ repoRoot, path, branch, base }: OwnWorktree,
	commit: string,
	context: Context,
): Promise<Refused | undefined> {
	const root = new Machine(host.env, repoRoot);
	const tip = await line(root, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}^{commit}`], context);
	const there = await isCheckedOut(host.env, path, context);
	if (there) {
		const at = new Machine(host.env, path);
		const common = ["rev-parse", "--path-format=absolute", "--git-common-dir"];
		const top = nativePath(host, (await line(at, ["rev-parse", "--show-toplevel"], context)) ?? "");
		const registered = (await worktreesIn(host, repoRoot, context)).find((each) => each.path === top);
		if (
			registered?.branch !== branch ||
			(await line(at, ["branch", "--show-current"], context)) !== branch ||
			(await line(at, common, context)) !== (await line(root, common, context))
		)
			return refused("failed", `What is at ${path} now is not the worktree on ${branch} that Pi made.`);
		const problem = await notReady(at, commit, context);
		if (problem !== undefined) return problem;
	}
	if (tip !== undefined ? tip !== commit : there) return refused("moved", `The branch ${branch} is at ${tip}.`);
	if ((await line(root, ["merge-base", "--is-ancestor", base, commit], context)) === undefined)
		return refused("failed", `${commit} does not build on ${base}, where the subagent started.`);
	return undefined;
}

/** Removes a worktree just checked, and its branch while that is at `commit`. Answers what stayed, and why. */
async function removeOwn(
	host: Host,
	{ repoRoot, path, branch }: OwnWorktree,
	commit: string,
	context: Context,
): Promise<string | undefined> {
	const root = new Machine(host.env, repoRoot);
	await removeWorktree(host, { repoRoot, path }, { force: false }, context);
	const left = await worktreesIn(host, repoRoot, context);
	if (left.some((each) => each.path === path)) return `Git still lists the worktree ${path}.`;
	const other = left.find((each) => each.branch === branch);
	if (other !== undefined) return `The branch ${branch} is checked out in ${other.path}.`;
	const ref = `refs/heads/${branch}`;
	const deleted = ["git", "update-ref", "-d", ref, commit];
	const output = await run(root, deleted, context);
	if ((await line(root, ["rev-parse", "--verify", "--quiet", ref], context)) === undefined) return undefined;
	return `The worktree is gone, but its branch ${branch} stays. ${new CommandFailed(deleted, output).said}`;
}

export async function revertWork(
	host: Host,
	{ folder, base, commit, title }: Readonly<Record<"folder" | "base" | "commit" | "title", string>>,
	context: Context,
): Promise<RevertResult> {
	const { root } = await repositoryIn(host, folder, context);
	return inTurn(root, async () => {
		const at = new Machine(host.env, root);
		const onto = { remote: await remoteOf(at, context), base };
		const tip = await tipOf(at, onto, context);
		const merge = (await must(at, ["rev-parse", "--verify", `${commit}^{commit}`], context)).trim();
		const message = [title.trim(), reverts(merge)];
		const made =
			(await commitSaying(at, [reverts(merge)], `${merge}..${tip}`, context)) ??
			(await commitOnto(at, onto, tip, { from: merge, theirs: `${merge}^1`, message }, context));
		return typeof made === "string" ? { kind: "reverted", commit: made } : made;
	});
}

/** Whether a worktree holds commits its base has not, or changes nobody committed. */
export async function hasWork(
	{ env }: Host,
	{ path, baseBranch: base }: Pick<WorktreeRecord, "path" | "baseBranch">,
	context: Context,
): Promise<boolean> {
	if ((await changesIn(env, path, context)) > 0) return true;
	const at = new Machine(env, path);
	const bases = ["for-each-ref", "--format=%(refname)", `refs/heads/${base}`, `refs/remotes/*/${base}`];
	const known = (await must(at, bases, context)).split("\n").filter(Boolean);
	return (await must(at, ["rev-list", "--max-count=1", "HEAD", "--not", ...known], context)).trim() !== "";
}

export async function shipWays({ env }: Host, folder: string, context: Context): Promise<ShipWays> {
	const repo = await repositoryOf(env, folder, context);
	if (repo === undefined) return { merge: "failed", pull: "failed" };
	const at = new Machine(env, repo.root);
	const pullRefusal = async () => {
		if ((await remoteOf(at, context)) === ITSELF) return "no-remote";
		const pulls = await pullsOf(at, "~none", context);
		// Offline or a slow GitHub says nothing about whether a pull request can be opened.
		return !Array.isArray(pulls) && pulls.reason === "no-github" ? "no-github" : null;
	};
	return { merge: (await oldGit(at, context))?.reason ?? null, pull: await pullRefusal() };
}

/** Why the worktree at `at` can't go on as `commit`: it has changes, or is at another one. */
async function notReady(at: Machine, commit: string, context: Context): Promise<Refused | undefined> {
	const status = await must(at, ["status", "--short", "--untracked-files=all"], context);
	if (status !== "") return refused("dirty", status.trimEnd().split("\n").slice(0, SAID_LINES).join("\n"));
	const head = (await must(at, ["rev-parse", "HEAD"], context)).trim();
	return head === commit ? undefined : refused("moved", `The worktree is at ${head}.`);
}

const turns = new Map<string, Promise<unknown>>();

/** Work on one repository goes one at a time. */
export function turnIn<T>(root: string, work: () => Promise<T>): Promise<T> {
	const mine = (turns.get(root) ?? Promise.resolve()).catch(() => undefined).then(work);
	turns.set(root, mine);
	return mine;
}

/** In turn, so that tickets shipped together don't use up each other's retries; git's failure is the answer. */
async function inTurn<T extends ShipResult | RevertResult | MergeCheck | IntegrateResult>(
	root: string,
	ship: () => Promise<T>,
): Promise<T | Refused> {
	try {
		return await turnIn(root, ship);
	} catch (error) {
		if (!(error instanceof CommandFailed)) throw error;
		return refused("failed", error.said);
	}
}

async function repositoryIn({ env }: Host, folder: string, context: Context) {
	const repo = await repositoryOf(env, folder, context);
	if (repo === undefined) throw invalid("args", `git: ${folder} is in no git repository`);
	return repo;
}

/** Where a worktree's git commands run: in its folder, or in the repository's once that is gone (`there`: it is not). */
async function placeOf({ env }: Host, { path }: Pick<WorktreeRecord, "path">, root: string, context: Context) {
	const there = await isCheckedOut(env, path, context);
	return { at: new Machine(env, there ? path : root), there };
}

/** The commit with this id. A name such as `HEAD` or a branch is refused: it can be another commit at the next call. */
async function commitIn(at: Machine, id: string, context: Context): Promise<string | Refused> {
	const commit = await line(at, ["rev-parse", "--verify", "--quiet", "--end-of-options", `${id}^{commit}`], context);
	if (commit === undefined) return refused("moved", `There is no commit ${id}.`);
	return commit.startsWith(id) ? commit : refused("moved", `${id} is no commit id.`);
}

export async function remoteOf(at: Machine, context: Context): Promise<string> {
	const names = (await must(at, ["remote"], context)).trim().split("\n");
	return names.includes("origin") ? "origin" : names[0] || ITSELF;
}

/** The commit `base` is at now, on the remote where there is one. */
async function tipOf(at: Machine, { remote, base }: Onto, context: Context): Promise<string> {
	let ref = `refs/heads/${base}`;
	if (remote !== ITSELF) {
		const tracking = `refs/remotes/${remote}/${base}`;
		await must(at, ["fetch", "--no-tags", remote, `+${ref}:${tracking}`], context, FETCH_S);
		ref = tracking;
	}
	return (await must(at, ["rev-parse", "--verify", `${ref}^{commit}`], context)).trim();
}

/** The newest commit in `range` whose message has all of `lines`. */
async function commitSaying(at: Machine, lines: readonly string[], range: string, context: Context) {
	const having = lines.map((each) => `--grep=${each}`);
	const args = ["rev-list", "--max-count=1", "--fixed-strings", "--all-match", ...having, range];
	return (await must(at, args, context)).trim() || undefined;
}

/** What `merge-tree --merge-base` needs: git 2.40. */
async function oldGit(at: Machine, context: Context): Promise<Refused | undefined> {
	const version = (await must(at, ["version"], context)).trim();
	const [, major, minor] = /(\d+)\.(\d+)/.exec(version) ?? [];
	return Number(major) * 1000 + Number(minor) < 2040 ? refused("old-git", version) : undefined;
}

/** The tree of `tip` with what changed between `from` (left out: where the two parted) and `theirs`. */
async function mergeTree(
	at: Machine,
	{ from, tip, theirs }: { readonly from?: string | undefined; readonly tip: string; readonly theirs: string },
	context: Context,
): Promise<string | Conflict> {
	const parted = from === undefined ? [] : [`--merge-base=${from}`];
	const argv = ["git", "merge-tree", "--write-tree", "-z", "--name-only", "--no-messages", ...parted, tip, theirs];
	const merged = await run(at, argv, context, MERGE_S);
	if (merged.exitCode > 1) throw new CommandFailed(argv, merged);
	const [tree, ...files] = merged.stdout.split("\0").filter((part) => part !== "");
	return merged.exitCode === 1 ? { kind: "conflict", files, tip } : tree!;
}

/** One commit on `base` with what changed between `from` (left out: where the two parted) and `theirs`. */
async function commitOnto(
	at: Machine,
	onto: Onto,
	first: string,
	{ from, theirs, message }: { readonly from?: string; readonly theirs: string; readonly message: readonly string[] },
	context: Context,
): Promise<string | Conflict | Refused> {
	const old = await oldGit(at, context);
	if (old !== undefined) return old;
	const paragraphs = message.filter((part) => part !== "").flatMap((part) => ["-m", part]);
	for (let tip = first, retries = 0; ; tip = await tipOf(at, onto, context), retries++) {
		const tree = await mergeTree(at, { from, tip, theirs }, context);
		if (typeof tree !== "string") return tree;
		const commit = (await must(at, ["commit-tree", tree, "-p", tip, ...paragraphs], context)).trim();
		const problem = await push(at, onto.remote, commit, onto.base, context);
		if (problem === undefined) return commit;
		if (!problem.behind || retries === RETRIES) return problem.refusal;
	}
}

/** Pushes without force; `behind`: the branch has commits that `commit` lacks. */
async function push(at: Machine, remote: string, commit: string, branch: string, context: Context) {
	const itself = remote === ITSELF;
	const updating = "--receive-pack=git -c receive.denyCurrentBranch=updateInstead receive-pack";
	const to = `${commit}:refs/heads/${branch}`;
	const argv = ["git", "push", "--porcelain", ...(itself ? [updating] : []), remote, to];
	const output = await run(at, argv, context, LONG_S);
	if (output.exitCode === 0) return undefined;
	const { said } = new CommandFailed(argv, output);
	// The remote's own words when another push arrives at the same moment.
	const behind = /\[rejected\]|cannot lock ref|failed to update ref|incorrect old value/.test(said);
	const forbidden = /\[remote rejected\]|permission to \S+ denied|error: 403|write access|read.only/i.test(said);
	const reason = behind || !forbidden ? "failed" : itself ? "base-in-use" : "protected";
	return { behind, refusal: refused(reason, said) };
}

type Pull = Readonly<Record<"url" | "state" | "headRefOid", string>> & { readonly number: number };

/** The pull requests of `branch`, newest first. */
async function pullsOf(at: Machine, branch: string, context: Context): Promise<Pull[] | Refused> {
	const fields = "number,url,state,headRefOid";
	const argv = ["gh", "pr", "list", "--head", branch, "--state", "all", "--json", fields];
	let output: Output;
	try {
		output = await run(at, argv, context, GH_S);
	} catch (error) {
		context.abortSignal?.throwIfAborted();
		return error instanceof CommandFailed
			? refused("failed", error.said)
			: refused("no-github", "gh can't be started.");
	}
	if (output.exitCode === 0) return JSON.parse(output.stdout) as Pull[];
	const { said } = new CommandFailed(argv, output);
	return refused(/gh auth login|GH_TOKEN/i.test(said) ? "no-github" : "failed", said);
}
