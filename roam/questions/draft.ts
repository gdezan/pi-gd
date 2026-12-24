// What a person has chosen so far, kept while the page lives: switching sessions or folding the card loses nothing.
import type { RequestId } from "@earendil-works/pi-roam/v1";
import { plugin, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { useMemo } from "react";
import type { Answered, Asked, Question } from "./contract.ts";

export type Choice = { readonly selected: readonly string[]; readonly text: string; readonly skipped: boolean };
type Draft = { readonly at: number; readonly folded: boolean; readonly choices: readonly Choice[] };

const NOTHING: Choice = { selected: [], text: "", skipped: false };
const Drafts = plugin("gdezan.questions").pageSlot<Draft>("drafts", { initial: { at: 0, folded: false, choices: [] } });

export const isAnswered = ({ selected, text, skipped }: Choice) => skipped || selected.length > 0 || text.trim() !== "";

/** `choice` with option `label` pressed: added or removed among several, else the one. */
export function withPick({ multiSelect }: Question, choice: Choice, label: string): Choice {
	if (multiSelect !== true) return { selected: [label], text: "", skipped: false };
	const { selected } = choice;
	return {
		...choice,
		selected: selected.includes(label) ? selected.filter((each) => each !== label) : [...selected, label],
		skipped: false,
	};
}

/** `choice` with the person's own words, which replace a single pick and join several. */
export const withText = ({ multiSelect }: Question, { selected }: Choice, text: string): Choice => ({
	selected: multiSelect === true || text.trim() === "" ? selected : [],
	text,
	skipped: false,
});

export const SKIPPED: Choice = { ...NOTHING, skipped: true };

/** The answer as it is sent: picks in the order the options stand. */
export const answerOf = ({ questions }: Asked, choices: readonly Choice[]): Answered => ({
	replies: questions.map(({ options = [] }, at) => {
		const { selected, text } = choices[at] ?? NOTHING;
		const words = text.trim();
		return {
			selected: options.map(({ label }) => label).filter((label) => selected.includes(label)),
			...(words === "" ? {} : { text: words }),
		};
	}),
});

export function useDraft(request: RequestId, { questions }: Asked) {
	const [draft, setDraft] = usePageSlot(Drafts, request);
	return useMemo(() => {
		const choices = questions.map((_, at) => draft.choices[at] ?? NOTHING);
		const at = Math.min(draft.at, questions.length - 1);
		return {
			at,
			folded: draft.folded,
			choices,
			choice: choices[at]!,
			go: (to: number) => setDraft((now) => ({ ...now, at: to })),
			fold: (folded: boolean) => setDraft((now) => ({ ...now, folded })),
			/** Keeps `choice` for the question shown and, with `to`, shows another; answers every choice as it is now. */
			keep: (choice: Choice, to = at) => {
				const next = choices.with(at, choice);
				setDraft((now) => ({ ...now, at: to, choices: next }));
				return next;
			},
		};
	}, [draft, questions, setDraft]);
}

/** The next question without an answer after `at`, around from the start; `undefined`: every one has its answer. */
export function nextOpen(choices: readonly Choice[], at: number): number | undefined {
	for (let step = 1; step <= choices.length; step++) {
		const to = (at + step) % choices.length;
		if (!isAnswered(choices[to]!)) return to;
	}
	return undefined;
}

/** Whether a card above a message box asks request `part` now, so the transcript's need not. */
export const ShownInDock = plugin("gdezan.questions").pageSlot<boolean>("docked", { initial: false });
