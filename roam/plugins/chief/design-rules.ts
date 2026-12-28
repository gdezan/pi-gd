// When a ticket's design is prototyped, in how many directions, and who chooses between them. Pure, for the server, the
// agents and the page. How the thread works (`mode`) and how its work ships (`ship`) have no part in it.
import type { DesignRules, OwnDesignRules, Ticket } from "./contract.ts";

export const STARTING_DESIGN_RULES: DesignRules = { when: "auto", variants: 3, approver: "person" };

type Asks = Pick<Ticket, "design" | "designRules" | "designAs" | "childSession">;

/** `own` over `rules`. A number that someone set is exact. */
export const overRules = (rules: DesignRules, own: OwnDesignRules = {}): DesignRules => ({
	...rules,
	...own,
	...(own.variants === undefined ? {} : { exact: true }),
});

/** What applies to a ticket. `project`: its project's rules, which count until its thread starts. */
export function designRulesOf(ticket: Asks, project: DesignRules = STARTING_DESIGN_RULES): DesignRules {
	if (ticket.designAs !== undefined) return ticket.designAs;
	// A thread from before there were rules goes on as it began.
	return overRules(ticket.childSession === null ? project : STARTING_DESIGN_RULES, ticket.designRules);
}

/**
 * Whether the design is prototyped and chosen before anything is built. The nearer word counts: the ticket's own `when`,
 * then what the person said of this ticket, then the project's `when`.
 */
export function comesFirst(ticket: Asks, project?: DesignRules): boolean {
	const { design, designRules: own } = ticket;
	if (own?.when === undefined && design?.asked === true) return design.first;
	switch (designRulesOf(ticket, project).when) {
		case "auto":
			return design?.first === true;
		case "ui":
			return own?.when === "ui" || design !== undefined;
		case "asked":
			return design?.asked === true && design.first;
		case "never":
			return false;
	}
}

/** Whom the rules name to choose between the directions, which `choosesNow` asks of those that were shown. A change that nobody called minor is a major one. */
export function chooserOf(ticket: Asks, project?: DesignRules): "person" | "chief" {
	const { approver } = designRulesOf(ticket, project);
	if (approver !== "major") return approver;
	return ticket.design?.major === false && ticket.design.asked !== true ? "chief" : "person";
}

/** `own` after `change`, where `null` drops a value; `undefined` once nothing is left. */
export function changeDesignRules(
	own: OwnDesignRules | undefined,
	change: Readonly<{ [Key in keyof OwnDesignRules]?: OwnDesignRules[Key] | null | undefined }>,
): OwnDesignRules | undefined {
	const { when, variants, approver } = { ...own, ...change };
	const next = {
		...(when == null ? {} : { when }),
		...(variants == null ? {} : { variants }),
		...(approver == null ? {} : { approver }),
	};
	return Object.keys(next).length === 0 ? undefined : next;
}
