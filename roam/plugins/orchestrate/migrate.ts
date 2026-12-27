// What was stored while each of four helper roles had a model of its own, as the three slots.
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { NextSession, SlotModelsChange } from "./contract.ts";

export type OldRoles = Readonly<Record<"specialist" | "designer" | "worker" | "reviewer", ModelChoice>>;
export type OldChosen = { readonly on: boolean; readonly roles: Partial<OldRoles> };

/** The Default model takes the specialist's, or the designer's where that one was not chosen. */
export function slotsOf({ specialist, designer, worker, reviewer }: Partial<OldRoles>): SlotModelsChange {
	const lead = specialist ?? designer;
	return {
		...(lead === undefined ? {} : { lead }),
		...(worker === undefined ? {} : { worker }),
		...(reviewer === undefined ? {} : { reviewer }),
	};
}

/** `before`: the roles as they were, since two that became one slot can differ. */
export const chosenOf = ({ on, roles }: OldChosen): NextSession => ({
	mode: on ? "team" : "solo",
	models: slotsOf(roles),
	...(Object.keys(roles).length === 0 ? {} : { before: { ...roles } }),
});
