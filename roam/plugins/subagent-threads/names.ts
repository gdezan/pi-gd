/** Who a checkpoint's message is from: the agent alone reads it, so the transcript leaves it out. */
export const CHECK_NAME = "Subagent checkpoint";

/** What a subagent may be, as orchestration begins its names: `review-csv-export-1`. */
const TYPES: ReadonlySet<string> = new Set([
	"read",
	"review",
	"specialist",
	"designer",
	"researcher",
	"worker",
	"reviewer",
]);

/** `csv-writer` as words. */
export function wordsOf(name: string): string {
	const words = name.replace(/[-_]+/g, " ").trim();
	return words.charAt(0).toUpperCase() + words.slice(1);
}

/** A name with its type apart; most subagents have none. */
export function typedName(name: string): { readonly type: string | undefined; readonly words: string } {
	const at = name.indexOf("-");
	const type = name.slice(0, Math.max(at, 0));
	const words = wordsOf(name.slice(at + 1));
	return TYPES.has(type) && words !== "" ? { type: wordsOf(type), words } : { type: undefined, words: wordsOf(name) };
}
