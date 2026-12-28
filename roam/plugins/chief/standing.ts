// Which tickets wait for the person, and what a project's heading says of its Chief. Pure, for the server and the page.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { Board, Lead, Live, Ticket } from "./contract.ts";

/** Whether a ticket stands under For you. One that is `ready` is Chief's to review first, and ships by itself unless its rule is `ask`. */
export function waitsForYou({ workState, shipAs, review, approval, shipProblem }: Ticket): boolean {
	if (workState === "needs_you" || workState === "failed") return true;
	if (workState !== "ready") return false;
	return shipProblem !== undefined || (shipAs === "ask" && review?.pass === true && approval === undefined);
}

/** `stalledNudges` once Chief is to know: one reminder went to the thread before, where one could help. */
export const TOLD = 2;
/** Whether a ticket's thread stopped without a report, and nobody has done anything about it since. */
export const isStalled = ({ workState, stalledNudges }: Ticket) => workState === "working" && stalledNudges >= TOLD;

/** Whether a ticket's work left the project's hands and stays there. */
export const isShipped = ({ workState, shipped }: Ticket) =>
	workState === "resolved" && shipped !== undefined && !(shipped.how === "merge" && shipped.takenBack !== undefined);

const AT_WORK: ReadonlySet<Ticket["workState"]> = new Set(["launching", "working", "shipping"]);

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
			const { id: taskId, childSession, workState, execution, latestReport, activityLine } = ticket;
			if (childSession === null || execution === "archived") return [];
			const line = (workState === "needs_you" ? latestReport?.question : undefined) ?? activityLine;
			return [
				{ session: childSession, taskId, workState, ...(line === undefined ? {} : { line }), waits: waits(ticket) },
			];
		}),
	};
}
