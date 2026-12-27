// A run: the planned commits, then the push, then the pull request, telling each step as it goes. It stops at the first
// step that fails, and what is committed by then stays.
import { type Context, invalid } from "@earendil-works/pi-roam/v1";
import type { Repository, Run, RunInput, Step } from "./contract.ts";
import { CommandFailed, LONG_S, type Machine } from "./git.ts";
import { messages } from "./messages.ts";
import { branchName, resolved } from "./plan.ts";
import { needsBranch, refusalOf } from "./reach.ts";
import { type Entry, entriesOf, type Staged, snapshotOf, stage } from "./snapshot.ts";

const LINE = 72;

export type Prepared = {
	readonly branch: string;
	readonly fresh: boolean;
	readonly steps: readonly Step[];
	readonly go: (tell: (run: Partial<Run>) => void, context: Context) => Promise<void>;
};

/** Checks `input` against the repository as it is now; nothing is changed before `go`. */
export async function prepare(
	git: Machine,
	repository: Repository,
	input: RunInput,
	context: Context,
): Promise<Prepared> {
	const { commits, upTo } = input;
	if (repository.blocked !== null)
		throw invalid("args", `commits: finish the ${repository.blocked} first`, {
			message: messages.message("blocked", repository.blocked),
		});
	const refusal = refusalOf(repository, upTo, commits.length);
	if (refusal !== undefined)
		throw invalid("args", `commits: can't go up to ${upTo}: ${refusal}`, { message: messages.message(refusal) });
	if (commits.some(({ title }) => title.trim() === "") || (upTo === "pull" && !input.pull?.title.trim()))
		throw invalid("args", "commits: every commit and pull request needs a title", {
			message: messages.message("noTitle"),
		});

	const staged = commits.length === 0 ? [] : await stagedFor(git, input, context);
	const fresh = upTo === "pull" && needsBranch(repository);
	const branch = fresh ? await freeName(git, repository, input.branch ?? "", context) : repository.branch;
	const steps: Step[] = commits.map(({ title }) => ({
		kind: "commit",
		title: title.trim(),
		state: "waiting",
		sha: "",
	}));
	if (upTo !== "commit") steps.push({ kind: "push", title: "", state: "waiting", sha: "" });
	if (upTo === "pull") steps.push({ kind: "pull", title: input.pull!.title.trim(), state: "waiting", sha: "" });

	const go: Prepared["go"] = async (tell, ctx) => {
		let now = steps;
		const step = async (at: number, work: () => Promise<Partial<Step> & { readonly pull?: Run["pull"] }>) => {
			const mark = (change: Partial<Step>) => {
				now = now.map((each, index) => (index === at ? { ...each, ...change } : each));
				return now;
			};
			tell({ steps: mark({ state: "running" }) });
			try {
				const { pull, ...made } = await work();
				tell({ steps: mark({ ...made, state: "done" }), ...(pull === undefined ? {} : { pull }) });
			} catch (error) {
				tell({
					steps: mark({ state: "failed" }),
					problem: error instanceof CommandFailed ? error.said : String(error),
				});
				throw error;
			}
		};
		if (fresh) await git.must(["git", "switch", "--no-track", "--create", branch], ctx);
		for (const [at, commit] of commits.entries())
			await step(at, async () => {
				if (at === 0) await git.must(["git", "reset", "--quiet"], ctx);
				try {
					await stage(git, staged[at]!, ctx);
					const message = [commit.title.trim(), wrapped(commit.body)].filter((part) => part !== "").join("\n\n");
					await git.withFile(
						`${message}\n`,
						(path) =>
							git.must(["git", "commit", "--cleanup=whitespace", "--file", path], ctx, { timeout: LONG_S }),
						ctx,
					);
				} catch (error) {
					// Nothing half staged stays behind: the changes are in the files, as before.
					await git.run(["git", "reset", "--quiet"], ctx);
					throw error;
				}
				return { sha: (await git.must(["git", "rev-parse", "HEAD"], ctx)).trim() };
			});
		if (upTo === "commit") return;
		await step(commits.length, async () => {
			const to = `HEAD:refs/heads/${fresh ? branch : repository.target}`;
			await git.must(["git", "push", "--set-upstream", repository.remote, to], ctx, { timeout: LONG_S });
			return {};
		});
		if (upTo === "push") return;
		await step(commits.length + 1, async () => ({
			pull: await openPull(git, repository, fresh ? branch : repository.target, input.pull!, ctx),
		}));
	};
	return { branch, fresh, steps, go };
}

/** What each commit puts into the index. A divided file is staged from its old contents with every hunk so far. */
async function stagedFor(git: Machine, input: RunInput, context: Context): Promise<readonly (readonly Staged[])[]> {
	const snapshot = snapshotOf(input.snapshot);
	const head = (await git.ask(["rev-parse", "--verify", "--quiet", "HEAD^{commit}"], context)) ?? "";
	if (head !== snapshot.head || (await git.ask(["cat-file", "-e", `${snapshot.tree}^{tree}`], context)) === undefined)
		throw invalid("args", "commits: the branch moved since this snapshot; read the changes again", {
			message: messages.message("moved"),
		});
	const entries = await entriesOf(git, snapshot, context);
	const { changes, unknown, twice } = resolved(
		entries.map(({ file }) => file),
		input.commits,
	);
	const wrong = [
		...unknown.map((name) => `${name} is no change of this snapshot`),
		...twice.map((name) => `${name} is in two commits`),
		...changes.flatMap((names, at) => (names.length === 0 ? [`commit ${at + 1} has no changes`] : [])),
	];
	if (wrong.length > 0)
		throw invalid("args", `commits: ${wrong.join("; ")}`, { message: messages.message("badPlan") });
	const soFar = new Map<Entry, number[]>();
	return changes.map((names) => {
		const mine = new Set(names);
		return entries.flatMap((entry): Staged[] => {
			const { path, hunks } = entry.file;
			if (hunks.length === 0) return mine.has(path) ? [{ entry, hunks: undefined }] : [];
			const here = hunks.flatMap((_, at) => (mine.has(`${path}#${at + 1}`) ? [at] : []));
			if (here.length === 0) return [];
			const all = [...(soFar.get(entry) ?? []), ...here];
			soFar.set(entry, all);
			return [{ entry, hunks: all.length === hunks.length ? undefined : all }];
		});
	});
}

/** `wanted` as a branch name nobody uses yet. */
async function freeName(git: Machine, { remote }: Repository, wanted: string, context: Context): Promise<string> {
	const name = branchName(wanted);
	const refs = await git.read(["for-each-ref", "--format=%(refname)", "refs/heads", "refs/remotes"], context);
	const taken = new Set(
		refs.split("\n").map((ref) =>
			ref
				.trim()
				.replace(/^refs\/heads\//, "")
				.replace(`refs/remotes/${remote}/`, ""),
		),
	);
	for (let count = 1; ; count++) {
		const free = count === 1 ? name : `${name}-${count}`;
		if (!taken.has(free)) return free;
	}
}

export async function openPull(
	git: Machine,
	{ base }: Pick<Repository, "base">,
	branch: string,
	{ title, body }: NonNullable<RunInput["pull"]>,
	context: Context,
): Promise<NonNullable<Run["pull"]>> {
	const said = await git.withFile(
		body,
		(path) =>
			git.must(
				[
					"gh",
					"pr",
					"create",
					"--head",
					branch,
					"--title",
					title.trim(),
					"--body-file",
					path,
					...(base === "" ? [] : ["--base", base]),
				],
				context,
			),
		context,
	);
	const [url, number] = /https?:\/\/\S+\/pull\/(\d+)/.exec(said) ?? [];
	if (url === undefined) throw new Error(`commits: gh gave no pull request: ${said}`);
	return { number: Number(number), url };
}

/** Paragraphs folded at git's customary width; lists, quotes and code stay as written. */
export function wrapped(body: string): string {
	return body
		.trim()
		.split("\n")
		.map((line) => {
			if (line.length <= LINE || /^(\s|[>|`#]|\d+\. |[-*+] )/.test(line)) return line.trimEnd();
			const rows = [""];
			for (const word of line.trim().split(/\s+/)) {
				const row = rows.at(-1)!;
				if (row !== "" && row.length + 1 + word.length > LINE) rows.push(word);
				else rows[rows.length - 1] = row === "" ? word : `${row} ${word}`;
			}
			return rows.join("\n");
		})
		.join("\n");
}
