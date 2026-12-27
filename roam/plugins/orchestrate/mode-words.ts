import type { Mode } from "./contract.ts";

/** Each mode's name and what it means. */
export const MODE_WORDS = {
	solo: ["solo", "soloDoes"],
	team: ["team", "teamDoes"],
	relay: ["relay", "relayDoes"],
} as const satisfies Readonly<Record<Mode, readonly [string, string]>>;
