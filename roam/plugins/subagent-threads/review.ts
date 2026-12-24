// A review in the form orchestrate's reviewers answer in: a verdict, then one paragraph for each finding. Any other
// answer is no review, and what a review says beside its findings stays as `rest`.
import { plainText } from "./plain-text.ts";

export const LEVELS = ["blocker", "should", "nit"] as const;
export type Level = (typeof LEVELS)[number];

export type Finding = {
	readonly level: Level;
	readonly file: string | undefined;
	readonly line: number | undefined;
	/** Its first sentence, plain. */
	readonly claim: string;
	/** The rest of it, as Markdown. */
	readonly why: string;
	readonly fix: string;
};
export type Verdict = { readonly approved: boolean } & Readonly<Record<Level, number>>;
export type Review = { readonly verdict: Verdict; readonly findings: readonly Finding[]; readonly rest: string };

const VERDICT = /^\W*VERDICT\W+(APPROVE|CHANGES)\b(.*)$/i;
const FINDING = /^[\s>*_-]*[A-Z]*\d+[*_:.]*\s*[*_]*\[(blocker|should|nit)\][*_:]*\s*(.*)$/i;
const FILE = /^[*_]*`?((?:[\w@.()[\]-]+[\\/])*[\w@.()[\]-]+\.\w+)(?::(\d+)[\d:,–-]*)?`?[*_]*[:,]?\s+/;
const FIX = /\s*[*_]*\bFix:[*_]*\s*/i;

export function reviewIn(answer: string): Review | undefined {
	const [first = "", ...lines] = answer.trim().split(/\r?\n/);
	const said = VERDICT.exec(first);
	if (said === null) return undefined;
	const findings: { level: Level; text: string }[] = [];
	const rest: string[] = [];
	let last: { level: Level; text: string } | undefined;
	let gap = false;
	for (const line of lines) {
		const start = FINDING.exec(line);
		if (start !== null) {
			last = { level: start[1]!.toLowerCase() as Level, text: start[2]! };
			findings.push(last);
			gap = false;
		} else if (line.trim() === "") {
			gap = true;
			if (last === undefined) rest.push(line);
		} else {
			// A finding is one paragraph, but for what is set under it.
			if (gap && !/^\s/.test(line) && line.search(FIX) !== 0) last = undefined;
			if (last === undefined) rest.push(line);
			else last.text += `${gap ? "\n\n" : "\n"}${line.trim()}`;
			gap = false;
		}
	}
	const count = (level: Level) => {
		const told = new RegExp(`(\\d+)\\s+${level}`, "i").exec(said[2]!)?.[1];
		return told === undefined ? findings.filter((each) => each.level === level).length : Number(told);
	};
	return {
		verdict: {
			approved: said[1]!.toUpperCase() === "APPROVE",
			blocker: count("blocker"),
			should: count("should"),
			nit: count("nit"),
		},
		findings: findings.map(({ level, text }) => ({ level, ...partsOf(text) })),
		rest: rest.join("\n").trim(),
	};
}

function partsOf(text: string): Omit<Finding, "level"> {
	const file = FILE.exec(text);
	const said = file === null ? text : text.slice(file[0].length);
	const at = said.search(FIX);
	const what = at < 0 ? said : said.slice(0, at);
	const end = /[.!?](?=\s+["'`(\p{Lu}])/u.exec(what);
	const cut = end === null ? what.length : end.index + 1;
	return {
		file: file?.[1],
		line: file?.[2] === undefined ? undefined : Number(file[2]),
		claim: plainText(what.slice(0, cut)).replace(/\s+/g, " ").trim(),
		why: what.slice(cut).trim(),
		fix: at < 0 ? "" : said.slice(at).replace(FIX, "").trim(),
	};
}
