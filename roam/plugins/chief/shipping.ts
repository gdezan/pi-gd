// How reported work leaves its thread: what a review must find before it passes, the merge or pull request the server
// makes of passed work, and taking it back. No agent ships anything itself.
import { epochNow, invalid, until } from "@earendil-works/pi-roam/v1";
import type { ShipResult } from "../gd-git/contract.ts";
import { heldUpBy } from "./checks.ts";
import type { ReviewTask, Ticket } from "./contract.ts";
import { approvedRounds } from "./design-rounds.ts";
import { unfounded, unlikeDesign } from "./fidelity.ts";
import { locationIn, worktreesAt } from "./launch.ts";
import { messages } from "./messages.ts";
import {
	type BoardSide,
	type Call,
	isClosed,
	log,
	projectOf,
	putToWork,
	refused,
	type StoredBoard,
	tellOf,
	ticketIn,
	touch,
} from "./project-board.ts";
import { archiveSession, sendTo } from "./thread.ts";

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
export async function checkNothingLeft(side: BoardSide, { worktreeId }: Ticket, root: Call): Promise<void> {
	if (worktreeId === null) return;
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
	"Check in proportion: after a trivial conflict (a changelog, a README, lines that don't overlap) run the project's quick check, such as `npm run check`, and the tests that cover the files in conflict. Your work was verified before, so don't run the whole browser or test suite again. If the merge changed how your code behaves, run the suites it touches, on a remote host if the machine's instructions name one that is on. Name each earlier required check that you don't run again in `stillApplies`, with why the merge doesn't touch it.";

/** Ships a ticket that is `shipping`. Safe to repeat: `gdezan.git` finds a merge or pull request it made before. */
export async function shipOut(side: BoardSide, id: string, root: Call): Promise<void> {
	const ticket = ticketIn(side.board.value.value, id);
	const { worktreeId, latestReport, shipAs, title, baseBranch, childSession, review } = ticket;
	const commit = latestReport?.commit;
	const settle = (edit: (now: Ticket, board: StoredBoard) => void) =>
		side.board.change((board) => {
			const now = ticketIn(board, id);
			if (now.workState !== "shipping") return null;
			edit(now, board);
			if (now.shipProblem !== undefined || now.shipped !== undefined) tellOf(board, now);
			touch(now);
			return null;
		}, root);
	const shipped = (how: NonNullable<Ticket["shipped"]>) =>
		settle((now) => {
			Object.assign(now, { workState: "resolved", shipped: how, untold: {} });
			log(now, "shipped");
		});
	// Work done in the project's own folder is there already.
	if (commit === undefined || worktreeId === null) return void (await shipped({ how: "none", at: epochNow() }));

	let result: ShipResult;
	try {
		const worktrees = await worktreesAt(await projectOf(side, root), root);
		if (worktrees === undefined) throw gitIsOff();
		const how = shipAs === "pull" ? "pull" : "merge";
		const base = baseBranch === undefined ? {} : { base: baseBranch };
		const work = { worktreeId, commit, how, ...base, ticket: id, title, body: latestReport!.outcome } as const;
		result = await worktrees.ship(work, root);
		if (result.kind === "conflict") {
			const text = `Your work passed review, but it can't merge: ${baseBranch ?? "the default branch"} changed the same lines in ${result.files.join(", ")}. Get its newest commit, ${result.tip}, merge it into your branch and resolve the conflicts. Then commit, check that commit and report it. ${AFTER_CONFLICT}`;
			await sendTo(side, childSession!, { text, requestId: `chief-conflict:${id}:${review!.at}` }, root);
		}
	} catch (error) {
		root.abortSignal?.throwIfAborted();
		result = { kind: "refused", reason: "failed", said: error instanceof Error ? error.message : String(error) };
	}
	const at = epochNow();
	switch (result.kind) {
		case "merged":
			await shipped({ how: "merge", commit: result.commit, base: result.base, at });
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
			const { reason, said } = result;
			await settle((now) => {
				Object.assign(now, { workState: "ready", shipProblem: { reason, said } });
				log(now, "refused", said);
			});
		}
	}
}

export async function takeBack(side: BoardSide, id: string, root: Call): Promise<Ticket> {
	const { board } = side;
	const { workState, shipped, title, childSession } = ticketIn(board.value.value, id);
	if (workState !== "resolved" || shipped === undefined || (shipped.how === "merge" && shipped.takenBack))
		throw refused("nothing of this ticket can be taken back", "errorNoUndo");
	if (shipped.how === "pull") throw refused("a pull request is closed or reverted where it is", "errorTakeBackPull");
	if (shipped.how === "none") {
		// First, so that the reconciler, which follows an open ticket's thread, finds it there.
		if (childSession !== null) await archiveSession(side, childSession, false, root);
		return board.change((draft) => {
			const ticket = ticketIn(draft, id);
			if (!isClosed(ticket)) return ticket;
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
		ticket.shipped = { ...shipped, takenBack: { commit: result.commit, at: epochNow() } };
		delete ticket.untold;
		log(ticket, "takenBack");
		touch(ticket);
		return ticket;
	}, root);
}
