// How reported work leaves its thread: what a review must find before it passes, the merge or pull request the server
// makes of passed work, and taking it back. No agent ships anything itself.

import { epochNow, invalid, until } from "@earendil-works/pi-roam/v1";
import type { MergeCheck, RemoveShippedResult, ShipResult, ShipWork } from "../gd-git/contract.ts";
import type { StoredBoard } from "./board-document.ts";
import { heldUpBy } from "./checks.ts";
import { freeClaims } from "./claim-order.ts";
import { BOARD_NAME, type Board, type ReviewTask, type Ticket } from "./contract.ts";
import { approvedRounds } from "./design-rounds.ts";
import { unfounded, unlikeDesign } from "./fidelity.ts";
import { checkDeploysAlone } from "./launch.ts";
import { isReached, needsMachine } from "./machines.ts";
import { messages } from "./messages.ts";
import { locationIn, worktreesAt } from "./places.ts";
import {
	type BoardSide,
	type Call,
	isClosed,
	log,
	projectOf,
	putToWork,
	refused,
	tellOf,
	ticketIn,
	touch,
} from "./project-board.ts";
import { tell } from "./questions.ts";
import { awaitsMergeCheck, isBlocked, isFullId, isShipped } from "./standing.ts";
import { archiveSession, sendTo, within } from "./thread.ts";

const gitIsOff = () => invalid("args", "chief: the Git plugin is off");

export function inReview({ workState }: Ticket): void {
	if (workState !== "ready") throw refused("the ticket has nothing to review", "errorNotReady");
}

/** Refuses a verdict on anything but the latest report and its commit, and a pass that a required check or its design doesn't support. */
export function checkVerdict(
	ticket: Ticket,
	{ revision, commit, pass, designs = [] }: Omit<ReviewTask, "taskId" | "note">,
): void {
	inReview(ticket);
	const { revision: latest = null, commit: reported = null } = ticket.latestReport!;
	if (revision !== latest)
		throw refused(
			`the ticket's latest report is revision ${latest}, not ${revision}; read that one, its proof and its checks too, and review it`,
			"errorOtherReport",
		);
	if (commit !== reported)
		throw refused(`the thread reported ${reported ?? "no commit"}, so review that`, "errorOtherCommit");
	const rounds = designs.map(({ round }) => round);
	const approved = approvedRounds(ticket).map(({ id }) => id);
	if (new Set(rounds).size < rounds.length || rounds.some((id) => !approved.includes(id)))
		throw refused("`designs` has one verdict for each approved round, and none for another", "errorDesignRound");
	const claims = unfounded(ticket, designs);
	if (claims !== undefined)
		throw refused(`\`designs\` claims what nothing shows; say \`missing\` there: ${claims}`, "errorUnfounded");
	if (!pass) return;
	const why = heldUpBy(ticket);
	if (why !== undefined)
		throw refused(`work passes once each required check passed, and this is open: ${why}; return it`, "errorChecks");
	const unlike = unlikeDesign(ticket, designs);
	if (unlike !== undefined)
		throw refused(
			`work passes once it is what its approved design shows, and this is open: ${unlike}`,
			"errorUnlike",
		);
}

/** Refuses to close work as having no commit while its worktree holds some: the thread's word is no proof. */
export async function checkNothingLeft(side: BoardSide, ticket: Ticket, root: Call): Promise<void> {
	const { worktreeId } = ticket;
	if (worktreeId === null) return;
	await needsMachine(side, ticket, root);
	const worktrees = await worktreesAt(await projectOf(side, root), root);
	if (worktrees === undefined) throw gitIsOff();
	const records = await until(worktrees.worktrees, () => true, root);
	if (records.some(({ id }) => id === worktreeId) && (await worktrees.hasWork({ worktreeId }, root)))
		throw refused("the worktree has work the thread did not report; return it for the commit", "errorUnreported");
}

/** Sends a ticket off once nothing more is needed: a passed review and, where the rule asks one, a person's yes. */
export function shipIfCleared(ticket: Ticket): void {
	const { review, shipAs, approval } = ticket;
	// Nothing leaves the project with work that has no commit, so its review is enough.
	if (review?.pass === true && (review.commit === null || shipAs !== "ask" || approval !== undefined)) ship(ticket);
}

/** From here the reconciler ships it, also after a restart. */
export function ship(ticket: Ticket): void {
	// The review passed before the design was compared, or the design is another one since.
	const unlike = unlikeDesign(ticket, ticket.review?.designs);
	if (unlike !== undefined)
		throw refused(`work ships once it is what its approved design shows, and this is open: ${unlike}`, "errorUnlike");
	delete ticket.shipProblem;
	ticket.workState = "shipping";
}

const AFTER_CONFLICT =
	"Check in proportion: after a trivial conflict (a changelog, a README, lines that don't overlap) run the project's quick check, such as `npm run check`, and the tests that cover the files in conflict. Your work was verified before, so don't run the whole browser or test suite again. If the merge changed how your code behaves, verify the changed behavior and affected callers locally. Use the project's verification skill where available. Name each earlier required check that you don't run again in `stillApplies`, with why the merge doesn't touch it.";

const conflictText = (
	stands: string,
	{ baseBranch = "the default branch" }: Ticket,
	{ files, tip }: Extract<MergeCheck, { kind: "conflict" }>,
) =>
	`${stands}: ${baseBranch} changed the same lines in ${files.join(", ")}. Get its newest commit, ${tip}, merge it into your branch and resolve the conflicts. Then commit, check that commit and report it. ${AFTER_CONFLICT}`;

/** A fetch, a merge and those of other tickets before it. */
const CHECK_WITHIN = 5 * 60_000;

/**
 * Tries the merge of a reported commit before Chief reviews it. A conflict goes back to the thread, and Chief does not
 * hear of that report. `shipOut` merges anew, so nothing here is a yes to ship. `false`: the machine is out, and it is
 * tried once that is back.
 */
export async function checkMerge(side: BoardSide, id: string, root: Call): Promise<boolean> {
	const ticket = ticketIn(side.board.value.value, id);
	const { worktreeId, latestReport, baseBranch } = ticket;
	if (!isFullId(latestReport!.commit!)) {
		await askFullId(side, id, root);
		return true;
	}
	if (!(await isReached(side, ticket, root))) return false;
	let result: MergeCheck;
	try {
		result = await side.host.root(
			async (own) => {
				const worktrees = await worktreesAt(await projectOf(side, own), own);
				if (worktrees === undefined) throw gitIsOff();
				const base = baseBranch === undefined ? {} : { base: baseBranch };
				return worktrees.checkMerge({ worktreeId: worktreeId!, commit: latestReport!.commit!, ...base }, own);
			},
			within(CHECK_WITHIN, root),
		);
	} catch (error) {
		root.abortSignal?.throwIfAborted();
		result = failedWith(error);
	}
	if (await isLost(side, ticket, result, root)) return false;
	await side.board.change((board) => {
		const now = board.tasks[id];
		if (now === undefined || !awaitsMergeCheck(now) || now.latestReport?.revision !== latestReport?.revision)
			return null;
		const at = epochNow();
		switch (result.kind) {
			case "clean":
				now.mergeCheck = { result: "clean", base: result.base, tip: result.tip, at };
				break;
			case "conflict":
				putToWork(now);
				// The thread is to merge all of it, so nothing up to there is news.
				board.baseTold = { ...board.baseTold, [id]: { commit: result.tip } };
				log(now, "conflict", result.files.join(", "));
				tell(now, conflictText("Your work was not reviewed yet, because it can't merge", now, result));
				touch(now);
				break;
			case "refused":
				now.mergeCheck = { result: "unknown", reason: result.reason, said: result.said, at };
				if (now.history?.at(-1)?.kind !== "mergeUnknown") log(now, "mergeUnknown", result.said);
		}
		return null;
	}, root);
	return true;
}

/** Sends back work that an older Chief let its thread report under a name or a short id: only the thread knows what it meant. */
async function askFullId(side: BoardSide, id: string, root: Call): Promise<void> {
	await side.board.change((board) => {
		const now = board.tasks[id];
		const commit = now?.latestReport?.commit;
		if (now === undefined || !awaitsMergeCheck(now) || commit === undefined || isFullId(commit)) return null;
		putToWork(now);
		const text = `Your work was not reviewed yet, because your report names its commit as \`${commit}\`, which can come to mean another one. Report the same work again, with the full id that \`git rev-parse HEAD\` prints in your folder. Change nothing for it. Give the checks that ran on that very commit in \`checks\` once more, with the results they had: they need no new run.`;
		log(now, "returned", `The report named its commit as ${commit}, not by its full id.`, BOARD_NAME);
		tell(now, text);
		touch(now);
		return null;
	}, root);
}

/** Has the work that waits for Chief's review tried again on a base that moved. */
function recheckMerges({ tasks }: Board): void {
	for (const ticket of Object.values(tasks))
		if (ticket.workState === "ready" && ticket.review === undefined) delete ticket.mergeCheck;
}

/** Where it goes: also after the default branch changed, the one that its merge was tried on for the review. */
export const landingOf = ({ baseBranch, landsOn, mergeCheck }: Ticket): Pick<ShipWork, "base" | "local"> => {
	if (landsOn !== undefined) return { base: landsOn, local: true };
	const base = baseBranch ?? (mergeCheck?.result === "clean" ? mergeCheck.base : undefined);
	return base === undefined ? {} : { base };
};

export const failedWith = (error: unknown) =>
	({
		kind: "refused",
		reason: "failed",
		said: error instanceof Error ? error.message : String(error),
	}) as const;

/** Whether git failed because its machine went away, which says nothing about the work. */
export const isLost = async (
	side: BoardSide,
	ticket: Ticket,
	result: ShipResult | MergeCheck | RemoveShippedResult,
	root: Call,
) =>
	result.kind === "refused" &&
	result.reason === "failed" &&
	!(await isReached(side, ticket, root, epochNow()).catch(() => true));

/**
 * Ships a ticket that is `shipping`. Safe to repeat: `gdezan.git` finds a merge or pull request it made before, also one
 * whose result was lost with its machine. `false`: that machine is out, and the ticket ships once it is back.
 */
export async function shipOut(side: BoardSide, id: string, root: Call): Promise<boolean> {
	const ticket = ticketIn(side.board.value.value, id);
	const { worktreeId, latestReport, shipAs, title, childSession, review } = ticket;
	const commit = latestReport?.commit;
	const settle = (edit: (now: Ticket, board: StoredBoard) => void) =>
		side.board.change((board) => {
			const now = ticketIn(board, id);
			if (now.workState !== "shipping") return null;
			edit(now, board);
			// Chief is told of a blocked one once Pi knows what is in the way.
			if ((now.shipProblem !== undefined && !isBlocked(now)) || now.shipped !== undefined) tellOf(board, now);
			touch(now);
			return null;
		}, root);
	const shipped = (how: NonNullable<Ticket["shipped"]>) =>
		settle((now, board) => {
			Object.assign(now, { workState: "resolved", shipped: how, untold: {} });
			if (how.how === "merge") recheckMerges(board);
			log(now, "shipped");
			freeClaims(board, now);
		});
	// Work done in the project's own folder is there already.
	if (commit === undefined || worktreeId === null) {
		await shipped({ how: "none", at: epochNow() });
		return true;
	}
	if (!(await isReached(side, ticket, root))) return false;

	let result: ShipResult;
	try {
		const worktrees = await worktreesAt(await projectOf(side, root), root);
		if (worktrees === undefined) throw gitIsOff();
		const how = shipAs === "pull" ? "pull" : "merge";
		const work = {
			worktreeId,
			commit,
			how,
			...landingOf(ticket),
			ticket: id,
			title,
			body: latestReport!.outcome,
		} as const;
		result = await worktrees.ship(work, root);
		if (result.kind === "conflict") {
			const text = conflictText("Your work passed review, but it can't merge", ticket, result);
			await sendTo(side, childSession!, { text, requestId: `chief-conflict:${id}:${review!.at}` }, root);
		}
	} catch (error) {
		root.abortSignal?.throwIfAborted();
		result = failedWith(error);
	}
	if (await isLost(side, ticket, result, root)) return false;
	const at = epochNow();
	switch (result.kind) {
		case "merged":
			await shipped({
				...{ how: "merge", commit: result.commit, base: result.base, at },
				worktree: { state: "leaving" },
			});
			break;
		case "pull":
			await shipped({ how: "pull", number: result.number, url: result.url, at });
			break;
		// The approval stays, so the person is not asked twice.
		case "conflict": {
			const { tip } = result;
			const files = result.files.join(", ");
			await settle((now, board) => {
				putToWork(now);
				// The thread is to merge all of it, so nothing up to there is news.
				board.baseTold = { ...board.baseTold, [id]: { commit: tip } };
				log(now, "conflict", files);
			});
			break;
		}
		case "refused": {
			const { reason, said, base } = result;
			await settle((now) => {
				Object.assign(now, { workState: "ready", shipProblem: { reason, said } });
				if (base !== undefined) now.landsOn = base;
				log(now, "refused", said);
			});
		}
	}
	return true;
}

/** Whether a ticket's work merged, its thread is put away and its worktree is still to go. */
export const isLeaving = (ticket: Ticket) =>
	isShipped(ticket) &&
	ticket.shipped?.how === "merge" &&
	ticket.shipped.worktree?.state === "leaving" &&
	ticket.execution === "archived";

/**
 * Removes the worktree of merged work, or notes on the ticket why it stays. Its branch, thread and record stay. Safe to
 * repeat. `false`: its machine is out, and it goes once that is back.
 */
export async function removeMerged(side: BoardSide, id: string, root: Call): Promise<boolean> {
	const ticket = ticketIn(side.board.value.value, id);
	const { worktreeId, latestReport, childSession, shipped } = ticket;
	// Opened again since the reconciler looked.
	if (shipped?.how !== "merge") return true;
	if (!(await isReached(side, ticket, root))) return false;
	let result: RemoveShippedResult;
	try {
		const worktrees = await worktreesAt(await projectOf(side, root), root);
		if (worktrees === undefined) throw gitIsOff();
		const { base } = shipped;
		const work = { worktreeId: worktreeId!, ticket: id, commit: latestReport!.commit!, base, session: childSession! };
		result = await worktrees.removeShipped(work, root);
	} catch (error) {
		root.abortSignal?.throwIfAborted();
		result = failedWith(error);
	}
	if (await isLost(side, ticket, result, root)) return false;
	await side.board.change((board) => {
		const now = board.tasks[id]?.shipped;
		// Opened again meanwhile.
		if (now?.how === "merge" && now.at === shipped.at)
			now.worktree = result.kind === "removed" ? { state: "removed" } : { state: "kept", why: result.said };
		return null;
	}, root);
	return true;
}

export async function takeBack(side: BoardSide, id: string, root: Call): Promise<Ticket> {
	const { board } = side;
	const { workState, shipped, title, childSession } = ticketIn(board.value.value, id);
	if (workState !== "resolved" || shipped === undefined || (shipped.how === "merge" && shipped.takenBack))
		throw refused("nothing of this ticket can be taken back", "errorNoUndo");
	if (shipped.how === "pull") throw refused("a pull request is closed or reverted where it is", "errorTakeBackPull");
	if (shipped.how === "none") {
		checkDeploysAlone(board.value.value, ticketIn(board.value.value, id));
		// First, so that the reconciler, which follows an open ticket's thread, finds it there.
		if (childSession !== null) await archiveSession(side, childSession, false, root);
		return board.change((draft) => {
			const ticket = ticketIn(draft, id);
			if (!isClosed(ticket)) return ticket;
			checkDeploysAlone(draft, ticket);
			// Whatever its rule was, a person looks at it now.
			Object.assign(ticket, { workState: "ready", execution: "idle", shipAs: "ask" });
			delete ticket.shipped;
			delete ticket.untold;
			delete ticket.approval;
			log(ticket, "takenBack");
			if (ticket.review === undefined) tellOf(draft, ticket);
			touch(ticket);
			return ticket;
		}, root);
	}
	await needsMachine(side, undefined, root);
	const project = await projectOf(side, root);
	const [location, worktrees] = [await locationIn(side, project, root), await worktreesAt(project, root)];
	if (location === undefined || worktrees === undefined)
		throw invalid("args", "chief: the project's repository can't be reached");
	const { commit, base } = shipped;
	const result = await worktrees.revert({ location, base, commit, title: `Take back: ${title}` }, root);
	if (result.kind !== "reverted") {
		const said = result.kind === "refused" ? result.said : result.files.join(", ");
		throw invalid("args", `chief: it can't be taken back (${result.kind}): ${said}`, {
			message:
				result.kind === "refused"
					? messages.message("errorTakeBack", said)
					: messages.message("errorTakeBackConflict", said),
		});
	}
	return board.change((draft) => {
		const ticket = ticketIn(draft, id);
		if (ticket.shipped?.how === "merge") ticket.shipped.takenBack = { commit: result.commit, at: epochNow() };
		delete ticket.untold;
		log(ticket, "takenBack");
		recheckMerges(draft);
		touch(ticket);
		return ticket;
	}, root);
}
