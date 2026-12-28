// What a project's Chief works by: the project's own rules over those every project shares, over those Pi starts with.
import type { EpochMs } from "@earendil-works/pi-roam/v1";
import type { SlotModels } from "../orchestrate/contract.ts";
import type { OwnRules, Rules, RulesChange, Ticket } from "./contract.ts";
import { changeDesignRules, overRules, STARTING_DESIGN_RULES } from "./design-rules.ts";

// Plain ids, checked against the thing's schema where they are stored or answered. A provider's id is this Pi's own: on
// another Pi, choose the model in the rules.
const OPUS = { provider: "01a2a5e4-ed26-706c-bd2e-a4b130f2a238", model: "claude-opus-5-6", thinking: "medium" };
export const STARTING_RULES = {
	ship: "ask",
	threads: 3,
	start: "self",
	chiefModel: OPUS,
	heavy: OPUS,
	designRules: STARTING_DESIGN_RULES,
} as Omit<Rules, "models">;

/** All but the models that apply in a project with `own` under Pi's `shared`. */
export const waysOf = (shared: OwnRules, own: OwnRules = {}): Omit<Rules, "models"> => {
	const { models: _shared, ...every } = shared;
	const { models: _own, ...here } = own;
	const designRules = overRules(overRules(STARTING_DESIGN_RULES, shared.designRules), own.designRules);
	return { ...STARTING_RULES, ...every, ...here, designRules };
};

/**
 * What applies in a project with `own` under Pi's `shared` and Orchestrate's `defaults`; for the shared rules themselves,
 * leave `own` out. `shared` has models only from before Chief took them from Orchestrate.
 */
export const rulesOf = (defaults: SlotModels, shared: OwnRules, own: OwnRules = {}): Rules => ({
	...waysOf(shared, own),
	models: { ...defaults, ...shared.models, ...own.models },
});

type Asks = Pick<Ticket, "slot" | "heavy" | "model">;
/** The model named for a ticket; `undefined`: it gets its slot's. */
export const namedModel = ({ model, heavy }: Asks, rules: Rules) => model ?? (heavy === true ? rules.heavy : undefined);
export const modelOf = (ticket: Asks, rules: Rules) => namedModel(ticket, rules) ?? rules.models[ticket.slot];
/** The provider whose usage limit keeps a ticket from starting or going on, and when it resets. */
export function cooldownOf(ticket: Asks, rules: Rules, resets: Readonly<Record<string, EpochMs>>, now: number) {
	const { provider } = modelOf(ticket, rules);
	const until = resets[provider];
	return until !== undefined && until > now ? { provider, until } : undefined;
}

/** `own` after `change`. A group with nothing left in it goes too, so what is there is what the place chose. */
export function changeRules(own: OwnRules, { models, designRules, ...change }: RulesChange): OwnRules {
	return chosen({
		...own,
		...change,
		models: chosen({ ...own.models, ...models }),
		designRules: changeDesignRules(own.designRules, designRules ?? {}) ?? null,
	}) as OwnRules;
}

const chosen = (fields: Readonly<Record<string, unknown>>) =>
	Object.fromEntries(
		Object.entries(fields).filter(
			([, value]) => value !== null && !(typeof value === "object" && Object.keys(value as object).length === 0),
		),
	);
