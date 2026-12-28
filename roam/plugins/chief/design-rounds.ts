// The rounds of a ticket's design: what a person was shown each time, what they said and what they chose. They stay when
// a later report, the thread's widget or its folder goes. Pure, for the server, the page and the agents' tools.
import type {
	DesignChange,
	DesignFeedback,
	DesignRound,
	ProofFile,
	ReportVisual,
	Ticket,
	TicketQuestion,
} from "./contract.ts";

export const filesOf = (visuals: readonly ReportVisual[] = []): readonly ProofFile[] =>
	visuals.flatMap(({ file, before, design }) => [before, design?.file, file].filter((each) => each !== undefined));

type Files = Pick<Ticket, "latestReport" | "designRounds">;

/** Each picture and video a ticket still shows: its latest report's, and those of its design's rounds. */
export const mediaOf = ({ latestReport, designRounds = [] }: Files): readonly ProofFile[] => [
	...filesOf(latestReport?.visuals),
	...designRounds.flatMap(({ visuals }) => filesOf(visuals)),
];

export const pageIdsOf = ({ designRounds = [] }: Pick<Ticket, "designRounds">): string[] =>
	designRounds.flatMap(({ page }) => page?.id ?? []);

/** Each file the server keeps for a ticket. */
export const keptFiles = (ticket: Files): string[] => [...mediaOf(ticket).map(({ id }) => id), ...pageIdsOf(ticket)];

/** The page of a prototype's version, where a round of it has one already. */
export const pageOf = (
	{ designRounds = [] }: Pick<Ticket, "designRounds">,
	{ prototype, version }: Pick<TicketQuestion, "prototype" | "version">,
): DesignRound["page"] =>
	version === undefined
		? undefined
		: designRounds.find((round) => round.prototype === prototype && round.version === version && round.page)?.page;

/** What they want of a round now: the direction they chose, or another round. */
export const answerOf = ({ feedback }: Pick<DesignRound, "feedback">): DesignFeedback | undefined =>
	feedback.findLast(({ takenBack }) => takenBack !== true);

/**
 * Whether the thread is to build what was chosen in this round. A ticket can have a design approved for each of several
 * prototypes. A newer round, a design that is opened again and an answer that was taken back end it.
 */
export function isApproved(
	{ answers = [], designChoice }: Pick<Ticket, "answers" | "designChoice">,
	round: DesignRound,
): boolean {
	const answer = answerOf(round);
	return (
		answer !== undefined &&
		answer.choice !== "" &&
		(designChoice?.questionId === round.id || answers.some(({ id }) => id === answer.decisionId))
	);
}

/** The rounds whose choice counts, the oldest first. */
export const approvedRounds = (ticket: Ticket): DesignRound[] =>
	(ticket.designRounds ?? []).filter((round) => isApproved(ticket, round));

/** Whether the choice that `change` is about still counts. */
export const isCurrent = (ticket: Ticket, change: DesignChange): boolean =>
	approvedRounds(ticket).some(
		(round) => round.id === change.round && answerOf(round)!.decisionId === change.decisionId,
	);

/** The place, from 1, of the direction they chose in the round's own page. None: the page has no such direction. */
export function placeOf(round: Pick<DesignRound, "page" | "feedback">): number | undefined {
	const at = round.page?.directions.indexOf(answerOf(round)?.choice ?? "") ?? -1;
	return at < 0 ? undefined : at + 1;
}
