// From T3 Code's `markdownText` (packages/client-runtime/src/state/subagentDisplay.ts, MIT).

/** Markdown as the text it stands for, lines kept. */
export function plainText(markdown: string): string {
	if (!/[[#*`_-]/.test(markdown)) return markdown;
	return (
		markdown
			// Brackets that are no link are matched and kept whole: retrying from each `[` is quadratic.
			.replace(
				/!?\[([^\]]+)(?:$|\](\((?:\\.|[^\\()]|\((?:\\.|[^\\()])*\))*\))?)/g,
				(match, label: string, destination?: string) => (destination === undefined ? match : label),
			)
			.replace(/^[ \t]*[-*][ \t]+/gm, "")
			.replace(/^[ \t]{0,3}#{1,6}[ \t]+(?=\S)/gm, "")
			// Odd parts are code spans, where `*` and `_` are literal.
			.split(/(`[^`\n]+`)/)
			.map((part, index) =>
				index % 2 === 1
					? part.slice(1, -1)
					: part
							.replace(/`/g, "")
							// Delimiters must hug words, which leaves globs, products and snake_case alone.
							.replace(/(?<![\w*\\/])(\*{2,3})(?=[^\s*/])([^\n]+?)(?<=[^\s*/])\1(?![\w*/])/g, "$2")
							.replace(/(?<![\w*\\/])([*_])(?=[\p{L}\p{N}"'(])([^*_\n]+?)(?<=[^\s*_/])\1(?![\w*/])/gu, "$2"),
			)
			.join("")
	);
}
