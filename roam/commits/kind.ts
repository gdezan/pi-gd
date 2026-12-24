// A title in the form of Conventional Commits: `type(scope)!: what it does`.
const FORM = /^([a-z]+)(\([^()\n]+\))?(!)?:(?= )/;

export type Kind = {
	readonly type: string;
	readonly breaking: boolean;
	/** All before the colon. */
	readonly prefix: string;
};

/** What `title` says it is; `undefined` when it has another form, as a repository's own rules may want. */
export function kindOf(title: string): Kind | undefined {
	const [, type, scope = "", breaking = ""] = FORM.exec(title) ?? [];
	return type === undefined ? undefined : { type, breaking: breaking !== "", prefix: type + scope + breaking };
}

/** The types from what matters most to whoever uses the code. */
const WEIGHT = ["feat", "fix", "perf", "revert", "refactor", "build", "docs", "test", "ci", "style", "chore"];

/** One prefix for several titles; `undefined` unless each has one. */
export function prefixFor(titles: readonly string[]): string | undefined {
	const kinds = titles.map(kindOf);
	if (kinds.length === 0 || kinds.some((kind) => kind === undefined)) return undefined;
	const type = WEIGHT.find((each) => kinds.some((kind) => kind!.type === each)) ?? kinds[0]!.type;
	return `${type}${kinds.some((kind) => kind!.breaking) ? "!" : ""}: `;
}
