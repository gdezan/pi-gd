// The picker's list: models grouped by model provider, or ranked while searching. The ranking is Pi Roam's own
// (its `plugins/providers/model-list.ts`, 1.11.0), which it doesn't export, so a search finds the same models.

import type { ModelInfo, ProviderId, ProviderRows } from "@earendil-works/pi-roam/v1/providers";

/** One provider's one model: two providers may offer one model id, and a provider id holds no line break. */
export const modelKey = (provider: string, model: string): string => `${provider}\n${model}`;

/** A model the picker lists: its provider's name as people know it, and its folded name and id. */
export type ListedModel = {
	readonly key: string;
	readonly provider: ProviderId;
	readonly providerLabel: string;
	readonly info: ModelInfo;
	readonly nameText: string;
	readonly idText: string;
};

/**
 * One model provider's models as the picker lists them, by name, headed by its name as people know it
 * (`providerLabel`), with its names' folded words (its own and its pi-ai provider's).
 */
export type ModelGroup = {
	readonly provider: ProviderId;
	readonly providerLabel: string;
	readonly accountText: string;
	readonly providerText: string;
	readonly models: readonly ListedModel[];
};

/** The providers of `rows` that offer a model: the one in use first, then nearest first (`rows` come nearest last). */
export function groupedModels(rows: readonly ProviderRows[], current: ProviderId | undefined): readonly ModelGroup[] {
	const groups = rows
		.filter((row) => row.models.length > 0)
		.map((row): ModelGroup => {
			const { provider, name: providerLabel } = row;
			const models = row.models
				.slice()
				.sort(byName)
				.map(
					(info): ListedModel => ({
						key: modelKey(provider, info.model),
						provider,
						providerLabel,
						info,
						nameText: folded(info.name),
						idText: folded(info.model),
					}),
				);
			return {
				provider,
				providerLabel,
				accountText: folded(providerLabel),
				providerText: folded(row.providerName),
				models,
			};
		})
		.reverse();
	return [
		...groups.filter((group) => group.provider === current),
		...groups.filter((group) => group.provider !== current),
	];
}

/** The groups' models among `keys`; every group when none of them is offered here. */
export function favoriteGroups(groups: readonly ModelGroup[], keys: ReadonlySet<string>): readonly ModelGroup[] {
	const favorites = groups
		.map((group) => ({ ...group, models: group.models.filter(({ key }) => keys.has(key)) }))
		.filter((group) => group.models.length > 0);
	return favorites.length === 0 ? groups : favorites;
}

/** By name, the model's id breaking ties. */
function byName(a: ModelInfo, b: ModelInfo): number {
	return a.name.localeCompare(b.name) || a.model.localeCompare(b.model);
}

/** Fold accents as the server does and treat separators alike: "GPT-5.2" and "GPT 5-2" become "gpt 5 2". */
function folded(text: string): string {
	return (
		text
			.normalize("NFKD")
			.replace(/\p{M}/gu, "")
			.toLowerCase()
			.match(/[\p{L}\p{N}]+/gu) ?? []
	).join(" ");
}

/**
 * The picker's ranked results, or undefined for the grouped list. Each term must match in one field: a match
 * starting in a provider and finishing in a model could find "opus" in "OpenRouter" and "Claude Sonnet".
 * Spaces and slashes separate terms, not dots: the two digits in "5.5" cannot both match the 5 in "4.5".
 */
export function rankedModels(groups: readonly ModelGroup[], query: string): readonly ListedModel[] | undefined {
	const words = query
		.split(/[\s/]+/)
		.map(folded)
		.filter(Boolean);
	if (words.length === 0) return undefined;
	const phrase = words.join(" ");
	const terms = words.map(searchTerm);
	const found: { model: ListedModel; rank: number; score: number }[] = [];
	for (const group of groups) {
		const provider = terms.map(({ word }) => {
			const account = scoreOf(word, group.accountText);
			return group.accountText === group.providerText
				? account
				: Math.min(account, scoreOf(word, group.providerText));
		});
		// A named provider competes with a proxy whose displayed model name starts with that provider.
		const named = words.includes(group.accountText) || words.includes(group.providerText);
		for (const model of group.models) {
			let score = 0;
			for (let i = 0; i < terms.length; i++) {
				const { word, swapped } = terms[i]!;
				let best = Math.min(provider[i]!, scoreOf(word, model.nameText), scoreOf(word, model.idText));
				if (best === Infinity && swapped !== undefined)
					best = 5 + Math.min(scoreOf(swapped, model.nameText), scoreOf(swapped, model.idText));
				score += best;
				if (score === Infinity) break;
			}
			if (score === Infinity) continue;
			const rank = model.nameText.startsWith(phrase) || named ? 0 : 1;
			found.push({ model, rank, score });
		}
	}
	// The stable sort keeps provider order, then model name, for ties.
	found.sort((a, b) => a.rank - b.rank || a.score - b.score);
	return found.map(({ model }) => model);
}

type SearchWord = { readonly text: string; readonly stem?: string };

/** The version may come first in the model id: "codex52" for "gpt-5.2-codex", or the reverse. */
function searchTerm(text: string): { word: SearchWord; swapped?: SearchWord } {
	const forward = /^([a-z]+)([0-9]+)$/.exec(text);
	const parts = forward ?? /^([0-9]+)([a-z]+)$/.exec(text);
	if (!parts) return { word: { text } };
	const swapped = parts[2]! + parts[1]!;
	return forward
		? { word: { text, stem: parts[1]! }, swapped: { text: swapped } }
		: { word: { text }, swapped: { text: swapped, stem: parts[2]! } };
}

/**
 * Adapted from packages/tui/src/fuzzy.ts (lower is better). Start at a literal match when possible: a namespace
 * early in an id can draw letters away from the actual model name. Prefer a word start to an embedded match.
 */
function scoreOf({ text: word, stem }: SearchWord, text: string): number {
	if (word.length > text.length) return Infinity;
	const literal = text.indexOf(word);
	if (literal === -1) {
		// For "opus46", try the whole "opus" as well as a greedy match starting at "op" in "Anthropic".
		const greedy = scoreFrom(word, text, 0);
		if (stem === undefined || greedy === Infinity) return greedy;
		const start = text.indexOf(stem);
		return start > 0 ? Math.min(greedy, scoreFrom(word, text, start)) : greedy;
	}
	let from = literal;
	if (literal > 0 && text[literal - 1] !== " ") {
		const boundary = text.indexOf(` ${word}`, literal);
		if (boundary !== -1) from = boundary + 1;
	}
	// A literal like "3b" should outrank the same characters scattered over "5.3:batch".
	return scoreFrom(word, text, from, text === word ? -100 : -20);
}

function scoreFrom(word: string, text: string, from: number, score = 0): number {
	let previous = -1;
	let consecutive = 0;
	for (const char of word) {
		const at = text.indexOf(char, from);
		if (at === -1) return Infinity;
		if (at === previous + 1) {
			consecutive++;
			score -= consecutive * 5;
		} else {
			consecutive = 0;
			if (previous >= 0) score += (at - previous - 1) * 2;
		}
		if (at === 0 || text[at - 1] === " ") score -= 10;
		score += at * 0.1;
		from = at + char.length;
		previous = from - 1;
	}
	return score;
}
