// Reviewed work that can't merge because the base's own checkout has changes nobody committed. Whose they are, git can't
// say, so Pi leaves them alone, tells Chief what it found, looks again without waking anyone, and ships once they are gone.
import {
	reportError,
	SelectionList,
	type SessionId,
	sessionOf,
	until,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import type { BlockedBase } from "../gd-git/contract.ts";
import { ProjectSessions, type ShipProblem, type Ticket } from "./contract.ts";
import { isReached } from "./machines.ts";
import { machineOf, worktreesAt } from "./places.ts";
import { chiefPlugin } from "./plugin.ts";
import { type BoardSide, type Call, infoOf, projectOf, refused, tellOf, ticketIn, touch } from "./project-board.ts";
import { failedWith, isLost, landingOf, shipIfCleared } from "./shipping.ts";
import { labelled } from "./short.ts";
import { isBlocked } from "./standing.ts";
import { locationOf } from "./thread.ts";

type Sessions = NonNullable<ShipProblem["sessions"]>;

/** How often a blocked merge is looked at. It reads one checkout and wakes no agent. */
export const BLOCKED_MS = 60_000;
/** After so many looks in a row that failed, the wait is over: it could not end by itself. */
export const BLOCKED_TRIES = 3;
const OLD_REFUSAL =
	/:refs\/heads\/(\S+)\s+\[remote rejected\] \((?:Working directory has |Could not update working tree)/;
/** The sessions last worked in: each is asked where it works. */
const SESSIONS_MAX = 30;

/**
 * Looks at the checkout that keeps a ticket's merge out, and ships the ticket where nothing is in the way any more. Chief
 * is told once, of what the first look found. `false`: the machine is out. `isLast`: a look that fails ends the wait, and
 * says why.
 */
export async function lookAtBlocked(side: BoardSide, id: string, isLast: boolean, root: Call): Promise<boolean> {
	const ticket = ticketIn(side.board.value.value, id);
	const { worktreeId, latestReport, shipProblem } = ticket;
	if (!(await isReached(side, ticket, root))) return false;
	const known = shipProblem?.blockedBy;
	const base = heldUpOn(ticket);
	if (base === undefined) {
		const said = `Pi can't tell that this may merge by itself where it was reviewed for, so it did not. To ship it again takes the default branch as it is now. ${shipProblem!.said}`;
		await change({ reason: "failed", said });
		return true;
	}
	let found: BlockedBase | null;
	try {
		const worktrees = await worktreesAt(await projectOf(side, root), root);
		if (worktrees === undefined) throw new Error("The Git plugin is off.");
		found = await worktrees.blockedBase({ worktreeId: worktreeId!, commit: latestReport!.commit!, base }, root);
	} catch (error) {
		root.abortSignal?.throwIfAborted();
		const failed = failedWith(error);
		if (await isLost(side, ticket, failed, root)) return false;
		if (!isLast) throw error;
		await change({ reason: failed.reason, said: failed.said });
		return true;
	}
	if (found === null) await change(undefined);
	else if (JSON.stringify(found) !== JSON.stringify(known)) {
		const sessions =
			known?.path === found.path
				? shipProblem?.sessions
				: await sessionsIn(side, ticket, found.path, root).catch((error: unknown) => {
						root.abortSignal?.throwIfAborted();
						reportError(`chief: look for who works in ${found.path}`, error, root);
						return undefined;
					});
		const { reason, said } = shipProblem!;
		await change({ reason, said, blockedBy: found, ...(sessions === undefined ? {} : { sessions }) });
	}
	return true;

	function change(problem: ShipProblem | undefined) {
		return side.board.change((board) => {
			const now = board.tasks[id];
			// Returned, shipped another way or reported again meanwhile.
			if (now === undefined || !isBlocked(now) || now.latestReport?.revision !== latestReport?.revision) return null;
			if (base !== undefined) now.landsOn = base;
			if (problem === undefined) {
				delete now.shipProblem;
				shipIfCleared(now);
				touch(now);
				return null;
			}
			const { decision } = now.shipProblem!;
			now.shipProblem = { ...problem, ...(decision === undefined ? {} : { decision }) };
			if (known !== undefined && isBlocked(now)) return null;
			tellOf(board, now);
			touch(now);
			return null;
		}, root);
	}
}

/**
 * The local branch whose checkout refused the merge. An older Chief kept it only in git's words, which must
 * not differ from the review, and which can also be a hook's refusal: that one does not go away with any changes.
 */
function heldUpOn(ticket: Ticket): string | undefined {
	if (ticket.landsOn !== undefined) return ticket.landsOn;
	const refusedOn = ticket.shipProblem?.said.match(OLD_REFUSAL)?.[1];
	const { base: reviewedFor = refusedOn } = landingOf(ticket);
	return refusedOn === reviewedFor ? refusedOn : undefined;
}

/** The project's sessions that work in the checkout at `path`, without its Chief and private ones. */
async function sessionsIn(side: BoardSide, ticket: Ticket, path: string, root: Call): Promise<Sessions> {
	const project = await projectOf(side, root);
	const machine = await machineOf(side, ticket, root);
	const worktrees = await worktreesAt(project, root);
	const others = (worktrees === undefined ? [] : await until(worktrees.worktrees, () => true, root))
		.filter((record) => record.machine === machine && record.path !== path)
		.map((record) => record.path as string);
	const isIn = (folder: string, place: string) =>
		folder === place || folder.startsWith(`${place}/`) || folder.startsWith(`${place}\\`);
	const { chief, tasks } = side.board.value.value;
	const things = await root.get(Things, {});
	const found: Sessions[number][] = [];
	for (const { session, name } of await lastWorkedIn(project, root)) {
		if (session === chief.session) continue;
		const at = await locationOf(session, root);
		if (
			at === undefined ||
			at.machine !== machine ||
			!isIn(at.folder, path) ||
			others.some((place) => isIn(at.folder, place))
		)
			continue;
		const info = await infoOf(session, root);
		if (info.present && info.private) continue;
		const facts = await things.factsOf({ rows: [session] }, root);
		const own = Object.values(tasks).find(({ childSession }) => childSession === session);
		found.push({
			...{ session, name, busy: facts.some(({ attention }) => attention === "working") },
			...(own === undefined ? {} : { taskId: own.id }),
		});
	}
	return found;
}

async function lastWorkedIn(project: WorkspaceId, root: Call): Promise<{ session: SessionId; name: string }[]> {
	const list = await root.get(SelectionList, {
		screen: chiefPlugin.id("sessions"),
		selection: ProjectSessions.name,
		workspace: project,
	});
	const watched = await list.list.watch(root);
	watched.start(async () => {});
	try {
		return watched.value.rows
			.slice(0, SESSIONS_MAX)
			.map(({ row, name }) => ({ session: sessionOf(row as WorkspaceId), name }));
	} finally {
		await watched.stop();
		list.release();
	}
}

/** Brings the person what only they can settle about a merge that waits; `null`: that is settled, and it waits on. */
export function askOfBlocked(ticket: Ticket, question: string | null): void {
	if (!isBlocked(ticket) || ticket.shipProblem?.blockedBy === undefined)
		throw refused("no changes in its target keep this ticket from merging", "errorNotReady");
	if (question === null) {
		delete ticket.shipProblem.decision;
		return;
	}
	if (ticket.shipProblem.decision !== undefined)
		throw refused("the person has a question about this merge already", "errorAsked");
	ticket.shipProblem.decision = question;
}

const listed = (files: readonly string[], count: number) =>
	count === 0 ? undefined : `${files.join(", ")}${count > files.length ? ` and ${count - files.length} more` : ""}`;

/** What Chief is told of a merge that waits. */
export const blockedNews = (named: string, { said, blockedBy, sessions }: ShipProblem): string => {
	const { path, base, count, overlapping, overlaps, others } = blockedBy!;
	return labelled(
		[
			["Passed review, and waits to merge", named],
			["In the way", `${count} changed files that nobody committed in ${path}, where ${base} is checked out`],
			["This work changes too", listed(overlaps, overlapping) ?? "none of them"],
			["The others", listed(others, count - overlapping)],
			[
				"Sessions that work in that folder",
				sessions === undefined
					? "Pi could not find out"
					: sessions
							.map(
								({ session, name, busy, taskId }) =>
									`"${name}" (${session}${taskId === undefined ? "" : `, the thread of ticket ${taskId}`}), ${busy ? "at work" : "at rest"}`,
							)
							.join("; ") || "none that Pi knows of",
			],
			["Git said", said],
			[
				"What Pi does",
				"it leaves those changes alone, looks once a minute, and merges this once they are out of the way. The person was not asked",
			],
		],
		"\n",
	);
};
