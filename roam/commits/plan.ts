// Which change goes into which commit. A change is a file, or one hunk of a file whose hunks may be divided; written
// `path` and `path#2`, in the dialog, the model's answer and the agents' tools alike.
import type { ChangedFile, PlannedCommit } from "./contract.ts";

/** Every change of `file`, by name. */
export const changesOf = (file: ChangedFile): readonly string[] =>
	file.hunks.length < 2 ? [file.path] : file.hunks.map((_, index) => `${file.path}#${index + 1}`);

export type Part = {
	readonly file: ChangedFile;
	readonly changes: readonly string[];
	/** The hunks of `file` it holds, from 0; none when it holds the whole file. */
	readonly hunks: readonly number[] | undefined;
	readonly added: number;
	readonly removed: number;
};

/** `changes` by file, in the files' order. */
export function partsOf(files: readonly ChangedFile[], changes: readonly string[]): readonly Part[] {
	const wanted = new Set(changes);
	return files.flatMap((file): Part[] => {
		const all = changesOf(file);
		const here = all.filter((change) => wanted.has(change));
		if (here.length === 0) return [];
		if (here.length === all.length)
			return [{ file, changes: here, hunks: undefined, added: file.added, removed: file.removed }];
		const hunks = here.map((change) => all.indexOf(change));
		const sum = (of: "added" | "removed") => hunks.reduce((total, at) => total + file.hunks[at]![of], 0);
		return [{ file, changes: here, hunks, added: sum("added"), removed: sum("removed") }];
	});
}

/** A commit as the dialog holds it, with what a pull request says about it. */
export type Commit = PlannedCommit & { readonly id: string; readonly name: string; readonly line: string };

/** `commits` with `changes` in commit `to`, or in a `new` one. A commit left empty goes. */
export function moved(
	commits: readonly Commit[],
	changes: readonly string[],
	to: string,
	title: string,
): readonly Commit[] {
	const next = commits.map((commit) => {
		const others = commit.changes.filter((change) => !changes.includes(change));
		return { ...commit, changes: commit.id === to ? [...others, ...changes] : others };
	});
	if (to === "new")
		next.push({ id: `new:${changes[0]}`, title, body: "", changes: [...changes], name: title, line: title });
	return next.filter((commit) => commit.changes.length > 0);
}

/** `commits` without the changes switched `off`; one without any left isn't made. */
export function kept<T extends { readonly changes: readonly string[] }>(
	commits: readonly T[],
	off: readonly string[],
): readonly T[] {
	const out = new Set(off);
	return commits
		.map((commit) => ({ ...commit, changes: commit.changes.filter((change) => !out.has(change)) }))
		.filter((commit) => commit.changes.length > 0);
}

/**
 * The changes each of `commits` names, a whole `path` standing for all of its hunks; `unknown` and `twice` say what is
 * wrong with them.
 */
export function resolved(files: readonly ChangedFile[], commits: readonly { readonly changes: readonly string[] }[]) {
	const byName = new Map<string, readonly string[]>();
	for (const file of files) {
		const all = changesOf(file);
		byName.set(file.path, all);
		for (const change of all) if (!byName.has(change)) byName.set(change, [change]);
	}
	const taken = new Set<string>();
	const unknown: string[] = [];
	const twice: string[] = [];
	const changes = commits.map((commit) =>
		commit.changes.flatMap((name) => {
			const named = byName.get(name);
			if (named === undefined) unknown.push(name);
			return (named ?? []).filter((change) => {
				if (taken.has(change)) twice.push(change);
				return !taken.has(change) && taken.add(change);
			});
		}),
	);
	return { changes, unknown, twice, left: files.flatMap(changesOf).filter((change) => !taken.has(change)) };
}

/** `text` as a branch's name. */
export function branchName(text: string): string {
	const name = text
		.normalize("NFKD")
		.toLowerCase()
		.replace(/[^a-z0-9/]+/g, "-")
		.replace(/\/{2,}/g, "/")
		.replace(/(^|\/)-+|-+(?=\/|$)/g, "$1")
		.slice(0, 60)
		.replace(/^[/-]+|[/-]+$/g, "");
	return name === "" ? "changes" : name;
}
