// Work that goes from a worktree into its base: a merge or a pull request, and taking a merge back. A merge is one
// commit made from git's objects alone and pushed, so no checkout is touched. Without a remote, a checkout of the base is
// fast-forwarded to it. Changes there stay, and keep the merge out only where it changes the same files.
import { appendedPath, BACKGROUND_CONTEXT, type Context, invalid, sleep } from "@earendil-works/pi-roam/v1";
import { CommandFailed, LONG_S, Machine, type Output } from "../git.ts";
import { openPull, wrapped } from "../run.ts";
import type {
	BlockedBase,
	IntegrateResult,
	MergeCheck,
	RemoveShippedResult,
	RevertResult,
	ShipRefusal,
	ShipResult,
	ShipWays,
	ShipWork,
	WorktreeRecord,
} from "./contract.ts";
import {
	changesIn,
	exists,
	type Host,
	isCheckedOut,
	line,
	must,
	nativePath,
	removeCheckout,
	removeWorktree,
	repositoryOf,
	run,
	worktreesIn,
} from "./git-ops.ts";
import { packagesSince } from "./packages.ts";

type Refused = Extract<ShipResult, { kind: "refused" }>;
type Conflict = Extract<ShipResult, { kind: "conflict" }>;
export type Onto = { readonly remote: string; readonly base: string };

const FETCH_S = 60;
const MERGE_S = 2 * 60;
const GH_S = 15;
const RETRIES = 3;
/** GitHub shows a push in its pull request a moment later. */
const SHOWS_AFTER_MS = [0, 500, 1000, 2000];
const SAID_LINES = 40;
/** Most paths one git command is given, and one answer names. */
const PATHS_AT_ONCE = 200;
const NAMED_MAX = 20;
/** The remote's name for the repository itself. */
export const ITSELF = ".";

const refused = (reason: ShipRefusal, said: string): Refused => ({ kind: "refused", reason, said });
const goesTo = (remote: string) => `The repository has a remote now, ${remote}, so the work would be pushed there.`;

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
		if (work.local && onto.remote !== ITSELF) return refused("failed", goesTo(onto.remote));
		const commit = await commitIn(at, work.commit, context);
		if (typeof commit !== "string") return commit;
		/** Asked only after an earlier call's result was looked for: the worktree may have changed since. */
		const unready = async () =>
			there ? notReady(at, commit, context) : refused("failed", `There is no worktree at ${record.path}.`);

		if (work.how === "pull") {
			if (onto.remote === ITSELF) return refused("no-remote", "The repository has no remote.");
			// The recorded one can be another by now, so it is only looked at, never pushed to.
			const current = there ? await line(at, ["branch", "--show-current"], context) : undefined;
			return shipPull(
				at,
				{ ...work, commit, onto, head: current || undefined, recorded: record.branch, unready },
				context,
			);
		}

		const tip = await tipOf(at, onto, context);
		const landed = await landedIn(at, { ticket: work.ticket, commit }, tip, context);
		if (landed !== undefined) return { kind: "merged", commit: landed, base: onto.base };
		const problem = await unready();
		if (problem !== undefined) return problem;
		const message = [work.title.trim(), wrapped(work.body), marksOf({ ticket: work.ticket, commit }).join("\n")];
		const made = await commitOnto(host, at, onto, tip, { theirs: commit, message }, context);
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

/**
 * What keeps the merge that `shipWork` would make now out of the checkout of `base`; `null`: nothing there does. It
 * fails where that merge would go to a remote.
 */
export function blockedBase(
	host: Host,
	record: Pick<WorktreeRecord, "repoRoot" | "path">,
	{ commit, base }: { readonly commit: string; readonly base: string },
	context: Context,
): Promise<BlockedBase | null> {
	return turnIn(record.repoRoot, async () => {
		const repo = await repositoryIn(host, record.repoRoot, context);
		const { at } = await placeOf(host, record, repo.root, context);
		const onto = { remote: await remoteOf(at, context), base };
		if (onto.remote !== ITSELF) throw new Error(goesTo(onto.remote));
		const theirs = await commitIn(at, commit, context);
		if (typeof theirs !== "string") return null;
		const tip = await tipOf(at, onto, context);
		const tree = await mergeTree(at, { tip, theirs }, context);
		// Shipping answers a conflict before it comes to the checkout.
		if (typeof tree !== "string") return null;
		const checkout = await checkoutOf(host, at, base, context);
		return checkout === undefined ? null : inTheWay(checkout, base, { tip, tree }, context);
	});
}

/**
 * The checkout that has `base`, also while a rebase or a bisect that began on it is not finished. `undefined`: there is
 * none, so the branch can move by itself.
 */
async function checkoutOf(host: Host, at: Machine, base: string, context: Context): Promise<Machine | undefined> {
	for (const { path, branch } of await worktreesIn(host, at.folder, context)) {
		if ((branch ?? base) !== base || !(await isCheckedOut(host.env, path, context))) continue;
		const there = at.in(path);
		if (branch === base || (await leftBranch(there, context)) === base) return there;
	}
	return undefined;
}

/** The branch that a rebase or a bisect left at `at`, and goes back to at its end. */
async function leftBranch(at: Machine, context: Context): Promise<string | undefined> {
	const gitDir = (await must(at, ["rev-parse", "--absolute-git-dir"], context)).trim();
	for (const file of ["rebase-merge/head-name", "rebase-apply/head-name", "BISECT_START"]) {
		const found = await at.files.readTextFile(appendedPath(gitDir, file)!, context);
		if (found.ok) return found.value.trim().replace(/^refs\/heads\//, "");
		if (found.error.code !== "not_found") throw found.error;
	}
	return undefined;
}

/**
 * What in the checkout of `base` keeps `tree` out: changes to the files that it changes too, files that git ignores
 * included, or a git command that is not finished there.
 */
async function inTheWay(
	checkout: Machine,
	base: string,
	{ tip, tree }: { readonly tip: string; readonly tree: string },
	context: Context,
): Promise<BlockedBase | null> {
	const names = async (args: readonly string[]) => (await must(checkout, args, context)).split("\0").filter(Boolean);
	const compare = ["diff", "--name-only", "--no-renames", "-z"];
	const incoming = new Set(await names([...compare, tip, tree]));
	const added = await names([...compare, "--diff-filter=A", tip, tree]);
	const status = await names([
		// Whoever works there may need the lock of its index.
		...["--no-optional-locks", "status", "--porcelain", "-z", "--no-renames"],
		...["--untracked-files=all", "--ignore-submodules=all"],
	]);
	const present = status.map((row) => row.slice(3));
	const folders = new Set(added.flatMap((file) => [...file.matchAll(/\//g)].map(({ index }) => file.slice(0, index))));
	// A new file can take the place of an ignored one, and so can a new folder.
	for (const [paths, whole] of [
		[added, []],
		[[...folders], ["--directory"]],
	] as const)
		for (let from = 0; from < paths.length; from += PATHS_AT_ONCE) {
			const ignored = ["--literal-pathspecs", "ls-files", "--others", "--ignored", "--exclude-standard", "-z"];
			present.push(...(await names([...ignored, ...whole, "--", ...paths.slice(from, from + PATHS_AT_ONCE)])));
		}
	const overlaps = [...new Set(present)].filter(
		(file) => incoming.has(file) || folders.has(file) || added.some((each) => file.startsWith(`${each}/`)),
	);
	const count = overlaps.length;
	if (count === 0 && (await unfinishedIn(checkout, context)) === undefined) return null;
	return {
		path: checkout.folder,
		base,
		count,
		overlapping: count,
		overlaps: overlaps.slice(0, NAMED_MAX),
		others: [],
	};
}

const blockedSaid = ({ path, base, count, overlaps }: BlockedBase) =>
	`${base} is checked out in ${path}, ${
		count === 0
			? "where a git command, such as a merge or a rebase, is not finished"
			: `with changes that are not committed to files that this work changes too (${count}): ${overlaps.join(", ")}`
	}`;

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
 * Why what is at the worktree's path can't go on as the work at `commit`: another checkout took its place, it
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

/** What git keeps of a command that waits to go on, also in a clean worktree (T3 Code's `PAUSED_OPERATION_STATES`). */
const PAUSED = [
	"rebase-merge",
	"rebase-apply",
	"MERGE_HEAD",
	"MERGE_AUTOSTASH",
	"CHERRY_PICK_HEAD",
	"REVERT_HEAD",
	"sequencer",
	"BISECT_LOG",
];

/** What git keeps of a command that is not finished in the checkout at `at`. */
async function unfinishedIn(at: Machine, context: Context): Promise<string | undefined> {
	const gitDir = (await must(at, ["rev-parse", "--absolute-git-dir"], context)).trim();
	for (const state of PAUSED) if (await exists(at.files, appendedPath(gitDir, state)!, context)) return state;
	return undefined;
}

/**
 * Removes the worktree of merged work where it holds nothing else. Its branch stays. `heldBy`: who still needs it. The
 * merge is looked up on `base` as `shipWork` does, so a caller that is wrong about it removes nothing.
 */
export function removeShipped(
	host: Host,
	record: WorktreeRecord,
	{
		ticket,
		commit,
		base,
		heldBy,
	}: Pick<ShipWork, "ticket" | "commit"> & Pick<Integration, "heldBy"> & { base: string },
	context: Context,
): Promise<RemoveShippedResult> {
	const { repoRoot, path } = record;
	return inTurn(repoRoot, async () => {
		if (await isCheckedOut(host.env, path, context)) {
			const root = new Machine(host.env, repoRoot);
			const tip = await tipOf(root, { remote: await remoteOf(root, context), base }, context);
			if ((await landedIn(root, { ticket, commit }, tip, context)) === undefined)
				return refused("failed", `${base} does not have ${commit} as the work of this ticket.`);
			const problem = (await notOwn(host, { ...record, base: commit }, commit, context)) ?? (await onlyThere());
			if (problem !== undefined) return problem;
			const held = await heldBy();
			if (held !== undefined) return refused("failed", held);
			await removeCheckout(host, record, { force: false }, context);
		}
		// Also after a removal that was cut short.
		if (await exists(host.env, path, context)) return refused("failed", `Files are left at ${path}.`);
		return { kind: "removed" };
	});

	/** What a removal would lose without git saying so: paused work, ignored files and changes git was told not to look at. */
	async function onlyThere(): Promise<Refused | undefined> {
		const at = new Machine(host.env, path);
		const unfinished = await unfinishedIn(at, context);
		if (unfinished !== undefined) return refused("dirty", `A git command is not finished there (${unfinished}).`);
		const hidden = (await must(at, ["ls-files", "-v", "-z"], context))
			.split("\0")
			.find((row) => /^[a-zS] /.test(row));
		if (hidden !== undefined) return refused("dirty", `Git does not look for changes in ${hidden.slice(2)}.`);
		// Of folders git names only those it does not look into: other repositories, also deep in installed packages.
		const list = await must(at, ["ls-files", "--others", "--ignored", "--exclude-standard", "-z"], context);
		const ignored = list.split("\0").filter(Boolean);
		const repository = ignored.find((file) => file.endsWith("/"));
		if (repository !== undefined) return refused("dirty", `There is another git repository in ${repository}.`);
		const { changed, added } = await packagesSince(host.env, path, ignored, context);
		if (changed[0] !== undefined) return refused("dirty", `${changed[0]} is not as the worktree's setup left it.`);
		for (const file of added)
			if (!(await isShared(file)))
				return refused("dirty", `Git ignores ${file}, and the worktree's setup did not install it.`);
		return undefined;
	}

	/** Whether a file is a link to the main checkout's own, such as its `.env`. */
	async function isShared(file: string): Promise<boolean> {
		const found = await host.env.fileInfo(appendedPath(path, file)!, context);
		if (!found.ok) throw found.error;
		if (found.value.kind !== "symlink") return false;
		const [target, main] = await Promise.all(
			[path, repoRoot].map((root) => host.env.canonicalPath(appendedPath(root, file)!, context)),
		);
		return target!.ok && main!.ok && target!.value === main!.value;
	}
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
			(await commitOnto(host, at, onto, tip, { from: merge, theirs: `${merge}^1`, message }, context));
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
		const found = await repositoryUrl(at, context);
		// Offline or a slow GitHub says nothing about whether a pull request can be opened.
		return typeof found !== "string" && found.reason === "no-github" ? "no-github" : null;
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
async function inTurn<T extends ShipResult | RevertResult | MergeCheck | IntegrateResult | RemoveShippedResult>(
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

/** The lines by which a merge commit names the work it has. */
const marksOf = ({ ticket, commit }: Pick<ShipWork, "ticket" | "commit">) => [
	`Ticket: ${ticket}`,
	`Ticket-Commit: ${commit}`,
];

/** The merge that `shipWork` made of a ticket's `commit` before `tip`, unless it was taken back since. */
async function landedIn(at: Machine, work: Pick<ShipWork, "ticket" | "commit">, tip: string, context: Context) {
	const landed = await commitSaying(at, marksOf(work), `${work.commit}..${tip}`, context);
	if (landed === undefined) return undefined;
	const undone = await commitSaying(at, [reverts(landed)], `${landed}..${tip}`, context);
	return undone === undefined ? landed : undefined;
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
	host: Host,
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
		const checkout = onto.remote === ITSELF ? await checkoutOf(host, at, onto.base, context) : undefined;
		const blocked = checkout === undefined ? null : await inTheWay(checkout, onto.base, { tip, tree }, context);
		if (blocked !== null) return { ...refused("base-in-use", blockedSaid(blocked)), base: onto.base };
		const commit = (await must(at, ["commit-tree", tree, "-p", tip, ...paragraphs], context)).trim();
		const problem =
			checkout === undefined
				? await push(at, onto.remote, commit, onto.base, context)
				: await fastForward(checkout, { base: onto.base, tip, commit }, context);
		if (problem === undefined) return commit;
		if (!problem.changed || retries === RETRIES) return problem.refusal;
	}
}

/**
 * Brings the checkout of `base` at `tip` along to `commit`, with what is changed there left as it is. `changed`: the
 * checkout is not as it was just before.
 */
async function fastForward(
	checkout: Machine,
	{ base, tip, commit }: Readonly<Record<"base" | "tip" | "commit", string>>,
	context: Context,
) {
	const ref = `refs/heads/${base}`;
	if ((await line(checkout, ["for-each-ref", `--points-at=${tip}`, "--format=%(HEAD)", ref], context)) !== "*")
		return { changed: true, refusal: refused("failed", `${checkout.folder} is no longer on ${base} at ${tip}.`) };
	// The person's settings could stash their changes or leave the branch where it is.
	const options = ["--ff-only", "--no-autostash", "--no-squash", "--no-overwrite-ignore", "--no-stat"];
	const argv = ["git", "merge", ...options, commit];
	const output = await run(checkout, argv, context, LONG_S);
	if (await contains(checkout, ref, commit, context)) return undefined;
	const { said } = new CommandFailed(argv, output);
	const changed =
		// Another branch was checked out by then.
		output.exitCode === 0 ||
		/would be overwritten by merge|would lose untracked files|Not possible to fast-forward|cannot lock ref|index\.lock/.test(
			said,
		);
	return { changed, refusal: refused("failed", said) };
}

/**
 * Pushes without force; `changed`: the branch is not as it was just before, or is checked out here by now.
 * `isSure`: git or the remote refused the branch in so many words. Without that the remote may have taken the commit: a
 * connection that ended after it did can look like a `pre-push` hook that refused.
 */
async function push(at: Machine, remote: string, commit: string, branch: string, context: Context) {
	const itself = remote === ITSELF;
	const refusing = "--receive-pack=git -c receive.denyCurrentBranch=refuse receive-pack";
	const to = `${commit}:refs/heads/${branch}`;
	const argv = ["git", "push", "--porcelain", ...(itself ? [refusing] : []), remote, to];
	const output = await run(at, argv, context, LONG_S);
	if (output.exitCode === 0) return undefined;
	const { said } = new CommandFailed(argv, output);
	// The remote's own words when another push arrives at the same moment.
	const behind = /\[rejected\]|cannot lock ref|failed to update ref|incorrect old value/.test(said);
	const changed = behind || (itself && /\[remote rejected\] \(branch is currently checked out\)/.test(said));
	const forbidden = /\[remote rejected\]|permission to \S+ denied|error: 403|write access|read.only/i.test(said);
	const reason = behind || !forbidden || itself ? "failed" : "protected";
	const isSure = output.stdout
		.split(/\r?\n/)
		.some(
			(row) =>
				row.startsWith("!\t") && /\t\[(remote )?rejected\]/.test(row) && row.includes(`:refs/heads/${branch}\t`),
		);
	return { changed, isSure, refusal: refused(reason, said) };
}

/** Where the remote takes pushes, which can be another place than the one it fetches from. */
const pushUrl = async (at: Machine, remote: string, context: Context) =>
	(await must(at, ["remote", "get-url", "--push", remote], context)).trim();

/** Whether `commit` has `other` in its history; no where one of them is not here. */
const contains = async (at: Machine, commit: string, other: string, context: Context) =>
	other !== "" && (await line(at, ["merge-base", "--is-ancestor", other, commit], context)) !== undefined;

/** The commit `branch` is at now where the remote takes pushes, fetched; `undefined`: there is no such branch. */
async function branchOn(at: Machine, remote: string, branch: string, context: Context): Promise<string | undefined> {
	const ref = `refs/heads/${branch}`;
	const url = await pushUrl(at, remote, context);
	const listed = await must(at, ["ls-remote", url, ref], context, FETCH_S);
	const tip = listed
		.split("\n")
		.find((row) => row.endsWith(`\t${ref}`))
		?.split("\t")[0];
	if (tip !== undefined && (await line(at, ["cat-file", "-t", tip], context)) === undefined)
		await must(at, ["fetch", "--no-tags", url, ref], context, FETCH_S);
	return tip;
}

type Pull = Readonly<Record<"url" | "state" | "headRefOid" | "baseRefName", string>> & {
	readonly number: number;
	readonly isCrossRepository: boolean;
};

/**
 * What Pi last began to do on GitHub for a worktree's work, saved before it is begun, because its answer can be lost.
 * `push`: `commit` goes to `head`. `open`: it is there, and a pull request was asked for. `done`: `number` has it.
 */
type PullNote = {
	readonly step: "push" | "open" | "done";
	/** The repository's page on GitHub, which holds no sign-in as a remote's address can. */
	readonly repository: string;
	readonly head: string;
	readonly base: string;
	readonly commit: string;
	/** The work's own pull request, once that is known. */
	readonly number?: number;
	/** The newest pull request of `head` before, 0 for none: one that Pi asked for has a higher number. */
	readonly after: number;
};

type PullWork = Pick<ShipWork, "worktreeId" | "commit" | "title" | "body"> & {
	readonly onto: Onto;
	/** The branch the worktree is known to be on now, and the one its record has. */
	readonly head: string | undefined;
	readonly recorded: string;
	readonly unready: () => Promise<Refused | undefined>;
};

/** Brings the work to its branch and opens its pull request, or finds the one that has it. Nothing uncertain is repeated. */
async function shipPull(
	at: Machine,
	{ worktreeId, commit, title, body, onto, head, recorded, unready }: PullWork,
	context: Context,
): Promise<ShipResult> {
	const { remote, base } = onto;
	const repository = await repositoryUrl(at, context);
	if (typeof repository !== "string") return repository;
	const note = pullNote(at, worktreeId, context);
	const before = await note.read();
	const holds = async ({ headRefOid }: Pull, id: string) => {
		if (headRefOid === id) return true;
		if (headRefOid === "") return false;
		// Others added to it, and its branch can be gone.
		if ((await line(at, ["cat-file", "-t", headRefOid], context)) === undefined)
			await run(at, ["git", "fetch", "--no-tags", await pushUrl(at, remote, context), headRefOid], context, FETCH_S);
		return contains(at, headRefOid, id, context);
	};
	const done = async ({ number, url }: Pick<Pull, "number" | "url">, branch: string): Promise<ShipResult> => {
		await note.write({ step: "done", repository, head: branch, base, commit, number, after: number });
		return { kind: "pull", number, url };
	};
	/** Only what GitHub shows counts: a push says nothing of a pull request that is somewhere else. */
	const shown = async (number: number, branch: string): Promise<ShipResult> => {
		let last: Pull | undefined;
		for (const ms of SHOWS_AFTER_MS) {
			await sleep(ms, context);
			const pulls = await pullsOf(at, repository, branch, context);
			if (!Array.isArray(pulls)) return pulls;
			last = pulls.find((pull) => pull.number === number);
			if (last?.state === "CLOSED") return closed(last);
			if (last?.baseRefName === base && (await holds(last, commit))) return done(last, branch);
		}
		const what =
			last === undefined
				? `doesn't list the pull request #${number} from ${branch}`
				: `shows the pull request #${number} into ${last.baseRefName} at ${last.headRefOid || "no commit"}`;
		return refused(
			"failed",
			`${commit} is on ${branch} at ${remote}, but GitHub ${what}, so Pi can't tell that it has the work. Try again in a moment: Pi only looks again and pushes nothing. If it stays so, look at it in ${repository}.`,
		);
	};

	const noted = before === undefined ? undefined : await notedPull(at, before, repository, holds, context);
	if (noted !== undefined && "kind" in noted) return noted;
	if (before !== undefined) {
		const isSame = before.head === head && before.base === base;
		if (noted !== undefined && before.base === base && (await holds(noted, commit))) return done(noted, before.head);
		const isMerged = noted?.state === "MERGED";
		const isSettled = before.step === "done" || (noted !== undefined && (await holds(noted, before.commit)));
		// Work that goes on after a merge is new. Anything else would be a guess.
		if (isMerged ? !isSettled || before.commit === commit : !isSame)
			return refused(
				"failed",
				isMerged
					? `The pull request #${noted.number} was merged, and Pi can't tell that it had ${before.commit}: ${noted.url}. Pi pushed nothing and opened no other one. Look at what was merged, then ship the work another way.`
					: `Pi began to ship this work from ${before.head} into ${before.base}${noted === undefined ? "" : `, as pull request #${noted.number}`}. It is on ${head ?? "no known branch"} now and meant for ${base}. Pi pushed nothing. Go back to that branch and base and try again, or ship the work another way.`,
			);
	}

	let open = noted?.state === "OPEN" ? noted : undefined;
	let after = before?.after ?? 0;
	if (open === undefined) {
		for (const name of new Set([recorded, head ?? recorded])) {
			const pulls = await pullsOf(at, repository, name, context);
			if (!Array.isArray(pulls)) return pulls;
			// An older one of a branch with the same name, whose work reached the base since, is not this work's.
			const known = `refs/remotes/${remote}/${base}`;
			for (const pull of pulls.filter(({ baseRefName }) => baseRefName === base)) {
				if (pull.state !== "CLOSED") {
					if (await holds(pull, commit)) return done(pull, name);
				} else if (
					(await contains(at, commit, pull.headRefOid, context)) &&
					!(await contains(at, known, pull.headRefOid, context))
				)
					return closed(pull);
			}
			if (name !== head) continue;
			open = pulls.find(({ state, baseRefName }) => state === "OPEN" && baseRefName === base);
			after = Math.max(0, ...pulls.map(({ number }) => number));
		}
	}
	if (head === base) return refused("failed", `The worktree is on ${head} itself.`);
	const problem = (await unready()) ?? (await notThere(at, remote, repository, context));
	if (problem !== undefined) return problem;
	if (head === undefined)
		return refused(
			"failed",
			"The worktree is not known to be on a branch, so Pi pushed nothing. Check out the branch of this work there and try again, or ship the work another way.",
		);

	const own = open === undefined ? {} : { number: open.number };
	const next = { repository, head, base, commit, ...own, after } as const;
	const tip = await branchOn(at, remote, head, context);
	const isThere = tip === commit || (tip !== undefined && (await contains(at, tip, commit, context)));
	// Whoever brought it there may take it back before GitHub shows it, and a retry must not push over that.
	if (isThere) await note.write({ ...next, step: "push" });
	if (tip !== commit) {
		if (isThere)
			return open !== undefined
				? shown(open.number, head)
				: refused(
						"failed",
						`${head} on ${remote} is at ${tip}, which has more than the reviewed commit ${commit}, and it has no open pull request. Pi opened none.`,
					);
		if (before?.commit === commit)
			return refused(
				"failed",
				`Pi began to push ${commit} to ${head} on ${remote} before. The branch ${tip === undefined ? "is not there" : `is at ${tip}`} now, so the push failed, such as by a \`pre-push\` hook, or someone took it back. Pi did not push again. To go on, push the commit to that branch yourself and try again, or ship the work another way.`,
			);
		await note.write({ ...next, step: "push" });
		const failed = await push(at, remote, commit, head, context);
		if (failed?.isSure) {
			await (before === undefined ? note.clear() : note.write(before));
			return failed.refusal;
		}
		if (failed !== undefined && (await branchOn(at, remote, head, context)) !== commit) return failed.refusal;
	}
	if (open !== undefined) return shown(open.number, head);

	await note.write({ ...next, step: "open" });
	let opened: Pick<Pull, "number" | "url">;
	try {
		opened = await openPull(at, { base }, head, { title, body }, context);
	} catch (error) {
		// The commit is on its branch all the same.
		if (error instanceof CommandFailed && opensNone(error.said)) await note.write({ ...next, step: "push" });
		throw error;
	}
	if (!isIn(repository, opened)) return refused("failed", `gh opened ${opened.url}, which is not in ${repository}.`);
	await note.write({ ...next, step: "open", number: opened.number });
	return shown(opened.number, head);
}

/**
 * Why a push to `remote` is not known to reach `repository`, and only that. It can go to a fork or a mirror while `gh`
 * works on another repository. The refusal has no address, which can hold a sign-in.
 */
async function notThere(
	at: Machine,
	remote: string,
	repository: string,
	context: Context,
): Promise<Refused | undefined> {
	const urls = (await must(at, ["remote", "get-url", "--push", "--all", remote], context)).trim().split(/\r?\n/);
	for (const url of urls) {
		const to = await pageOf(at, url, new URL(repository), context);
		if (to?.toLowerCase() === repository.toLowerCase()) continue;
		// A renamed one still takes pushes under its old name.
		const known = to === undefined ? undefined : await asked<{ url: string }>(at, viewing(to), context);
		if (known !== undefined && !("kind" in known) && known.url === repository) continue;
		return refused(
			"failed",
			`${remote} pushes to ${to ?? "an address that is not known to be on GitHub"}, and the pull request belongs in ${repository}. Pi pushed nothing. Have ${remote} push only there and try again, or ship the work another way.`,
		);
	}
	return undefined;
}

/** The page of the repository at a remote's address, where that is on the host of `github`. */
async function pageOf(at: Machine, address: string, github: URL, context: Context): Promise<string | undefined> {
	const page = (path: string) => {
		const name = path.replace(/^\/+|\/+$/g, "").replace(/\.git$/, "");
		return /^[\w.-]+\/[\w.-]+$/.test(name) ? `${github.origin}/${name}` : undefined;
	};
	const url = address.includes("://") && URL.canParse(address) ? new URL(address) : undefined;
	if (url !== undefined && /^https?:$/.test(url.protocol))
		return url.host === github.host ? page(url.pathname) : undefined;
	const short = address.includes("://") ? null : /^(?:[^@/\s]+@)?([^:/\s]{2,}):(.+)$/.exec(address);
	const [host, path] =
		url !== undefined && /^(ssh|git\+ssh|ssh\+git):$/.test(url.protocol)
			? [url.hostname, url.pathname]
			: [short?.[1] ?? "", short?.[2] ?? ""];
	if (!/^\w[\w.-]*$/.test(host)) return undefined;
	const isGitHub = (name: string) => name === github.hostname || name === `ssh.${github.hostname}`;
	if (isGitHub(host.toLowerCase())) return page(path);
	// A name of the person's own ssh config, such as for a second account.
	const { exitCode, stdout } = await run(at, ["ssh", "-G", host], context);
	const real = exitCode === 0 ? /^hostname (\S+)$/m.exec(stdout)?.[1] : undefined;
	return real !== undefined && isGitHub(real.toLowerCase()) ? page(path) : undefined;
}

/** Kept in the repository under the worktree's id, so that a renamed or another branch doesn't lose it. */
function pullNote(at: Machine, worktreeId: string, context: Context) {
	const key = `pi-ship.${worktreeId}.pull`;
	return {
		read: async (): Promise<PullNote | undefined> => {
			const said = await line(at, ["config", "--local", "--get", key], context);
			return said === undefined ? undefined : (JSON.parse(said) as PullNote);
		},
		write: (note: PullNote) => must(at, ["config", "--local", key, JSON.stringify(note)], context),
		clear: () => must(at, ["config", "--local", "--unset-all", key], context),
	};
}

/**
 * The pull request that a note is about, open or merged; `undefined`: none was asked for yet. Refused where it was closed,
 * or where it can't be told from others.
 */
async function notedPull(
	at: Machine,
	{ step, repository, head, base, commit, number, after }: PullNote,
	now: string,
	holds: (pull: Pull, id: string) => Promise<boolean>,
	context: Context,
): Promise<Pull | Refused | undefined> {
	const what = number === undefined ? `a pull request from ${head} into ${base}` : `the pull request #${number}`;
	const unsure = (why: string) =>
		refused(
			"failed",
			`Pi began to ship ${commit} as ${what} in ${repository} before, and can't tell how that ended: ${why}. Pi pushed nothing and opened no other one. Look at it there. Where there is none, open it yourself from that branch and try again, or ship the work another way.`,
		);
	if (repository !== now) return unsure(`the repository on GitHub is ${now} now`);
	const pulls = await pullsOf(at, repository, head, context);
	if (!Array.isArray(pulls)) return pulls;
	const ours = pulls.filter((pull) =>
		number !== undefined
			? pull.number === number
			: pull.number > after && (step === "open" || pull.baseRefName === base),
	);
	if (step === "push" && number === undefined && ours.length === 0) return undefined;
	const [found, other] = ours;
	if (found === undefined) return unsure("GitHub lists none");
	if (other !== undefined) return unsure(`GitHub lists ${ours.map((pull) => `#${pull.number}`).join(" and ")}`);
	if (found.state === "CLOSED") return closed(found);
	if (found.baseRefName !== base) return unsure(`#${found.number} goes into ${found.baseRefName}`);
	if (number === undefined && !(await holds(found, commit)))
		return unsure(`#${found.number} is not known to have that commit`);
	return found;
}

const closed = ({ number, url }: Pull) =>
	refused(
		"failed",
		`The pull request #${number} of this work was closed: ${url}. Pi opens no other one and pushes nothing. Reopen it and try again, or ship the work another way.`,
	);

const isIn = (repository: string, { number, url }: Pick<Pull, "number" | "url">) =>
	url === `${repository}/pull/${number}`;

/** Whether `gh` failed with an answer that says no pull request was made. Any other failure can come after it was. */
const opensNone = (said: string) =>
	/gh auth login|GH_TOKEN/i.test(said) ||
	(said.includes("(createPullRequest)") &&
		/No commits between|(Head|Base) (sha|ref) |must be a collaborator|does not have the correct permissions|Resource not accessible/i.test(
			said,
		));

/** The pull requests from `branch` of `repository` itself, not of a fork, newest first. */
async function pullsOf(at: Machine, repository: string, branch: string, context: Context): Promise<Pull[] | Refused> {
	const fields = "number,url,state,headRefOid,baseRefName,isCrossRepository";
	const argv = ["pr", "list", "--head", branch, "--state", "all", "--limit", "100", "--json", fields];
	const pulls = await asked<Pull[]>(at, argv, context);
	return Array.isArray(pulls) ? pulls.filter((pull) => !pull.isCrossRepository && isIn(repository, pull)) : pulls;
}

const viewing = (...page: readonly string[]) => ["repo", "view", ...page, "--json", "url"];

/** The page of the repository that `gh pr` works on here. */
async function repositoryUrl(at: Machine, context: Context): Promise<string | Refused> {
	const found = await asked<{ url: string }>(at, viewing(), context);
	return "kind" in found ? found : found.url;
}

async function asked<T extends object>(at: Machine, args: readonly string[], context: Context): Promise<T | Refused> {
	const argv = ["gh", ...args];
	let output: Output;
	try {
		output = await run(at, argv, context, GH_S);
	} catch (error) {
		context.abortSignal?.throwIfAborted();
		return error instanceof CommandFailed
			? refused("failed", error.said)
			: refused("no-github", "gh can't be started.");
	}
	if (output.exitCode === 0) return JSON.parse(output.stdout) as T;
	const { said } = new CommandFailed(argv, output);
	return refused(/gh auth login|GH_TOKEN/i.test(said) ? "no-github" : "failed", said);
}
