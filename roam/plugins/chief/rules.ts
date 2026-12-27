// What a project's Chief works by: the project's own rules over those every project shares, over those Pi starts with.
import type { OwnRules, Rules, RulesChange } from "./contract.ts";

// A provider's id is this Pi's own: on another Pi, choose the models in the rules.
const OPENAI = "01a2a5d9-bde0-706c-bd2e-a18e71ab11a4";
const ANTHROPIC = "01a2a5e4-ed26-706c-bd2e-a4b130f2a238";

// Plain ids, checked against the thing's schema where they are stored or answered.
export const STARTING_RULES = {
	ship: "ask",
	threads: 3,
	start: "self",
	chiefModel: { provider: ANTHROPIC, model: "claude-opus-5-6", thinking: "medium" },
	levels: {
		light: { provider: OPENAI, model: "gpt-6.1-terra", thinking: "low" },
		standard: { provider: ANTHROPIC, model: "claude-sonnet-5-6", thinking: "high" },
		heavy: { provider: ANTHROPIC, model: "claude-opus-5-6", thinking: "medium" },
	},
	helpers: {},
} as Rules;

/** What applies in a project with `own` under Pi's `shared`; for the shared rules themselves, leave `own` out. */
export const rulesOf = (shared: OwnRules, own: OwnRules = {}): Rules => ({
	...STARTING_RULES,
	...shared,
	...own,
	levels: { ...STARTING_RULES.levels, ...shared.levels, ...own.levels },
	// The shared ones are Orchestrate's own setting.
	helpers: own.helpers ?? {},
});

/** `own` after `change`. A group with nothing left in it goes too, so what is there is what the place chose. */
export function changeRules(own: OwnRules, { levels, helpers, ...change }: RulesChange): OwnRules {
	return chosen({
		...own,
		...change,
		levels: chosen({ ...own.levels, ...levels }),
		helpers: chosen({ ...own.helpers, ...helpers }),
	}) as OwnRules;
}

const chosen = (fields: Readonly<Record<string, unknown>>) =>
	Object.fromEntries(
		Object.entries(fields).filter(
			([, value]) => value !== null && !(typeof value === "object" && Object.keys(value as object).length === 0),
		),
	);
