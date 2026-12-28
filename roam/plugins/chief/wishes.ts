// What the person asked of an open design, round after round. None of it chooses a direction, so none lets a thread
// build. Pure, for the server and the page.
import type { DesignWish, Ticket, TicketQuestion } from "./contract.ts";
import { designRulesOf } from "./design-rules.ts";

/**
 * Those that hold for the next round and for what is built, the oldest first: a restart sets aside all before it on the
 * same prototype. `of`: one prototype, since a ticket can have several; left out: all of them.
 */
export function wishesInForce(
	{ designWishes = [] }: Pick<Ticket, "designWishes">,
	of?: DesignWish["prototype"],
): readonly DesignWish[] {
	return designWishes.filter(
		({ prototype }, at) =>
			(of === undefined || prototype === of) &&
			!designWishes.slice(at + 1).some((later) => later.how === "restart" && later.prototype === prototype),
	);
}

const HOW = {
	riff: "Riff on",
	combine: "Combine",
	adjust: "Change",
	restart: "Start over",
} as const satisfies Record<DesignWish["how"], string>;

/** A wish for an agent. Names come back in later rounds, so each says which version it is of. */
export function wishLine({ how, directions, words, version }: DesignWish): string {
	const named = directions.map(({ label, detail }) => `"${label}"${detail === undefined ? "" : ` (${detail})`}`);
	const of = named.length === 0 ? "" : ` ${named.join(" with ")}`;
	const round = version === undefined ? "" : ` [version ${version}]`;
	return `${HOW[how]}${of}${round}: ${words.replace(/\s+/g, " ").trim()}`;
}

/** What the thread makes of the newest wish. */
export const NEXT_ROUND = {
	riff: "Show variations that stay recognizably that direction and differ in what the words leave open.",
	combine: "Show directions that each join what the named ones have, and differ in how they join it.",
	adjust: "Change what the words ask for, and keep the rest of the directions they are about as it was.",
	restart:
		"Show new directions that repeat none of the earlier ones. Wishes from before it hold no more; the brief does.",
} as const satisfies Record<DesignWish["how"], string>;

/** How many directions the next round has. The person may want another number for it, and Chief has the rules' own. */
export function nextCount(ticket: Ticket, waitsFor: TicketQuestion["waitsFor"]): string {
	const { variants, exact } = designRulesOf(ticket);
	const few =
		exact === true
			? `exactly ${variants} directions`
			: `${variants} directions, or fewer where one would only repeat another`;
	return waitsFor === "person" ? `Make ${few}, unless what was asked calls for another number.` : `Make ${few}.`;
}
