// agy's own questions (an ACP form) as the questions card shows them, and the card's answer as agy reads it.
import type { Answered, Asked, Question } from "../questions/contract.ts";
import { type Json, list, record, text } from "./acp.ts";

type Field = {
	readonly key: string;
	readonly question: Question;
	/** agy's value of each option, by its label; none: only a written answer. */
	readonly values: ReadonlyMap<string, string>;
	readonly several: boolean;
	/** The field for the person's own words. */
	readonly other: string | undefined;
};

/** The form's questions; none when it has something the card can't show. */
export function questionsIn(form: Json): readonly Field[] {
	const properties = record(record(form.requestedSchema).properties);
	const keys = Object.keys(properties).filter((key) => !(key.endsWith("_other") && key.slice(0, -6) in properties));
	const fields = keys.map((key): Field => {
		const field = record(properties[key]);
		const several = field.type === "array";
		const items = several ? record(field.items) : field;
		const options = [...list(items.oneOf), ...list(items.anyOf)].map(record);
		const values = new Map(options.map((each) => [text(each.title).slice(0, 200), text(each.const)]));
		const shown = values.size >= 2 && values.size <= 6 && !values.has("");
		const title = text(field.title) || text(form.message) || "Antigravity has a question.";
		return {
			key,
			several,
			values: shown ? values : new Map(),
			other: `${key}_other` in properties ? `${key}_other` : undefined,
			question: {
				question: (shown || values.size === 0 ? title : `${title}\n${[...values.keys()].join("\n")}`).slice(
					0,
					2_000,
				),
				...(shown ? { options: [...values.keys()].map((label) => ({ label })) } : {}),
				...(shown && several ? { multiSelect: true } : {}),
			},
		};
	});
	return fields.length <= 8 ? fields : [];
}

export const askedOf = (fields: readonly Field[]): Asked => ({ questions: fields.map(({ question }) => question) });

/** Ends the form with `words` in place of an answer, or closes it where it has no room for them. */
export const elsewhere = (fields: readonly Field[], words: string): Json =>
	fields.every(({ other }) => other !== undefined)
		? { action: "accept", content: Object.fromEntries(fields.map(({ other }) => [other, words])) }
		: { action: "cancel" };

export function elicited(fields: readonly Field[], status: string, result: unknown): Json {
	if (status !== "resolved") return { action: status === "declined" ? "decline" : "cancel" };
	const { replies, inChat } = result as Answered;
	if (inChat === true) return { action: "cancel" };
	const content: Record<string, unknown> = {};
	for (const [at, { key, values, several, other }] of fields.entries()) {
		const { selected, text: own } = replies[at]!;
		const picked = selected.flatMap((label) => values.get(label) ?? []);
		if (picked.length > 0) content[key] = several ? picked : picked[0];
		if (own !== undefined) content[other ?? key] = own;
	}
	return { action: "accept", content };
}
