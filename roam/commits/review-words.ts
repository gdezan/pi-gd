// The words a review commits with: the person's, else the model's. With whole commits left out, the message for one
// commit and the pull request's text are put together from the pieces of those that stay, so neither tells of the rest.
import { prefixFor } from "./kind.ts";
import type { Review, Words } from "./page-state.ts";
import { branchName, kept } from "./plan.ts";

const NONE: Words = { title: "", body: "" };
const LIST = new Intl.ListFormat("en-GB");

export function wordsOf({ draft, split, off, one, pull }: Review): {
	readonly one: Words;
	readonly pull: Words;
	readonly branch: string;
} {
	const here = kept(split, off);
	const written = { one: draft?.one ?? NONE, pull: draft?.pull ?? NONE };
	const drafted = here.length === 0 || here.length === split.length ? written : wordsFor(here);
	const words = { ...drafted.pull, ...pull };
	return {
		one: { title: drafted.one.title, body: drafted.one.body, ...one },
		pull: words,
		branch: drafted === written ? (draft?.branch ?? branchName(words.title)) : branchFor(here),
	};
}

function wordsFor(commits: ReturnType<typeof kept<Review["split"][number]>>): {
	readonly one: Words;
	readonly pull: Words;
} {
	const [first] = commits;
	const body = commits.map(({ line }) => `- ${line}`).join("\n");
	if (commits.length === 1 && first !== undefined) return { one: first, pull: { title: first.title, body } };
	const names = LIST.format(commits.map(({ name }) => name));
	const prefix = prefixFor(commits.map(({ title }) => title));
	const title = prefix === undefined ? names.charAt(0).toUpperCase() + names.slice(1) : prefix + names;
	return { one: { title, body: "" }, pull: { title, body } };
}

const BRANCH_MAX = 32;

/** A branch named after as many of `commits` as stays short. */
function branchFor(commits: readonly { readonly name: string }[]): string {
	return commits
		.map(({ name }) => branchName(name))
		.reduce((so, next) => (so.length + next.length < BRANCH_MAX ? `${so}-${next}` : so));
}
