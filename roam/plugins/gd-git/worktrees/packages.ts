// What a worktree's setup installed, so that a removal can tell it from what anyone added or changed since. The record is
// the index of an empty repository in the worktree's git folder: each file's name and hash, without its contents. It goes
// with the worktree.
import { appendedPath, type Context, sleep } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import { Machine } from "../git.ts";

/** A large install is read once in full. */
const HASH_S = 10 * 60;
/** Git takes a file as old as the index itself for one that may have changed since, and counts whole seconds. */
const SETTLES_MS = 1_100;
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
/** Compares the bytes as they are: no attributes or settings of anyone convert them first, or have a touched file skipped. */
const EXACT = [
	`--attr-source=${EMPTY_TREE}`,
	...["attributesFile=", "autocrlf=false", "trustctime=true", "checkStat=default", "fsmonitor=false"].flatMap(
		(setting) => ["-c", `core.${setting}`],
	),
];
const ENV = { GIT_ATTR_NOSYSTEM: "1" };

const recordOf = async (at: Machine, context: Context) =>
	appendedPath((await at.must(["git", "rev-parse", "--absolute-git-dir"], context)).trim(), "pi-packages")!;

/** Records the packages in the worktree at `path`. Only right after a trusted setup, before anyone else works in it. */
export async function rememberPackages(env: ExecutionEnv, path: string, context: Context): Promise<void> {
	const at = new Machine(env, path);
	const record = await recordOf(at, context);
	await at.must(["git", "init", "--quiet", "--bare", "--template=", "--object-format=sha1", record], context);
	await sleep(SETTLES_MS, context);
	// An alias, for a pipe on every platform: the names are too many for one command.
	const keep =
		"!git ls-files --others --ignored --exclude-standard -z -- ':(glob)**/node_modules/**' | " +
		`git ${EXACT.join(" ")} --git-dir="$PI_PACKAGES" --work-tree=. update-index --add --info-only -z --stdin`;
	await at.must(["git", "-c", `alias.pi-keep=${keep}`, "pi-keep"], context, {
		env: { ...ENV, PI_PACKAGES: record },
		timeout: HASH_S,
	});
}

/**
 * What in the worktree at `path` is not as its setup left it: packages `changed` or gone since, and those of its `ignored`
 * files that were `added`. Without a record all of these are `added`.
 */
export async function packagesSince(env: ExecutionEnv, path: string, ignored: readonly string[], context: Context) {
	const at = new Machine(env, path);
	const record = await recordOf(at, context);
	const found = await env.exists(record, context);
	if (!found.ok) throw found.error;
	if (!found.value) return { changed: [], added: ignored };
	const place = [`--git-dir=${record}`, "--work-tree=."];
	const list = async (...how: string[]) =>
		(await at.must(["git", ...EXACT, ...place, "ls-files", "-z", ...how], context, { env: ENV, timeout: HASH_S }))
			.split("\0")
			.filter(Boolean);
	const installed = new Set(await list());
	return { changed: await list("--modified"), added: ignored.filter((file) => !installed.has(file)) };
}
