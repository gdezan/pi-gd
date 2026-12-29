// Checks that every plugin stylesheet stays on gd-ui's 4-unit spacing scale and that sibling plugins provide Elanor
// fallbacks behind --gd-* spacing tokens (plugins/gd-ui/docs/look.md).
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

const PLUGINS = join(import.meta.dirname, "plugins");
const SPACING_PROP =
	/^(?:(?:row-|column-)?gap|padding(?:-(?:inline|block)(?:-(?:start|end))?|-(?:top|right|bottom|left))?|margin(?:-(?:inline|block)(?:-(?:start|end))?|-(?:top|right|bottom|left))?)$/;
const SCALE = new Map([1, 2, 3, 4, 6, 8, 12].map((step) => [`--gd-space-${step}`, `${step / 4}rem`]));
const LENGTH = /(?<![.\w-])(-?\d*\.?\d+)(px|rem|em)\b/g;
const GD_SPACE_VAR = /var\(\s*(--gd-(?:space|gap|pad)-[a-z0-9-]+)\s*(?:,\s*([^)]+(?:\([^)]*\)[^)]*)*))?\)/g;

const cssFiles = (dir) =>
	readdirSync(dir).flatMap((entry) => {
		const full = join(dir, entry);
		if (statSync(full).isDirectory()) return entry === "test" ? [] : cssFiles(full);
		return entry.endsWith(".css") ? [full] : [];
	});

const stripComments = (source) =>
	source.replace(/\/\*[\s\S]*?\*\//g, (comment) =>
		comment.includes("spacing-clearance") ? comment : comment.replace(/[^\n]/g, " "),
	);

const lineOf = (text, offset) => text.slice(0, offset).split("\n").length;

const issues = [];
for (const file of cssFiles(PLUGINS).sort()) {
	const rel = relative(import.meta.dirname, file);
	const plugin = rel.split(sep)[1];
	const raw = readFileSync(file, "utf8");
	const clean = stripComments(raw);
	const lines = raw.split("\n");

	// gd-ui uses tokens even for overlay clearances. Other plugins still allow large clearances and hairlines.
	const strict = plugin === "gd-ui";
	const declarations = strict ? /([a-z0-9-]+)\s*:\s*([^;{}]+);/gi : /(?:^|[;{}])\s*([a-z-]+)\s*:\s*([^;{}]+);/gi;
	for (const match of clean.matchAll(declarations)) {
		const prop = match[1].toLowerCase();
		if (strict && prop.startsWith("--gd-space-") && SCALE.get(prop) !== match[2].trim()) {
			issues.push(`${rel}:${lineOf(clean, match.index)}: ${prop} must follow the 4/8/12/16/24/32/48 scale`);
		}
		if (!SPACING_PROP.test(prop)) continue;
		const line = lineOf(clean, match.index + match[0].indexOf(prop));
		const near = `${lines[line - 2] ?? ""}\n${lines[line - 1] ?? ""}`;
		if (!strict && near.includes("spacing-clearance")) continue;
		for (const length of match[2].matchAll(LENGTH)) {
			const n = Math.abs(Number(length[1]));
			if (strict ? n > 0 : length[2] === "px" && n > 1 && n < 28) {
				issues.push(`${rel}:${line}: raw ${length[0]} in ${prop}; use a --gd-space/--gd-gap/--gd-pad token`);
			}
		}
	}

	for (const match of clean.matchAll(GD_SPACE_VAR)) {
		const [, token, fallback = ""] = match;
		if (strict) {
			if (token.startsWith("--gd-space-") && !SCALE.has(token))
				issues.push(`${rel}:${lineOf(clean, match.index)}: unknown spacing step ${token}`);
			continue;
		}
		const trimmed = fallback.trim();
		if (token === "--gd-space-16" && trimmed === "4rem") continue;
		if (!trimmed.startsWith("var(--semantic-dimension-space-")) {
			const line = lineOf(clean, match.index);
			issues.push(
				`${rel}:${line}: ${token} needs an Elanor var(--semantic-dimension-space-...) fallback (got ${trimmed || "none"})`,
			);
		}
	}
}

if (issues.length > 0) {
	console.error(issues.join("\n"));
	process.exit(1);
}
