// What landed on the base in files that a worktree changes too. It reads only: no ref, index or checkout moves, so it
// never gets in the way of the git that a thread runs there.
import { type Context, withAbortSignal } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { Machine } from "../git.ts";
import type { BaseNews, BaseTold, WorktreeRecord } from "./contract.ts";
import { type Host, isCheckedOut, line, must, repositoryOf } from "./git-ops.ts";
import { ITSELF, type Onto, remoteOf } from "./ship.ts";

const FETCH_S = 60;
/** Longer than a remote may take, so that only a machine that hangs is given up. */
const MACHINE_MS = 180_000;
const LANDED_MAX = 5;
/** Most work adds a line to these, and one that lands beside it changes no behavior. */
const PROSE = /\.(md|mdx|rst|adoc)$|(^|\/)(changelog|readme)[^/]*$/i;

export type Asked = {
	readonly record: Pick<WorktreeRecord, "id" | "repoRoot" | "path">;
	readonly base?: string | undefined;
	readonly told?: BaseTold | undefined;
};

/**
 * Asks each remote once for each base. A worktree whose folder is gone is left out, as is one with no news. A machine, a
 * base or a worktree that fails is reported to `failed` and left out, so the others still hear.
 */
export async function baseNews(
	machines: ReadonlyMap<MachineId, readonly Asked[]>,
	reach: (machine: MachineId, context: Context) => Promise<Pick<Host, "env">>,
	failed: (what: string, error: unknown) => void,
	context: Context,
): Promise<BaseNews[]> {
	const orNone = async <T>(what: string, run: () => Promise<T>): Promise<T | undefined> => {
		try {
			return await run();
		} catch (error) {
			context.abortSignal?.throwIfAborted();
			failed(what, error);
			return undefined;
		}
	};
	const onMachine = async (machine: MachineId, asked: readonly Asked[]) => {
		const within = withAbortSignal(AbortSignal.timeout(MACHINE_MS), context);
		const { env } = await reach(machine, within);
		const tips = new Map<string, ReturnType<typeof tipFor>>();
		const keyOf = ({ record, base }: Asked) => JSON.stringify([record.repoRoot, base]);
		for (const each of asked) {
			const { record, base } = each;
			if (tips.has(keyOf(each))) continue;
			const what = `the base ${base ?? "by default"} of ${record.repoRoot}`;
			tips.set(
				keyOf(each),
				orNone(what, () => tipFor(env, record.repoRoot, base, within)),
			);
		}
		const news = await Promise.all(
			asked.map(async (each) => {
				const { record, told } = each;
				const tip = await tips.get(keyOf(each))!;
				if (tip === undefined) return undefined;
				return orNone(`the worktree ${record.path}`, async () => {
					if (!(await isCheckedOut(env, record.path, within))) return undefined;
					const found = await newsIn(new Machine(env, record.path), tip.commit, told, within);
					return found && { worktreeId: record.id, ...tip, ...found };
				});
			}),
		);
		return news.filter((each) => each !== undefined);
	};
	const news = await Promise.all(
		[...machines].map(([machine, asked]) => orNone(`the machine ${machine}`, () => onMachine(machine, asked))),
	);
	return news.flatMap((each) => each ?? []);
}

async function tipFor(env: Host["env"], root: string, base: string | undefined, context: Context) {
	const repo = await repositoryOf(env, root, context);
	if (repo === undefined) return undefined;
	const at = new Machine(env, repo.root);
	const onto = { remote: await remoteOf(at, context), base: base ?? repo.defaultBranch };
	return { base: onto.base, commit: await readTip(at, onto, context) };
}

/** The commit the base is at now. Its objects are fetched, and the remote's branches here stay as they are. */
async function readTip(at: Machine, { remote, base }: Onto, context: Context): Promise<string> {
	const ref = `refs/heads/${base}`;
	if (remote === ITSELF) return (await must(at, ["rev-parse", "--verify", `${ref}^{commit}`], context)).trim();
	const said = await must(at, ["ls-remote", "--exit-code", remote, ref], context, FETCH_S);
	const commit = said.split("\t")[0]!;
	if ((await line(at, ["cat-file", "-e", `${commit}^{commit}`], context)) === undefined) {
		const only = ["--quiet", "--no-tags", "--no-write-fetch-head", "--refmap="];
		await must(at, ["fetch", ...only, remote, ref], context, FETCH_S);
	}
	return commit;
}

async function newsIn(at: Machine, tip: string, told: BaseTold | undefined, context: Context) {
	const parted = await line(at, ["merge-base", "HEAD", tip], context);
	if (parted === undefined || parted === tip) return undefined;
	const names = async (...args: string[]) => (await must(at, args, context)).split("\0").filter(Boolean);
	const changed = (...between: string[]) => names("diff", "--name-only", "--no-renames", "-z", ...between, "--");
	const landed = new Set(await changed(parted, tip));
	const own = [...(await changed(parted)), ...(await names("ls-files", "--others", "--exclude-standard", "-z"))];
	// A file that is the same on both sides is work the base has already, such as that of a ticket this one builds on.
	const differs = new Set(await changed(tip));
	const files = own.filter((file) => landed.has(file) && differs.has(file));
	const isProse = (file: string) => PROSE.test(file);
	if (files.every(isProse) && !own.every(isProse)) return undefined;

	// After a rewritten base nothing says what was new since, so all of it counts as new.
	const follows =
		told !== undefined && (await line(at, ["merge-base", "--is-ancestor", told.commit, tip], context)) !== undefined;
	const since = follows ? new Set(await changed(told.commit, tip)) : landed;
	const isUntold = (file: string) => told?.files !== undefined && !told.files.includes(file);
	const fresh = files.filter((file) => since.has(file) || isUntold(file));
	if (fresh.length === 0) return undefined;
	const from = follows && !fresh.some(isUntold) ? told.commit : parted;
	const log = ["log", `--max-count=${LANDED_MAX}`, "--format=%h %s", `${from}..${tip}`, "--", ...fresh];
	const commits = (await must(at, ["--literal-pathspecs", ...log], context)).split("\n").filter(Boolean);
	// What was told and did not change since stays told, also of files that the worktree has left: it may return to them.
	const kept = follows ? (told.files ?? [...landed]).filter((file) => !since.has(file)) : [];
	return { files: [...new Set([...kept, ...files])], fresh, commits };
}
