import type { Ticket } from "./contract.ts";

/** On one line and short: the index and the live view name things, the tools give them whole. */
export const short = (text: string, max = 200) => {
	const line = text.replace(/\s+/g, " ").trim();
	return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

/** The fields that say something, each after its label. */
export const labelled = (fields: readonly (readonly [string, string | undefined])[], between: string) =>
	fields.flatMap(([label, text]) => (text?.trim() ? [`${label}: ${text.trim()}`] : [])).join(between);

/** A ticket's brief, as its thread and whoever reviews its work get it. */
export const briefFields = ({ goal, context, constraints, done, proof }: Ticket) =>
	[
		["Goal", goal],
		["Context", context],
		["Constraints", constraints],
		["Done", done],
		["Proof", proof],
	] as const;
