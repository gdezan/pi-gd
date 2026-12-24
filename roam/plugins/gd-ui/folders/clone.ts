// The job behind "Add to another machine": clone into a folder beside the destination, copy the ignored files there,
// then rename. A run that a restart cut off starts over; every run first removes what an earlier one left.
import {
	appendedPath,
	arr,
	BACKGROUND_CONTEXT,
	bool,
	Caller,
	type Context,
	type Ctx,
	EpochMs,
	epochNow,
	FolderPath,
	formatBytes,
	int,
	lastName,
	lit,
	nul,
	obj,
	oneOf,
	type PiRoamPrincipal,
	parentPath,
	SessionId,
	type Static,
	str,
	ThingId,
	union,
	WorkspaceId,
	withCancel,
} from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { placedFolder } from "@earendil-works/pi-roam/v1/server";
import type { MachineHost } from "@earendil-works/pi-roam/v1/server/environments";
import { gdUiPlugin } from "../plugin.ts";
import { At, CloneStage, FileProblem, IGNORED_MAX, Protocol } from "./contract.ts";
import {
	branchOf,
	copyFile,
	destination,
	ignoredPaths,
	isFolderBelow,
	must,
	type Reach,
	removeEmpty,
	repositoryOf,
	run,
	unwritable,
} from "./machine.ts";
import { failureText, mayClone, overProtocol, progressOf, refusalOf, repositoryKey } from "./remote.ts";

/** How long git may print nothing before it has said anything: an ssh that hangs never says why. */
const SILENT_MS = 20_000;
const LFS_MS = 2000;

export const CloneArgs = obj({
	thing: ThingId,
	workspace: WorkspaceId,
	/** Whose right to both machines the run checks again. */
	caller: Caller,
	asked: union([SessionId, nul()]),
	from: At,
	machine: MachineId,
	/** The destination. */
	folder: FolderPath,
	/** Without a login. */
	url: str(),
	protocol: Protocol,
	/** `from`'s path below its repository's root. */
	subfolder: str(),
	/** Ignored files of `from`, relative to it. */
	files: arr(str(), { max: IGNORED_MAX }),
	/** Temporary folders earlier runs could not remove. */
	leftovers: arr(str()),
	/** A retry of the files alone, into this folder: nothing is cloned. */
	into: union([FolderPath, nul()]),
});
export type CloneArgs = Static<typeof CloneArgs>;

export const CloneResult = union([
	obj({ kind: lit("done"), saved: FolderPath, repository: str(), branch: str() }),
	obj({ kind: oneOf("failed", "cancelled"), problem: str(), leftover: str() }),
]);
export type CloneResult = Static<typeof CloneResult>;

const ProgressState = obj({
	stage: CloneStage,
	percent: union([int(), nul()]),
	detail: str(),
	heard: EpochMs,
	protocol: Protocol,
	fellBack: bool(),
	copied: int(),
	failed: arr(FileProblem),
});
export type Progress = Static<typeof ProgressState>;

const ProgressDocument = gdUiPlugin.document("clone-progress", {
	schema: ProgressState,
	version: 1,
	initial: () => ({
		stage: "connecting" as const,
		percent: null,
		detail: "",
		heard: epochNow(),
		protocol: "ssh" as const,
		fellBack: false,
		copied: 0,
		failed: [],
	}),
	persist: true,
	checkpointWhen: () => true,
});
export const CloneJob = gdUiPlugin.job("clone", {
	version: 1,
	args: CloneArgs,
	result: CloneResult,
	state: ProgressDocument,
	persist: { resume: "rerun" },
});

type Job = Ctx<PiRoamPrincipal> & {
	readonly jobId: string;
	readonly state: { change: (fn: (draft: Progress) => void, context: Context, options: object) => Promise<unknown> };
};

/** The run's progress, published at most every 100 ms. */
function progressOfRun(ctx: Job) {
	let pending: Partial<Progress> = {};
	let timer: ReturnType<typeof setTimeout> | undefined;
	let last = 0;
	let writing: Promise<unknown> = Promise.resolve();
	const flush = () => {
		clearTimeout(timer);
		timer = undefined;
		const next = pending;
		pending = {};
		last = Date.now();
		writing = ctx.state
			.change((draft) => void Object.assign(draft, next), ctx, { persistence: { kind: "deferred" } })
			// A run that already ended takes no more.
			.catch(() => {});
		return writing;
	};
	return {
		flush,
		write: (change: Partial<Progress>) => {
			Object.assign(pending, change);
			timer ??= setTimeout(flush, Math.max(0, last + 100 - Date.now()));
		},
	};
}
type Report = ReturnType<typeof progressOfRun>;

type Attempt = { readonly ok: true } | { readonly ok: false; readonly retry: boolean; readonly said: string };

/** One `git clone` over one protocol. Silent for too long at the start, it is ended. */
async function attempt(at: MachineHost, url: string, temp: string, report: Report, context: Context): Promise<Attempt> {
	const guard = withCancel(context);
	let stalled = false;
	let silence: ReturnType<typeof setTimeout> | undefined = setTimeout(() => {
		stalled = true;
		guard.cancel(new Error("stalled"));
	}, SILENT_MS);
	let said = "";
	let line = "";
	const onOutput = (text: string) => {
		said = (said + text).slice(-16_000);
		const lines = (line + text).split(/[\r\n]/);
		line = lines.pop()!;
		// git prints "Cloning into" before it connects: only what follows shows the other side answered.
		if (silence !== undefined && lines.some((each) => each !== "" && !each.startsWith("Cloning into"))) {
			clearTimeout(silence);
			silence = undefined;
		}
		const progress = lines.map(progressOf).findLast((each) => each !== undefined);
		report.write({ heard: epochNow(), ...progress });
	};
	// git-lfs prints nothing while one object downloads: only its partial files growing shows life.
	let partial = 0;
	const lfs = setInterval(async () => {
		const listed = await at.env.listDir(appendedPath(temp, ".git/lfs/incomplete")!, context);
		const size = listed.ok ? listed.value.reduce((total, entry) => total + entry.size, 0) : 0;
		if (size === 0 || size === partial) return;
		partial = size;
		const detail = `Downloading Git LFS objects: ${formatBytes(size)} in progress`;
		report.write({ stage: "checkout", percent: null, detail, heard: epochNow() });
	}, LFS_MS);
	const config = [
		"maintenance.auto=false",
		"gc.auto=0",
		...(at.platform === "windows" ? ["core.longpaths=true"] : []),
	].flatMap((each) => ["-c", each]);
	try {
		const ran = await run(
			at,
			["git", ...config, "clone", "--progress", "--", url, temp],
			{
				cwd: parentPath(temp)!,
				env: { GIT_ALLOW_PROTOCOL: "https:ssh" },
				onOutput: (text) => onOutput(text),
			},
			guard.context,
		);
		if (ran.exitCode === 0) return { ok: true };
		const refusal = refusalOf(ran.stderr);
		// HTTPS falls back to SSH only where a key commonly works and a password can't: a refused GitHub login.
		const retry =
			refusal !== undefined &&
			(!url.startsWith("https:") || (refusal === "login" && repositoryKey(url)?.startsWith("github.com/") === true));
		return { ok: false, retry, said: failureText(ran.stderr) };
	} catch (error) {
		context.abortSignal?.throwIfAborted();
		if (!stalled) throw error;
		const last = said.replace(/^Cloning into.*$/m, "").trim();
		const why = `git printed nothing for ${SILENT_MS / 1000} s: the connection may be stuck.`;
		return { ok: false, retry: !url.startsWith("https:"), said: last === "" ? why : `${why}\n${failureText(last)}` };
	} finally {
		clearTimeout(silence);
		clearInterval(lfs);
	}
}

/** Clones over the chosen protocol, and once over the other where that one is refused or never answers. */
async function cloneRepository(
	at: MachineHost,
	args: CloneArgs,
	temp: string,
	report: Report,
	context: Context,
): Promise<void> {
	const first = await attempt(at, args.url, temp, report, context);
	if (first.ok) return;
	const other = args.protocol === "ssh" ? "https" : "ssh";
	const url = first.retry ? overProtocol(args.url, other) : undefined;
	if (url === undefined || !mayClone(url)) throw new Error(first.said);
	await removeFolder(at, temp);
	report.write({
		protocol: other,
		fellBack: true,
		stage: "connecting",
		percent: null,
		detail: "",
		heard: epochNow(),
	});
	await report.flush();
	const second = await attempt(at, url, temp, report, context);
	if (second.ok) return;
	throw new Error(`${first.said}\nCloning over ${other.toUpperCase()} instead also failed: ${second.said}`);
}

/** Removes a folder; git may hold files a moment after it stops. */
export async function removeFolder(at: MachineHost, folder: string): Promise<boolean> {
	for (let tries = 0; tries < 5; tries++) {
		const removed = await at.env.remove(folder, { recursive: true, force: true }, BACKGROUND_CONTEXT);
		if (removed.ok) return true;
		await new Promise((resolve) => setTimeout(resolve, 200));
	}
	return false;
}

/** The folders that are missing above `folder`, the deepest first. */
async function missingAbove(at: MachineHost, folder: string, context: Context) {
	const missing: string[] = [];
	for (let step = parentPath(folder)!; !must(await at.env.exists(step, context)); step = parentPath(step)!)
		missing.push(step);
	return missing;
}

/**
 * The ignored files of the source, into `clone` at the source folder's own place in the repository, also where the
 * cloned branch has no such folder.
 */
async function copyFiles(
	source: MachineHost,
	at: MachineHost,
	args: CloneArgs,
	clone: string,
	tag: string,
	report: Report,
	context: Context,
): Promise<void> {
	report.write({ stage: "files", percent: null, detail: "", heard: epochNow() });
	if (args.files.length === 0) return;
	// Asked again now: only what git still ignores in the source is copied.
	const ignored = new Set(await ignoredPaths(source, args.from.folder, context));
	const failed: Static<typeof FileProblem>[] = [];
	let copied = 0;
	for (const file of args.files) {
		try {
			if (!ignored.has(file)) throw new Error("Not an ignored file of the source folder any more.");
			const path = args.subfolder === "" ? file : `${args.subfolder}/${file}`;
			// Asked before the folders are made: a tracked link would have them made elsewhere.
			const refused = await unwritable(at, clone, path, context);
			if (refused !== undefined) throw new Error(refused);
			const target = appendedPath(clone, path)!;
			must(await at.env.createDir(parentPath(target)!, { recursive: true }, context));
			await copyFile(source, appendedPath(args.from.folder, file)!, at, target, tag, context);
			copied++;
		} catch (error) {
			context.abortSignal?.throwIfAborted();
			failed.push({ path: file, problem: error instanceof Error ? error.message : String(error) });
		}
		report.write({ copied, failed: [...failed], detail: file, heard: epochNow() });
	}
}

async function rename(at: MachineHost, temp: string, folder: string, context: Context): Promise<void> {
	// Windows renames onto no folder, not even an empty one; elsewhere the rename replaces an empty one.
	if (at.platform === "windows" && must(await at.env.exists(folder, context))) await removeEmpty(at, folder, context);
	for (let tries = 0; ; tries++) {
		const renamed = await at.env.renameFile(temp, folder, context);
		if (renamed.ok) return;
		if (tries === 4) {
			if (must(await at.env.exists(folder, context)))
				throw new Error("Destination path already exists and is not empty.");
			throw renamed.error;
		}
		await new Promise((resolve) => setTimeout(resolve, 200));
	}
}

/** The temporary folder run `id` clones into, beside `folder`. */
export const temporary = (folder: string, id: string) =>
	appendedPath(parentPath(folder)!, `.${lastName(folder)}.pi-${id}`)!;

export async function runClone(reach: Reach, args: CloneArgs, ctx: Job): Promise<CloneResult> {
	const report = progressOfRun(ctx);
	// A run started over after a restart shows none of what the cut one did.
	report.write({ stage: "connecting", percent: null, detail: "", fellBack: false, copied: 0, failed: [] });
	let at: MachineHost | undefined;
	let temp = "";
	let made: string[] = [];
	try {
		at = await reach(args.workspace, args.machine, args.caller, ctx);
		const source = await reach(args.workspace, args.from.machine, args.caller, ctx);
		/** What is listed of the checkout, read where its files are. */
		const described = async (folder: string) => ({
			repository: (await repositoryOf(at!, folder, ctx)).key,
			branch: await branchOf(at!, folder, ctx),
		});
		if (args.into !== null) {
			await copyFiles(source, at, args, args.folder, ctx.jobId, report, ctx);
			return { kind: "done", saved: args.into, ...(await described(args.into)) };
		}
		const there = await destination(at, args.folder, ctx);
		if (there.is === "file") throw new Error("Destination path already exists and is not a directory.");
		if (there.is === "full") throw new Error("Destination path already exists and is not empty.");
		for (const leftover of args.leftovers) await removeFolder(at, leftover);
		made = await missingAbove(at, args.folder, ctx);
		must(await at.env.createDir(parentPath(args.folder)!, { recursive: true }, ctx));
		temp = temporary(args.folder, ctx.jobId);
		await removeFolder(at, temp);
		await cloneRepository(at, args, temp, report, ctx);
		// Seen before the files are there: the copy makes a subfolder the branch lacks, which is not one to list.
		const has = args.subfolder !== "" && (await isFolderBelow(at, temp, appendedPath(temp, args.subfolder)!, ctx));
		await copyFiles(source, at, args, temp, ctx.jobId, report, ctx);
		// Read before the rename: a restart right after it would find the destination taken.
		const checkout = await described(temp);
		await rename(at, temp, args.folder, ctx);
		const saved = has ? appendedPath(args.folder, args.subfolder)! : args.folder;
		// The folder is there from here on: a late cancel keeps it.
		return { kind: "done", saved: must(await placedFolder(at.env, saved, BACKGROUND_CONTEXT)), ...checkout };
	} catch (error) {
		const cancelled = ctx.abortSignal?.aborted === true;
		let leftover = "";
		if (at !== undefined && temp !== "" && !(await removeFolder(at, temp))) leftover = temp;
		// The deepest first; one with something in it stays, and so do those above it.
		for (const folder of made) await removeEmpty(at!, folder, BACKGROUND_CONTEXT);
		return cancelled
			? { kind: "cancelled", problem: "", leftover }
			: { kind: "failed", problem: error instanceof Error ? error.message : String(error), leftover };
	} finally {
		await report.flush();
	}
}
