// Which tickets wait for the person, and what a project's heading says of its Chief. Pure, for the server and the page.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { Board, DesignRules, Lead, Live, Ticket, TicketQuestion } from "./contract.ts";
import { chooserOf, comesFirst } from "./design-rules.ts";

/** Names a call of a thread, wherever its question is spoken of. */
export const callKey = (conversation: string, call: string) => `${conversation}:${call}`;
export const isOpen = ({ answer }: TicketQuestion) => answer === undefined;
/** Those that wait for an answer, the person's first. */
export const openQuestions = ({ questions }: Pick<Ticket, "questions">): TicketQuestion[] =>
	questions
		.filter(isOpen)
		.sort((a, b) => Number(b.waitsFor === "person") - Number(a.waitsFor === "person") || a.at - b.at);

/** Whether its reviewed work waits for changes in the base's own checkout, and ships by itself once they are gone. */
export const isBlocked = ({ workState, shipProblem }: Ticket) =>
	workState === "ready" && shipProblem?.reason === "base-in-use";

/**
 * Whether a ticket stands under For you. A question is Chief's to settle first. One that is `ready` is Chief's to review
 * first, and ships by itself unless its rule is `ask`. A blocked one is Chief's until it has a question for the person.
 */
export function waitsForYou(ticket: Ticket): boolean {
	const { workState, shipAs, review, approval, shipProblem } = ticket;
	if (workState === "needs_you") return openQuestions(ticket)[0]?.waitsFor === "person";
	if (workState === "failed") return true;
	if (workState !== "ready") return false;
	if (shipProblem !== undefined) return !isBlocked(ticket) || shipProblem.decision !== undefined;
	return shipAs === "ask" && review?.pass === true && approval === undefined;
}

/** Whether `commit` names one commit for good. A name such as `HEAD` or a short id can be another one elsewhere or later. */
export const isFullId = (commit: string) => /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(commit);

/**
 * Whether its commit is still to be looked at before Chief reviews it: tried on its base, or sent back where an older
 * Chief took a report without the commit's full id.
 */
export const awaitsMergeCheck = ({ workState, review, worktreeId, latestReport, mergeCheck }: Ticket) => {
	const commit = latestReport?.commit;
	if (workState !== "ready" || review !== undefined || commit === undefined) return false;
	return !isFullId(commit) || (worktreeId !== null && mergeCheck === undefined);
};

/** `stalledNudges` once Chief is to know: one reminder went to the thread before, where one could help. */
export const TOLD = 2;
/** Whether a ticket's thread stopped without a report, and nobody has done anything about it since. */
export const isStalled = ({ workState, stalledNudges }: Ticket) => workState === "working" && stalledNudges >= TOLD;

/** Whether a ticket's work left the project's hands and stays there. */
export const isShipped = ({ workState, shipped }: Pick<Ticket, "workState" | "shipped">) =>
	workState === "resolved" && shipped !== undefined && !(shipped.how === "merge" && shipped.takenBack !== undefined);

/** Whether a prototype's directions wait for a choice, or for the other directions that were asked for in its place. */
export const isUndecided = ({ prototype, answer }: TicketQuestion) =>
	prototype !== undefined && (answer === undefined || answer.choice === "");
/** Who chooses the design now: whoever the directions that were shown wait for, or else whom the rules name. */
export function choosesNow(ticket: Ticket, project?: DesignRules): TicketQuestion["waitsFor"] {
	const shown = ticket.questions.filter(isUndecided);
	if (shown.length === 0) return chooserOf(ticket, project);
	return shown.some(({ waitsFor }) => waitsFor === "person") ? "person" : "chief";
}
/** The thread may not build yet: the design comes first, or directions were shown and none of them was chosen. */
export const lacksDesign = (ticket: Ticket) =>
	ticket.questions.some(isUndecided) || (ticket.designChoice === undefined && comesFirst(ticket));

export const AT_WORK: ReadonlySet<Ticket["workState"]> = new Set(["launching", "working", "shipping"]);

/**
 * `live`: what the conversation and the threads do now, as far as the caller knows; one left out is at rest. The board
 * itself has the threads' activity, so of a thread only `asks` tells more.
 */
export function leadOf(
	{ chief: { session, past }, tasks }: Pick<Board, "chief" | "tasks">,
	live: ReadonlyMap<SessionId, Live>,
): Lead {
	const tickets = Object.values(tasks);
	const waits = (ticket: Ticket) =>
		waitsForYou(ticket) || (ticket.childSession !== null && live.get(ticket.childSession) === "asks");
	const now = (session !== null && live.get(session)) || "rest";
	return {
		session,
		live: now,
		past: past.map((each) => each.session),
		used: session !== null || past.length > 0 || tickets.length > 0,
		waiting: tickets.filter(waits).length + (now === "asks" ? 1 : 0),
		working: tickets.filter((ticket) => AT_WORK.has(ticket.workState) && !waits(ticket)).length,
		threads: tickets.flatMap((ticket) => {
			const { id: taskId, childSession, workState, execution, activityLine, condition } = ticket;
			if (childSession === null || execution === "archived") return [];
			const line = (workState === "needs_you" ? openQuestions(ticket)[0]?.question : undefined) ?? activityLine;
			return [
				{
					...{ session: childSession, taskId, workState, waits: waits(ticket) },
					...(line === undefined ? {} : { line }),
					...(condition === undefined ? {} : { condition }),
				},
			];
		}),
	};
}
