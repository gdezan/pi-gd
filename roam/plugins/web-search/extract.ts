// A page's HTML as Markdown of its main content. No dependency: a tolerant parser and one walk over its tree.

type Element = {
	readonly tag: string;
	readonly attrs: Readonly<Record<string, string>>;
	readonly children: Node[];
};
type Node = Element | string;

const words = (list: string): ReadonlySet<string> => new Set(list.split(" "));

const VOID = words("area base br col embed hr img input link meta param source track wbr");
const RAW_TEXT = words("script style textarea title noscript iframe xmp");
const BLOCK = words(
	"address article aside blockquote body caption center dd details dialog div dl dt fieldset figcaption figure footer " +
		"form h1 h2 h3 h4 h5 h6 header hr html li main menu nav ol p pre section summary table tbody td tfoot th thead tr ul",
);
const NOISE = words(
	"script style noscript template svg iframe nav footer aside button select input textarea canvas dialog head link meta",
);
const NOISE_ROLES = words("navigation banner contentinfo search dialog complementary");
const NOISE_NAMES =
	/cookie|consent|gdpr|banner|popup|newsletter|subscribe|breadcrumb|sidebar|skip-?link|dropdown|share-|social|editsection/i;
/** An element an opening tag ends when it is still open, and the elements that stop the search for it. */
const SELF_CLOSING: Readonly<Record<string, readonly [ReadonlySet<string>, ReadonlySet<string>]>> = {
	li: [words("li"), words("ul ol menu")],
	dt: [words("dt dd"), words("dl")],
	dd: [words("dt dd"), words("dl")],
	tr: [words("tr"), words("table")],
	td: [words("td th"), words("tr table")],
	th: [words("td th"), words("tr table")],
	option: [words("option"), words("select")],
};
const PARAGRAPH = words("p");
/** A block inside these does not end a paragraph outside them. */
const PARAGRAPH_SCOPE = words("button td th li div article section");
/** Keeps the walks' recursion far from the stack's end on pages of unclosed tags. */
const MAX_DEPTH = 400;

// The names of U+00A0 to U+00FF, in order.
const LATIN1 = (
	"nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro " +
	"para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil " +
	"Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave " +
	"Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml " +
	"igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute " +
	"thorn yuml"
).split(" ");

const ENTITIES: Readonly<Record<string, string>> = {
	...Object.fromEntries(LATIN1.map((name, index) => [name, String.fromCharCode(160 + index)])),
	amp: "&",
	lt: "<",
	gt: ">",
	quot: '"',
	apos: "'",
	shy: "",
	mdash: "—",
	ndash: "–",
	hellip: "…",
	lsquo: "‘",
	rsquo: "’",
	ldquo: "“",
	rdquo: "”",
	sbquo: "‚",
	bdquo: "„",
	lsaquo: "‹",
	rsaquo: "›",
	bull: "•",
	dagger: "†",
	Dagger: "‡",
	euro: "€",
	trade: "™",
	larr: "←",
	uarr: "↑",
	rarr: "→",
	darr: "↓",
	harr: "↔",
	rArr: "⇒",
	lArr: "⇐",
	le: "≤",
	ge: "≥",
	ne: "≠",
	asymp: "≈",
	infin: "∞",
	minus: "−",
	prime: "′",
	Prime: "″",
	ensp: " ",
	emsp: " ",
	thinsp: " ",
	zwnj: "",
	zwj: "",
};

export function decodeEntities(text: string): string {
	return text.replace(/&(#[xX][0-9a-fA-F]+|#\d+|[a-zA-Z][a-zA-Z0-9]*);/g, (whole, name: string) => {
		if (name[0] !== "#") return Object.hasOwn(ENTITIES, name) ? ENTITIES[name]! : whole;
		const code = /x/i.test(name) ? Number.parseInt(name.slice(2), 16) : Number.parseInt(name.slice(1), 10);
		return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "\ufffd";
	});
}

/** The attributes of the tag whose name ends at `from`, and where the tag ends. Linear whatever the quotes. */
function readAttributes(html: string, from: number): { attrs: Record<string, string>; end: number } {
	const attrs: Record<string, string> = {};
	const name = /[\s/]*([^\s/>=][^\s/>=]*)?\s*/y;
	const value = /=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]*))/y;
	let at = from;
	while (at < html.length) {
		name.lastIndex = at;
		const found = name.exec(html)!;
		at = name.lastIndex;
		if (html[at] === ">") return { attrs, end: at + 1 };
		const key = found[1]?.toLowerCase();
		value.lastIndex = at;
		const given = value.exec(html);
		if (given) {
			at = value.lastIndex;
			if (key) attrs[key] ??= decodeEntities(given[1] ?? given[2] ?? given[3] ?? "");
		} else if (key) attrs[key] ??= "";
		else at++;
	}
	return { attrs, end: html.length };
}

function parse(html: string): Element {
	const root: Element = { tag: "#root", attrs: {}, children: [] };
	const open: Element[] = [root];
	const top = () => open[open.length - 1]!;
	const text = (raw: string) => {
		if (raw !== "") top().children.push(decodeEntities(raw));
	};
	const closeFrom = (tags: ReadonlySet<string>, stops: ReadonlySet<string>) => {
		for (let index = open.length - 1; index > 0; index--) {
			const { tag } = open[index]!;
			if (tags.has(tag)) {
				open.length = index;
				return;
			}
			if (stops.has(tag)) return;
		}
	};
	const markup = /<(?:(!--)|([!?])|(\/?)([a-zA-Z][^\s/>]*))/g;
	let at = 0;
	for (let found = markup.exec(html); found; found = markup.exec(html)) {
		text(html.slice(at, found.index));
		const [, comment, declaration, slash, rawName] = found;
		if (comment || declaration) {
			const until = comment ? "-->" : ">";
			const end = html.indexOf(until, markup.lastIndex);
			at = markup.lastIndex = end < 0 ? html.length : end + until.length;
			continue;
		}
		const tag = rawName!.toLowerCase();
		const { attrs, end } = readAttributes(html, markup.lastIndex);
		at = markup.lastIndex = end;
		if (slash) {
			const index = open.findLastIndex((element) => element.tag === tag);
			if (index > 0) open.length = index;
			continue;
		}
		const ends = SELF_CLOSING[tag];
		if (ends) closeFrom(...ends);
		if (BLOCK.has(tag)) closeFrom(PARAGRAPH, PARAGRAPH_SCOPE);
		const element: Element = { tag, attrs, children: [] };
		top().children.push(element);
		if (RAW_TEXT.has(tag)) {
			const close = new RegExp(`</${tag}(?=[\\s/>])`, "gi");
			close.lastIndex = at;
			const closing = close.exec(html);
			const inner = html.slice(at, closing?.index ?? html.length);
			if (tag === "title" || tag === "textarea") element.children.push(decodeEntities(inner));
			const gt = closing ? html.indexOf(">", closing.index) : -1;
			at = markup.lastIndex = gt < 0 ? html.length : gt + 1;
		} else if (!VOID.has(tag) && open.length < MAX_DEPTH) open.push(element);
	}
	text(html.slice(at));
	return root;
}

/** Every element under `node`, in document order. */
function elements(node: Element, found: Element[] = []): Element[] {
	for (const child of node.children) {
		if (typeof child === "string") continue;
		found.push(child);
		elements(child, found);
	}
	return found;
}

function textOf(node: Node): string {
	if (typeof node === "string") return node;
	if (node.tag === "br") return "\n";
	return node.children.map(textOf).join("");
}

const meaningfulLength = (node: Node) => textOf(node).replace(/\s+/g, " ").trim().length;

const holdsContent = (node: Element) =>
	elements(node).some(({ tag, attrs }) => tag === "main" || tag === "article" || attrs.role === "main");

function isNoise(node: Element): boolean {
	const { tag, attrs } = node;
	if (NOISE.has(tag)) return true;
	if (tag === "html" || tag === "body" || tag === "main" || tag === "article") return false;
	if (tag === "header") return !elements(node).some((child) => child.tag === "h1");
	if ("hidden" in attrs || /display\s*:\s*none/i.test(attrs.style ?? "")) return true;
	if (attrs["aria-hidden"] === "true" || NOISE_ROLES.has(attrs.role ?? "")) return !holdsContent(node);
	// Some sites wrap the whole page in a form.
	if (tag === "form") return meaningfulLength(node) < 1500 && !holdsContent(node);
	return (
		NOISE_NAMES.test(`${attrs.class ?? ""} ${attrs.id ?? ""}`) && meaningfulLength(node) < 1500 && !holdsContent(node)
	);
}

function prune(node: Element): Element {
	const children: Node[] = [];
	for (const child of node.children) {
		if (typeof child === "string") children.push(child);
		else if (!isNoise(child)) children.push(prune(child));
	}
	return { tag: node.tag, attrs: node.attrs, children };
}

function mainContent(root: Element): Element {
	const all = elements(root);
	const enough = (node: Element | undefined) => node !== undefined && meaningfulLength(node) >= 200;
	const main = all.find((node) => node.tag === "main" || node.attrs.role === "main");
	if (enough(main)) return main!;
	const articles = all.filter((node) => node.tag === "article");
	const lengths = articles.map(meaningfulLength);
	const longest = Math.max(0, ...lengths);
	// A list of many articles has no one article to prefer.
	if (longest >= 200 && longest * 2 >= lengths.reduce((sum, length) => sum + length, 0))
		return articles[lengths.indexOf(longest)]!;
	return readableContent(all.find((node) => node.tag === "body") ?? root);
}

const UNLIKELY_NAMES = /sidebar|nav|menu|footer|comment|cookie|banner|modal|promo|related|share/i;
const LIKELY_NAMES = /article|content|post|entry|story|main|body|text/i;

/**
 * The block of an unmarked page that holds its text, scored as Readability does: each paragraph scores for the block
 * around it and, by half, for the one around that; links and names like "sidebar" count against a block.
 */
function readableContent(body: Element): Element {
	const parents = new Map<Element, Element>();
	const sizes = new Map<Element, { text: number; linked: number }>();
	const scores = new Map<Element, number>();
	const measure = (node: Element) => {
		let text = 0;
		let linked = 0;
		for (const child of node.children) {
			if (typeof child === "string") text += collapse(child).trim().length;
			else {
				parents.set(child, node);
				const size = measure(child);
				text += size.text;
				linked += size.linked;
			}
		}
		const size = { text, linked: node.tag === "a" ? text : linked };
		sizes.set(node, size);
		return size;
	};
	measure(body);
	const linkShare = (node: Element) => sizes.get(node)!.linked / Math.max(1, sizes.get(node)!.text);
	const add = (node: Element | undefined, points: number) => {
		if (node) scores.set(node, (scores.get(node) ?? 0) + points);
	};
	for (const node of elements(body)) {
		const paragraph =
			node.tag === "p" ||
			node.tag === "pre" ||
			node.tag === "td" ||
			// Text written straight into a block, with no <p>.
			((node.tag === "div" || node.tag === "section") &&
				!node.children.some((child) => typeof child !== "string" && isBlock(child)));
		const length = sizes.get(node)!.text;
		if (!paragraph || length < 25) continue;
		const points = 1 + (textOf(node).split(/[,，]/).length - 1) + Math.min(Math.floor(length / 100), 3);
		const parent = parents.get(node);
		add(parent, points);
		add(parent && parents.get(parent), points / 2);
	}
	const rank = (node: Element) => {
		const names = `${node.attrs.class ?? ""} ${node.attrs.id ?? ""}`;
		const weight = (LIKELY_NAMES.test(names) ? 25 : 0) - (UNLIKELY_NAMES.test(names) ? 25 : 0);
		return ((scores.get(node) ?? 0) + weight) * (1 - linkShare(node));
	};
	let best: Element | undefined;
	for (const node of scores.keys()) if (best === undefined || rank(node) > rank(best)) best = node;
	if (best === undefined || best === body || sizes.get(best)!.text < 200) return body;
	// A text split over neighbouring blocks: those that score too come along, with their headings.
	const threshold = Math.max(10, rank(best) * 0.2);
	const kept = (parents.get(best)?.children ?? [best]).filter(
		(node): node is Element =>
			typeof node !== "string" &&
			(node === best ||
				/^h[1-6]$/.test(node.tag) ||
				(scores.has(node) && rank(node) >= threshold) ||
				(node.tag === "p" && sizes.get(node)!.text > 80 && linkShare(node) < 0.25)),
	);
	return { tag: "div", attrs: {}, children: kept };
}

function resolveLink(href: string | undefined, base: string): string | undefined {
	if (!href || href.startsWith("#")) return undefined;
	const url = URL.parse(href.trim(), base);
	if (!url || !/^(https?|mailto):$/.test(url.protocol)) return undefined;
	return url.href.replace(/\(/g, "%28").replace(/\)/g, "%29");
}

const collapse = (text: string) => text.replace(/\s+/g, " ");

const tidy = (inline: string) =>
	inline
		.split("\n")
		.map((line) => line.replace(/ {2,}/g, " ").trim())
		.join("\n")
		.trim();

/** `mark`s go inside the space around the text, which Markdown's emphasis needs. */
function wrapped(text: string, open: string, close = open): string {
	const inner = text.trim();
	if (inner === "") return text;
	return `${/^\s/.test(text) ? " " : ""}${open}${inner}${close}${/\s$/.test(text) ? " " : ""}`;
}

function codeSpan(text: string): string {
	const code = collapse(text);
	if (code.trim() === "") return code;
	return code.includes("`") ? wrapped(code, "`` ", " ``") : wrapped(code, "`");
}

const blockness = new WeakMap<Element, boolean>();

function isBlock(node: Element): boolean {
	let known = blockness.get(node);
	if (known === undefined) {
		known = BLOCK.has(node.tag) || node.children.some((child) => typeof child !== "string" && isBlock(child));
		blockness.set(node, known);
	}
	return known;
}

function inline(node: Node, base: string): string {
	if (typeof node === "string") return collapse(node);
	const inner = () => node.children.map((child) => inline(child, base)).join("");
	switch (node.tag) {
		case "br":
			return "\n";
		case "img":
			return collapse(node.attrs.alt ?? "");
		case "code":
		case "kbd":
		case "samp":
		case "tt":
			return codeSpan(textOf(node));
		case "strong":
		case "b":
			return wrapped(inner(), "**");
		case "em":
		case "i":
			return wrapped(inner(), "*");
		case "a": {
			const text = inner();
			// Documentation sites hang a permalink sign on every heading.
			if (/^\s*[#¶§]\s*$/.test(text)) return "";
			const href = resolveLink(node.attrs.href, base);
			return href ? wrapped(text.replace(/\n/g, " "), "[", `](${href})`) : text;
		}
		default:
			return inner();
	}
}

function codeBlock(pre: Element): string {
	const named = [pre, ...elements(pre)];
	const classes = named.map((node) => `${node.attrs.class ?? ""} ${node.attrs["data-lang"] ?? ""}`).join(" ");
	const language = /(?:^|\s)(?:language-|lang-|highlight-source-)([\w+#.-]+)/.exec(classes)?.[1] ?? "";
	const read = (node: Node): string => {
		if (typeof node === "string") return node;
		if (node.tag === "br") return "\n";
		const text = node.children.map(read).join("");
		return (node.tag === "div" || node.tag === "li") && !text.endsWith("\n") ? `${text}\n` : text;
	};
	const code = pre.children
		.map(read)
		.join("")
		.replace(/\r\n?/g, "\n")
		.replace(/^\n+|\s+$/g, "");
	if (code === "") return "";
	let fence = "```";
	while (code.includes(fence)) fence += "`";
	return `${fence}${language}\n${code}\n${fence}`;
}

const prefixed = (text: string, first: string, rest: string) =>
	text
		.split("\n")
		.map((line, index) => (index === 0 ? first + line : line === "" ? rest.trimEnd() : rest + line))
		.join("\n");

function list(node: Element, base: string): string[] {
	const out: string[] = [];
	const items: string[] = [];
	let number = Number.parseInt(node.attrs.start ?? "1", 10) || 1;
	for (const child of node.children) {
		if (typeof child === "string" && child.trim() === "") continue;
		if (typeof child !== "string" && (child.tag === "ul" || child.tag === "ol")) {
			// A list directly in a list belongs to the item before it.
			const nested = list(child, base).join("\n");
			if (nested) items.push(prefixed(nested, "  ", "  "));
			continue;
		}
		const content = blocks(typeof child !== "string" && child.tag === "li" ? child.children : [child], base);
		if (content.length === 0) continue;
		const body = content.reduce(
			(all, block) => all + (/^(\s*([-*]|\d+\.) |```)/.test(block) ? "\n" : "\n\n") + block,
		);
		const marker = node.tag === "ol" ? `${number++}. ` : "- ";
		items.push(prefixed(body, marker, " ".repeat(marker.length)));
	}
	if (items.length > 0) out.push(items.join("\n"));
	return out;
}

function table(node: Element, base: string): string[] {
	const rows: Element[][] = [];
	const captions: string[] = [];
	let layout = false;
	const collect = (parent: Element) => {
		for (const child of parent.children) {
			if (typeof child === "string") continue;
			if (child.tag === "tr") {
				const cells = child.children.filter(
					(cell): cell is Element => typeof cell !== "string" && (cell.tag === "td" || cell.tag === "th"),
				);
				layout ||= cells.some((cell) => elements(cell).some(({ tag }) => tag === "table" || tag === "pre"));
				if (cells.some((cell) => meaningfulLength(cell) > 0)) rows.push(cells);
			} else if (child.tag === "caption") captions.push(...blocks(child.children, base));
			else collect(child);
		}
	};
	collect(node);
	const width = Math.max(0, ...rows.map((row) => row.length));
	if (layout || width < 2)
		return [...captions, ...rows.flatMap((row) => row.flatMap((c) => blocks(c.children, base)))];
	const lines = rows.map((row) => {
		const cells = Array.from({ length: width }, (_, index) => {
			const cell = row[index];
			return cell ? blocks(cell.children, base).join(" ").replace(/\n+/g, " ").replace(/\|/g, "\\|") : "";
		});
		return `| ${cells.join(" | ")} |`;
	});
	lines.splice(1, 0, `|${" --- |".repeat(width)}`);
	return [...captions, lines.join("\n")];
}

function block(node: Element, base: string): string[] {
	const heading = /^h([1-6])$/.exec(node.tag);
	if (heading) {
		const text = blocks(node.children, base).join(" ").replace(/\n+/g, " ");
		return text ? [`${"#".repeat(Number(heading[1]))} ${text}`] : [];
	}
	switch (node.tag) {
		case "pre": {
			const code = codeBlock(node);
			return code ? [code] : [];
		}
		case "ul":
		case "ol":
		case "menu":
			return list(node, base);
		case "table":
			return table(node, base);
		case "blockquote": {
			const quoted = blocks(node.children, base).join("\n\n");
			return quoted ? [prefixed(quoted, "> ", "> ")] : [];
		}
		case "hr":
			return ["---"];
		case "dt": {
			const term = blocks(node.children, base).join(" ");
			return term ? [`**${term}**`] : [];
		}
		case "a": {
			// A card: a link around whole blocks.
			const content = blocks(node.children, base);
			const href = resolveLink(node.attrs.href, base);
			const first = /^(#{1,6} |)([^\n[\]]+)$/.exec(content[0] ?? "");
			if (href && first) content[0] = `${first[1]}[${first[2]}](${href})`;
			else if (href && content.length > 0) content.push(`[Link](${href})`);
			return content;
		}
		default:
			return blocks(node.children, base);
	}
}

/** The nodes as Markdown blocks: runs of inline content become paragraphs. */
function blocks(nodes: readonly Node[], base: string): string[] {
	const out: string[] = [];
	let line = "";
	const flush = () => {
		const paragraph = tidy(line);
		if (paragraph) out.push(paragraph);
		line = "";
	};
	for (const node of nodes) {
		if (typeof node !== "string" && isBlock(node)) {
			flush();
			out.push(...block(node, base));
		} else line += inline(node, base);
	}
	flush();
	return out;
}

const SHELL_SIGNS =
	/__NEXT_DATA__|window\.__INITIAL_STATE__|id=["']?(?:root|app|__nuxt)["'\s>]|enable javascript|javascript (?:is )?(?:required|disabled)|cloudflare|just a moment/i;

function mostlyScript(html: string): boolean {
	const scripts = html.match(/<script\b[\s\S]*?(?:<\/script>|$)/gi) ?? [];
	return scripts.join("").length > html.length * 0.4;
}

export function extractHtmlToMarkdown(
	html: string,
	baseUrl: string,
): { title: string; markdown: string; isThinJsShell: boolean } {
	const root = parse(html);
	const all = elements(root);
	const base = URL.parse(all.find((node) => node.tag === "base")?.attrs.href ?? "", baseUrl)?.href ?? baseUrl;
	const content = mainContent(prune(root));
	const titles = [
		all.find((node) => node.tag === "meta" && node.attrs.property === "og:title")?.attrs.content,
		...["title", "h1"].map((tag) => {
			const found = all.find((node) => node.tag === tag);
			return found && textOf(found);
		}),
	];
	const title = titles.map((candidate) => collapse(candidate ?? "").trim()).find(Boolean) ?? "";
	const markdown = block(content, base).join("\n\n");
	const scripts = all.filter((node) => node.tag === "script").length;
	const isThinJsShell = markdown.length < 220 && (SHELL_SIGNS.test(html) || scripts >= 5 || mostlyScript(html));
	return { title, markdown, isThinJsShell };
}
