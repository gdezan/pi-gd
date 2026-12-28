// Whether finished work is what its approved design shows. The verdict is Chief's; what it has to rest on is decided here,
// so that a side nobody compared never counts as a match. Pure, for every facet.
import type {
	DesignChange,
	DesignCompared,
	DesignRound,
	DesignSide,
	DesignVerdict,
	ReportVisual,
	Ticket,
} from "./contract.ts";
import { answerOf, approvedRounds } from "./design-rounds.ts";

export const SIDES = ["sizes", "states", "interactions"] as const satisfies readonly DesignSide[];
export type DesignPair = ReportVisual & { readonly design: NonNullable<ReportVisual["design"]> };

/** What the latest report shows beside the design of round `id`. */
export const pairsOf = ({ latestReport }: Pick<Ticket, "latestReport">, id: string): DesignPair[] =>
	(latestReport?.visuals ?? []).filter((visual): visual is DesignPair => visual.design?.round === id);

export const nameOf = (round: DesignRound) => `the approved design "${answerOf(round)!.choice}" (round ${round.id})`;

/** Which approved designs the work can't be compared with as it was reported, and why, for agents. */
export function unpaired(ticket: Ticket): string[] {
	const { designChoice: chosen } = ticket;
	const rounds = approvedRounds(ticket);
	const isLost = chosen !== undefined && !rounds.some(({ id }) => id === chosen.questionId);
	return [
		...rounds
			.filter(({ id }) => pairsOf(ticket, id).length === 0)
			.map((round) => `the report has no view beside ${nameOf(round)}`),
		// Chosen before the rounds were kept.
		...(isLost
			? [
					`no copy was kept of the approved design "${chosen.choice}", so have the thread show its prototype to the person again`,
				]
			: []),
	];
}

/** The answers to a proposed change. Pi writes them, so that a yes can't be mistaken for anything else. */
export const CHANGE_OPTIONS = {
	agree: { label: "Agree to this change" },
	keep: { label: "Keep the approved design" },
} as const;

/** What a person agreed to for the very choice of this design that counts now, by the answers that `compared` names; one that counts for nothing is left out. */
export const agreedIn = (
	{ answers = [] }: Pick<Ticket, "answers">,
	round: DesignRound,
	side: DesignSide,
	{ answers: named = [] }: DesignCompared,
): DesignChange[] =>
	answers.flatMap(({ id, agreed }) =>
		named.includes(id) &&
		agreed?.round === round.id &&
		agreed.decisionId === answerOf(round)!.decisionId &&
		agreed.side === side
			? [agreed]
			: [],
	);

/** Why `compared` says more than the report and the ticket's answers show. */
function unfoundedIn(ticket: Ticket, round: DesignRound, side: DesignSide, compared: DesignCompared) {
	const { result, answers = [] } = compared;
	if (result === "differs" || result === "missing") return undefined;
	if (result === "none")
		return side === "sizes" ? "sizes: every design has one, so `none` is no result for it" : undefined;
	const pairs = pairsOf(ticket, round.id);
	if (pairs.length === 0) return `${side}: the report has no view beside the design, so nothing shows \`${result}\``;
	if (side === "interactions" && !pairs.some(({ design }) => design.steps !== undefined))
		return "interactions: no view of the report has `steps`, so nothing shows one";
	if (result === "agreed" && (answers.length === 0 || agreedIn(ticket, round, side, compared).length < answers.length))
		return `${side}: \`answers\` names one with which no person agreed to a change of this side of this design since it was chosen`;
	return undefined;
}

type Judged = (round: DesignRound, side: DesignSide, compared: DesignCompared) => string | undefined;
const said = (ticket: Ticket, verdicts: readonly DesignVerdict[], judge: Judged): string[] =>
	approvedRounds(ticket).flatMap((round) => {
		const verdict = verdicts.find((each) => each.round === round.id);
		const found = verdict === undefined ? [] : SIDES.flatMap((side) => judge(round, side, verdict[side]) ?? []);
		return found.length === 0 ? [] : [`${nameOf(round)}: ${found.join("; ")}`];
	});

/** The claims of a verdict that nothing supports, whether or not the work passes with it. */
export const unfounded = (ticket: Ticket, verdicts: readonly DesignVerdict[] = []): string | undefined =>
	said(ticket, verdicts, (...judged) => unfoundedIn(ticket, ...judged)).join("; ") || undefined;

/** Where the verdicts found that the work is not what its designs show, or that nothing shows it. */
export const mismatches = (ticket: Ticket, verdicts: readonly DesignVerdict[] = []): string | undefined =>
	said(ticket, verdicts, (_round, side, { result, note }) =>
		result === "differs" || result === "missing" ? `${side} ${result}: ${note}` : undefined,
	).join("; ") || undefined;

/** What keeps the work from counting as its approved designs, for agents, or nothing. */
export function unlikeDesign(ticket: Ticket, verdicts: readonly DesignVerdict[] = []): string | undefined {
	const unjudged = approvedRounds(ticket)
		.filter(({ id }) => !verdicts.some(({ round }) => round === id))
		.map((round) => `\`designs\` has no verdict on ${nameOf(round)}`);
	const open = [...unpaired(ticket), ...unjudged, mismatches(ticket, verdicts), unfounded(ticket, verdicts)];
	return open.filter(Boolean).join("; ") || undefined;
}
