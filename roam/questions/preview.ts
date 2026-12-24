// How a question's previews are laid out: small ones as tiles side by side, larger ones one at a time beside the list.
import type { Question } from "./contract.ts";

export type Layout = "list" | "tiles" | "beside";

/** The most columns a tile's text may have, by how many tiles share the row. */
const TILE_COLUMNS: Readonly<Record<number, number>> = { 2: 44, 3: 28, 4: 20 };
const TILE_LINES = 12;

export function layoutOf({ options = [] }: Question): Layout {
	const previews = options.flatMap(({ preview }) => (preview === undefined ? [] : [codeOf(preview).code]));
	if (previews.length === 0) return "list";
	const columns = TILE_COLUMNS[options.length];
	const small = (text: string) => {
		const lines = text.split("\n");
		return lines.length <= TILE_LINES && lines.every((line) => line.length <= columns!);
	};
	return columns !== undefined && previews.length === options.length && previews.every(small) ? "tiles" : "beside";
}

/** A preview's text and, when it is one fenced block, the language it names. */
export function codeOf(preview: string): { readonly code: string; readonly language: string | undefined } {
	const text = preview.replace(/\r\n?/g, "\n").replace(/^(?:[ \t]*\n)+|\s+$/g, "");
	const fence = /^\s*(`{3,}|~{3,})([\w+-]*)[^\n]*\n([\s\S]*?)\n?\s*\1$/.exec(text);
	return fence === null
		? { code: text, language: undefined }
		: { code: fence[3]!, language: fence[2] === "" ? undefined : fence[2] };
}
