// The uncommitted changes as they are at one moment: the whole work tree written as a git tree, through an index of its
// own, so nothing of the person's index or files moves. A commit is made from these exact contents, however long the
// review took and whatever an agent wrote meanwhile.
import { type Context, invalid, uuidv7 } from "@earendil-works/pi-roam/v1";
import { type ChangedFile, FILES_MAX } from "./contract.ts";
import type { Machine } from "./git.ts";
import { messages } from "./messages.ts";

/** One changed file as git's objects have it, with its patch's parts. */
export type Entry = {
	readonly file: ChangedFile;
	readonly before: { readonly mode: string; readonly blob: string };
	readonly after: { readonly mode: string; readonly blob: string };
	/** The patch up to its first hunk, then each hunk whole. */
	readonly head: string;
	readonly hunks: readonly string[];
};

export type Snapshot = { readonly id: string; readonly head: string; readonly tree: string };

const OBJECT = /^[0-9a-f]{40,64}$/;
/** Past this many hunks a file goes whole: nobody sorts more by hand, and each one costs the model. */
const HUNKS_MAX = 30;
/** Files a tool writes: their hunks say nothing on their own. */
const GENERATED =
	/(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|Cargo\.lock|poetry\.lock|uv\.lock|composer\.lock|Gemfile\.lock|go\.sum|flake\.lock)$|\.(min\.(js|css)|map|snap|svg)$/;
/** An update-index call stays below Windows' limit of 32,767 characters a command. */
const ARGUMENTS_MAX = 20_000;

export const isGenerated = (path: string): boolean => GENERATED.test(path);

export async function takeSnapshot(git: Machine, context: Context): Promise<Snapshot> {
	const [head, folder, index] = await Promise.all([
		git.ask(["rev-parse", "--verify", "--quiet", "HEAD^{commit}"], context),
		git.read(["rev-parse", "--absolute-git-dir"], context),
		git.read(["rev-parse", "--path-format=absolute", "--git-path", "index"], context),
	]);
	const own = `${folder.trim()}/pi-commits-${uuidv7()}.index`;
	const env = { GIT_INDEX_FILE: own };
	try {
		// The person's index knows which files are unchanged; without it git reads every one again.
		const known = await git.files.readBinaryFile(index.trim(), context);
		if (known.ok) await git.files.writeFile(own, known.value, context);
		await git.must(["git", "add", "--all"], context, { env });
		const tree = (await git.must(["git", "write-tree"], context, { env })).trim();
		return snapshotOf(`${head ?? ""}.${tree}`);
	} finally {
		await git.files.remove(own, { force: true }, context);
	}
}

export function snapshotOf(id: string): Snapshot {
	const [head = "", tree = "", ...rest] = id.split(".");
	if ((head !== "" && !OBJECT.test(head)) || !OBJECT.test(tree) || rest.length > 0)
		throw invalid("args", "commits: no such snapshot; read the changes again", {
			message: messages.message("moved"),
		});
	return { id, head, tree };
}

/** What `snapshot` changed since its commit. */
export async function entriesOf(git: Machine, { head, tree }: Snapshot, context: Context): Promise<readonly Entry[]> {
	const from = head === "" ? (await git.read(["hash-object", "-t", "tree", "/dev/null"], context)).trim() : head;
	const diff = (...how: string[]) =>
		git.read(["diff", "--no-ext-diff", "--no-textconv", "-M", ...how, from, tree, "--"], context);
	const [raw, counts, patch] = await Promise.all([
		diff("--raw", "--no-abbrev", "-z"),
		diff("--numstat", "-z"),
		diff("--patch", "--unified=3", "--full-index", "--src-prefix=a/", "--dst-prefix=b/"),
	]);
	const changed = rawEntries(raw);
	if (changed.length > FILES_MAX)
		throw invalid("args", `commits: ${changed.length} files changed, more than ${FILES_MAX}`, {
			message: messages.message("tooMany", changed.length),
		});
	const lines = lineCounts(counts);
	const patches = patch.split(/^(?=diff --git )/m).filter((each) => each !== "");
	return changed.map((entry, at) => {
		const { added, removed, binary } = lines[at] ?? { added: 0, removed: 0, binary: false };
		const [patchHead = "", ...hunks] = (patches[at] ?? "").split(/^(?=@@ )/m);
		const whole =
			entry.status !== "modified" ||
			entry.before.mode !== entry.after.mode ||
			hunks.length > HUNKS_MAX ||
			isGenerated(entry.path) ||
			// Bytes that are no UTF-8 would not come back from this text as they were.
			patches[at]?.includes("\uFFFD") === true;
		return {
			file: {
				path: entry.path,
				previous: entry.previous,
				status: entry.status,
				added,
				removed,
				binary,
				hunks: whole || hunks.length < 2 ? [] : hunks.map(hunkOf),
			},
			before: entry.before,
			after: entry.after,
			head: patchHead,
			hunks,
		};
	});
}

type Raw = Pick<ChangedFile, "path" | "previous" | "status"> & Pick<Entry, "before" | "after">;

function rawEntries(text: string): readonly Raw[] {
	const fields = text.split("\0");
	const entries: Raw[] = [];
	for (let at = 0; at + 1 < fields.length; ) {
		const [, from = "", to = "", old = "", now = "", letter = ""] =
			/^:(\d+) (\d+) (\w+) (\w+) ([A-Z])/.exec(fields[at++]!) ?? [];
		const first = fields[at++]!;
		const renamed = letter === "R" || letter === "C";
		const path = renamed ? fields[at++]! : first;
		const status =
			letter === "A" || letter === "C" ? "added" : letter === "D" ? "deleted" : renamed ? "renamed" : "modified";
		entries.push({
			path,
			previous: status === "renamed" ? first : null,
			status,
			before: { mode: from, blob: old },
			after: { mode: to, blob: now },
		});
	}
	return entries;
}

function lineCounts(text: string) {
	const fields = text.split("\0");
	const counts: { added: number; removed: number; binary: boolean }[] = [];
	for (let at = 0; at + 1 < fields.length; ) {
		const [added = "", removed = "", path = ""] = fields[at++]!.split("\t");
		if (path === "") at += 2;
		counts.push({ added: Number(added) || 0, removed: Number(removed) || 0, binary: added === "-" });
	}
	return counts;
}

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

function hunkOf(text: string): ChangedFile["hunks"][number] {
	let line = Number(HUNK.exec(text)?.[3] ?? 0);
	const lines: number[] = [];
	let added = 0;
	let removed = 0;
	for (const row of text.split("\n").slice(1)) {
		if (row.startsWith("+") || row.startsWith("-")) lines.push(line);
		if (row.startsWith("+")) added++;
		if (row.startsWith("-")) removed++;
		else if (row.startsWith("+") || row.startsWith(" ")) line++;
	}
	return { from: lines[0] ?? line, to: lines.at(-1) ?? line, added, removed };
}

/** `entry`'s patch with only `hunks` of it (from 0), placed as if the others were never made. */
export function patchWith(entry: Entry, hunks: readonly number[]): string {
	let shift = 0;
	const chosen = [...hunks]
		.sort((a, b) => a - b)
		.map((at) => {
			const text = entry.hunks[at]!;
			const [header, start, old = "1", , now = "1"] = HUNK.exec(text)!;
			const placed = `@@ -${start},${old} +${Number(start) + shift},${now} @@`;
			shift += Number(now) - Number(old);
			return placed + text.slice(header.length);
		});
	return entry.head + chosen.join("");
}

/** What the index takes on for one commit: a file whole, or its hunks up to and with this commit's. */
export type Staged = { readonly entry: Entry; readonly hunks: readonly number[] | undefined };

export async function stage(git: Machine, staged: readonly Staged[], context: Context): Promise<void> {
	const gone: string[] = [];
	const put: string[] = [];
	const patches: string[] = [];
	for (const { entry, hunks } of staged) {
		const { file, before, after } = entry;
		if (file.previous !== null) gone.push(file.previous);
		if (hunks !== undefined) {
			put.push(`${before.mode},${before.blob},${file.path}`);
			patches.push(patchWith(entry, hunks));
		} else if (file.status === "deleted") gone.push(file.path);
		else put.push(`${after.mode},${after.blob},${file.path}`);
	}
	for (const paths of batches(gone))
		await git.must(["git", "update-index", "--force-remove", "--", ...paths], context);
	for (const entries of batches(put))
		await git.must(
			["git", "update-index", "--add", "--replace", ...entries.flatMap((each) => ["--cacheinfo", each])],
			context,
		);
	if (patches.length > 0)
		await git.withFile(
			patches.join(""),
			(path) => git.must(["git", "apply", "--cached", "--whitespace=nowarn", path], context),
			context,
		);
}

function batches(items: readonly string[]): readonly (readonly string[])[] {
	const all: string[][] = [];
	let size = ARGUMENTS_MAX;
	for (const item of items) {
		if (size + item.length > ARGUMENTS_MAX) {
			all.push([]);
			size = 0;
		}
		all.at(-1)!.push(item);
		size += item.length + 16;
	}
	return all;
}
