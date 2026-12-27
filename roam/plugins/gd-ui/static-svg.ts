import { isUtf8 } from "node:buffer";

const names = (list: string) => new Set(list.trim().split(/\s+/));
const elements = names(`
 svg g title desc defs symbol use path circle ellipse line polyline polygon rect
 linearGradient radialGradient stop clipPath mask pattern text tspan
`);
const attributes = names(`
 id class version role aria-label aria-hidden aria-labelledby focusable viewBox preserveAspectRatio
 x y dx dy width height d points pathLength rx ry r cx cy x1 x2 y1 y2 fx fy fr transform
 gradientTransform gradientUnits spreadMethod offset clipPathUnits maskUnits maskContentUnits
 patternUnits patternContentUnits patternTransform
`);
const paint = names(`
 fill fill-rule fill-opacity stroke stroke-width stroke-opacity stroke-dasharray stroke-dashoffset stroke-linecap
 stroke-linejoin stroke-miterlimit opacity color stop-color stop-opacity clip-path clip-rule mask mask-type
 vector-effect shape-rendering display visibility font-family font-weight font-size text-anchor letter-spacing
`);

function allowed(name: string, value: string) {
	if (name === "xmlns") return value === "http://www.w3.org/2000/svg";
	if (name === "xmlns:xlink") return value === "http://www.w3.org/1999/xlink";
	if (name === "href" || name === "xlink:href") return /^#[\w.-]+$/.test(value);
	if (paint.has(name) && /^url\(#[\w.-]+\)$/.test(value)) return true;
	if (/[\\&@/]|url\s*\(/i.test(value)) return false;
	if (name === "style")
		return value.split(";").every((declaration) => {
			if (!declaration.trim()) return true;
			const [property, setting, ...extra] = declaration.split(":");
			return (
				paint.has(property!.trim()) && !!setting?.trim() && extra.length === 0 && /^[\w\s.,%#()+-]+$/.test(setting)
			);
		});
	return attributes.has(name) || (paint.has(name) && /^[\w\s.,%#()+-]+$/.test(value));
}

// Accept a single UTF-8 SVG tree, not general XML. Sticky tokens must consume every byte of markup;
// no DTD, processing instructions, entity expansion, arbitrary namespaces or CSS stylesheets.
export function staticSvg(bytes: Buffer): boolean {
	if (!isUtf8(bytes)) return false;
	const source = bytes.toString("utf8").replace(/^\uFEFF/, "");
	if (/[^\t\n\r\x20-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/u.test(source)) return false;
	const declaration =
		/^<\?xml\s+version=(["'])1\.0\1(?:\s+encoding=(["'])UTF-8\2)?(?:\s+standalone=(["'])(?:yes|no)\3)?\s*\?>/i;
	const tag = /<(\/?)([a-zA-Z]+)/y;
	const attribute = /[ \n\r\t]+([\w:-]+)[ \n\r\t]*=[ \n\r\t]*(?:"([^"<]*)"|'([^'<]*)')/y;
	const end = /[ \n\r\t]*(\/?)>/y;
	const stack: string[] = [];
	let root = false;
	let xlink = false;
	let at = declaration.exec(source)?.[0].length ?? 0;
	while (at < source.length) {
		if (source[at] !== "<") {
			const next = source.indexOf("<", at);
			const text = source.slice(at, next < 0 ? source.length : next);
			if (stack.length === 0 ? text.trim() !== "" : /]]>|&(?!(?:amp|lt|gt|quot|apos);)/.test(text)) return false;
			at += text.length;
			continue;
		}
		if (source.startsWith("<!--", at)) {
			const close = source.indexOf("--", at + 4);
			if (close < 0 || source[close + 2] !== ">") return false;
			at = close + 3;
			continue;
		}
		tag.lastIndex = at;
		const token = tag.exec(source);
		if (!token || !elements.has(token[2]!)) return false;
		const name = token[2]!;
		at = tag.lastIndex;
		const seen = new Set<string>();
		if (!token[1]) {
			for (;;) {
				attribute.lastIndex = at;
				const pair = attribute.exec(source);
				if (!pair) break;
				const key = pair[1]!;
				if (seen.has(key) || !allowed(key, pair[2] ?? pair[3]!)) return false;
				seen.add(key);
				at = attribute.lastIndex;
			}
			if (!stack.length) {
				if (root || name !== "svg" || !seen.has("xmlns")) return false;
				root = true;
				xlink = seen.has("xmlns:xlink");
			}
			if (seen.has("xlink:href") && !xlink) return false;
		}
		end.lastIndex = at;
		const finish = end.exec(source);
		if (!finish) return false;
		if (token[1]) {
			if (finish[1] || stack.pop() !== name) return false;
		} else if (!finish[1]) stack.push(name);
		at = end.lastIndex;
	}
	return root && stack.length === 0;
}
