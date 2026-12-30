// What a managed worktree is like now, and when it is removed by itself: the sweep of the cleanup rules, and what
// happens to one whose last session is removed. A branch is never deleted.
import {
	BACKGROUND_CONTEXT,
	type Context,
	type Reference,
	reportError,
	type SessionId,
} from "@earendil-works/pi-roam/v1";
import type { Things } from "@earendil-works/pi-roam/v1/server";
import type { MachineHost } from "@earendil-works/pi-roam/v1/server/environments";
import { CommandFailed } from "../git.ts";
import {
	type CleanupResult,
	type CleanupRules,
	holdersOf,
	type WorktreeInfo,
	type WorktreeRecord,
} from "./contract.ts";
import { changesIn, GONE, inspectWorktree, isCheckedOut, removeWorktree } from "./git-ops.ts";
import { isUntouched } from "./ship.ts";

const DAY_MS = 86_400_000;
/** A worktree is made before its session: until then, having none says nothing about it. */
const UNCLAIMED_MS = 10 * 60_000;

type ThingsRef = Reference<typeof Things>;
export type ReachRecord = (record: WorktreeRecord) => Promise<MachineHost>;

/** The sessions of a worktree that still exist, and whether one of them is working. */
export async function sessionsOf(things: ThingsRef, sessions: readonly SessionId[], context: Context) {
	const found = sessions.length === 0 ? [] : await things.archivedOf({ workspaces: [...sessions] }, context);
	const at = new Map(found.map(({ workspace, archived }) => [workspace as string, archived]));
	const activeSessions = sessions.filter((session) => at.get(session) === false);
	const archivedSessions = sessions.filter((session) => at.get(session) === true);
	const facts = activeSessions.length === 0 ? [] : await things.factsOf({ rows: activeSessions }, context);
	return { activeSessions, archivedSessions, running: facts.some(({ attention }) => attention === "working") };
}

export async function lookAt(
	things: ThingsRef,
	reach: ReachRecord,
	record: WorktreeRecord,
	context: Context,
	withPull = true,
) {
	const [sessions, found] = await Promise.all([
		sessionsOf(things, holdersOf(record), context),
		reach(record)
			.then(async (at) => ({ unavailable: null, at, ...(await inspectWorktree(at, record, context, withPull)) }))
			.catch((error: unknown) => {
				context.abortSignal?.throwIfAborted();
				const unavailable = error instanceof CommandFailed ? error.said : "its machine can't be reached";
				return { unavailable, at: undefined, ...GONE, exists: true };
			}),
	]);
	return { ...sessions, ...found };
}

export async function worktreeInfo(
	things: ThingsRef,
	reach: ReachRecord,
	record: WorktreeRecord,
	context: Context,
): Promise<WorktreeInfo> {
	const { at: _, headMerged: __, ...info } = await lookAt(things, reach, record, context);
	return { record, ...info };
}

/** The rule that removes a worktree now, if one does. */
function ruleFor(
	rules: CleanupRules,
	record: WorktreeRecord,
	{ headMerged, activeSessions }: { readonly headMerged: boolean; readonly activeSessions: readonly SessionId[] },
): string | undefined {
	const now = Date.now();
	if (rules.onPrMerged && headMerged) return "its pull request is merged";
	if (rules.inactiveDays !== null && now - record.lastActiveAt >= rules.inactiveDays * DAY_MS)
		return `inactive for ${rules.inactiveDays} days`;
	const unclaimed = holdersOf(record).length === 0 && now - record.createdAt < UNCLAIMED_MS;
	if (rules.onNoActiveSessions && activeSessions.length === 0 && !unclaimed) return "no active sessions";
	return undefined;
}

/** Why a worktree the rules would remove stays. */
function blockerOf(
	{ writer }: WorktreeRecord,
	{
		dirty,
		running,
		activeSessions,
		archivedSessions,
	}: Pick<WorktreeInfo, "dirty" | "running"> &
		Readonly<Record<"activeSessions" | "archivedSessions", readonly SessionId[]>>,
): string | undefined {
	// An idle subagent looks like an unused worktree. Only its session knows whether its work was taken over.
	if (writer !== undefined) return `the work of the subagent ${writer.name} is not integrated`;
	if (dirty) return "it has uncommitted changes";
	if (running) return "a session is working in it";
	if (activeSessions.length + archivedSessions.length > 1) return "several sessions share it";
	return undefined;
}

export type Sweep = {
	readonly things: ThingsRef;
	readonly records: readonly WorktreeRecord[];
	/** The record as it is stored now; `undefined` once it is forgotten. */
	readonly current: (record: WorktreeRecord) => Promise<WorktreeRecord | undefined>;
	readonly rules: () => Promise<CleanupRules>;
	readonly reach: ReachRecord;
	/** Forgets a worktree when it has no sessions left, and otherwise marks that its folder changed. */
	readonly drop: (record: WorktreeRecord) => Promise<unknown>;
	readonly dryRun: boolean;
};

/**
 * Removes the worktrees the rules say to, but never a subagent's own, one with changes, one a session is working in or one several
 * sessions share. A removed one stays known while it has sessions, so their next message makes it again.
 */
export async function sweep(
	{ things, records, current, rules, reach, drop, dryRun }: Sweep,
	context: Context,
): Promise<CleanupResult> {
	const result: CleanupResult = { removed: [], skipped: [] };
	const initial = await rules();
	if (!initial.onPrMerged && initial.inactiveDays === null && !initial.onNoActiveSessions) return result;
	for (const record of records) {
		context.abortSignal?.throwIfAborted();
		const { id, path, branch } = record;
		const skip = (reason: string) => result.skipped.push({ id, path, branch, reason });
		const found = await lookAt(things, reach, record, context);
		if (found.unavailable !== null) {
			skip(found.unavailable);
			continue;
		}
		let reason = ruleFor(await rules(), record, found);
		const attached = found.activeSessions.length + found.archivedSessions.length;
		// A folder already gone is only forgotten, once nothing would make it again.
		if (reason === undefined || (!found.exists && attached > 0)) continue;
		const blocked = blockerOf(record, found);
		if (blocked !== undefined) {
			skip(blocked);
			continue;
		}
		if (!dryRun) {
			// Looking takes a while, and settings or sessions may have changed meanwhile.
			const now = await current(record);
			if (now === undefined) continue;
			const fresh = { ...found, ...(await sessionsOf(things, holdersOf(now), context)) };
			reason = ruleFor(await rules(), now, fresh);
			if (reason === undefined) continue;
			const late = blockerOf(now, fresh);
			if (late !== undefined) {
				skip(late);
				continue;
			}
			try {
				await removeWorktree(found.at!, now, { force: false }, context);
			} catch (error) {
				if (!(error instanceof CommandFailed)) throw error;
				skip(error.said);
				continue;
			}
			await drop(record);
		}
		result.removed.push({ id, path, branch, reason });
	}
	return result;
}

/** A worktree no session is in any more and whose folder is already gone is only forgotten. */
export async function forgetIfGone(
	{ reach, drop }: Pick<Sweep, "reach" | "drop">,
	record: WorktreeRecord,
	context: Context,
): Promise<void> {
	try {
		const at = await reach(record);
		if (await isCheckedOut(at.env, record.path, context)) return;
		await removeWorktree(at, record, { force: false }, context);
		await drop(record);
	} catch (error) {
		// Kept: a later cleanup finds it.
		reportError(`git: the worktree ${record.path} stays known`, error, BACKGROUND_CONTEXT);
	}
}

/**
 * After session `record` was in is removed for good: a worktree nobody else has goes with it, unless it has changes, holds
 * a subagent's work or its machine can't be asked.
 */
export async function removeAbandoned(
	{ things, reach, drop }: Pick<Sweep, "things" | "reach" | "drop">,
	record: WorktreeRecord,
	context: Context,
): Promise<void> {
	const { activeSessions, archivedSessions } = await sessionsOf(things, holdersOf(record), context);
	if (activeSessions.length + archivedSessions.length > 0) return;
	try {
		const at = await reach(record);
		const { writer } = record;
		if (writer !== undefined && !(await isUntouched(at, { ...record, base: writer.base }, context))) return;
		if ((await isCheckedOut(at.env, record.path, context)) && (await changesIn(at.env, record.path, context)) > 0)
			return;
		await removeWorktree(at, record, { force: false }, context);
		await drop(record);
	} catch (error) {
		// Kept: a later cleanup finds it. The session's removal goes on.
		reportError(`git: the worktree ${record.path} stays`, error, BACKGROUND_CONTEXT);
	}
}
