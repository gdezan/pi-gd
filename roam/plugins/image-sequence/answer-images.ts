// The image files an answer names, each with the line of text that names it. Elanor reads the answer as the transcript
// does, so its lines come in the order the transcript draws them.
import {
	type BlockNode,
	githubTags,
	type InlineNode,
	type ListItemNode,
	parse,
} from "@earendil-works/elanor-markdown/core";
import { fileUrlPath, isFullPath, lastName } from "@earendil-works/pi-roam/v1";
import { IMAGE_FILE } from "./contract.ts";

/** An image an answer names: its file as written, its words, and the line that names it, from 0. */
export type Named = { readonly path: string; readonly label: string; readonly line: number };

/** An answer's lines of text, and the images they name, each once, in order. */
export type AnswerImages = { readonly lines: number; readonly images: readonly Named[] };

// Elanor keeps only the addresses it can link to. Under this prefix every address stays, as written.
const KEPT = "https://kept.invalid/";
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
/** A full path or a `file:` URL in running text, to an image file. */
const BARE =
	/file:\/\/[^\s`'"<>()[\]]+|(?<![\w/.~:-])\/(?:[^\s`'"<>()[\]/]+\/)*[^\s`'"<>()[\]/]+\.(?:png|jpe?g|webp|gif|avif|bmp|svg)(?![\w/])/gi;

export function imagesNamed(markdown: string): AnswerImages {
	const blocks = parse(markdown, {
		breaks: true,
		allowedTags: githubTags,
		urlTransform: (url) => KEPT + encodeURIComponent(url),
	});
	const images: Named[] = [];
	const seen = new Set<string>();
	let lines = 0;
	const line = (nodes: readonly InlineNode[]) => {
		for (const { path, label } of inline(nodes)) {
			if (seen.has(path)) continue;
			seen.add(path);
			images.push({ path, label: label || lastName(path), line: lines });
		}
		lines++;
	};
	// A tight list item is one line on the page, its nested lists after it; a loose one's paragraphs are lines.
	const item = (each: ListItemNode, loose: boolean) => {
		if (!loose) line(each.children.flatMap((child) => (child.type === "paragraph" ? child.children : [])));
		blocksOf(loose ? each.children : each.children.filter(({ type }) => type !== "paragraph"));
	};
	const blocksOf = (nodes: readonly BlockNode[]) => {
		for (const node of nodes) {
			if (node.type === "paragraph" || node.type === "heading") line(node.children);
			else if (node.type === "blockquote") blocksOf(node.children);
			else if (node.type === "list") for (const each of node.children) item(each, node.loose);
			else if (node.type === "table")
				for (const row of [node.head, ...node.body]) for (const cell of row.children) line(cell.children);
		}
	};
	blocksOf(blocks);
	return { lines, images };
}

type Found = { readonly path: string; readonly label: string };

function inline(nodes: readonly InlineNode[]): Found[] {
	return nodes.flatMap((node): Found[] => {
		switch (node.type) {
			case "image":
				return pathAt(node.src, node.alt);
			case "link":
				return node.target.kind === "web"
					? [...pathAt(node.target.href, wordsOf(node.children)), ...inline(node.children)]
					: inline(node.children);
			case "inlineCode":
				return written(node.code.trim());
			case "text":
				return [...node.value.matchAll(BARE)].flatMap(([match]) => written(match.replace(/[.,;:!?]+$/, "")));
			default:
				return "children" in node ? inline(node.children as readonly InlineNode[]) : [];
		}
	});
}

/** A link's or picture's file, when it names an image file: a path, or a `file:` URL. */
function pathAt(address: string, label: string): Found[] {
	if (!address.startsWith(KEPT)) return [];
	const destination = decodeURIComponent(address.slice(KEPT.length));
	const path = destination.startsWith("file:")
		? fromFileUrl(destination)
		: SCHEME.test(destination)
			? undefined
			: unescaped(destination);
	return path !== undefined && IMAGE_FILE.test(path) ? [{ path, label }] : [];
}

/** Code or running text that is all one image file's path or `file:` URL. A relative path holds no space. */
function written(text: string): Found[] {
	const path = text.startsWith("file:")
		? fromFileUrl(text)
		: isFullPath(text) || !(SCHEME.test(text) || /\s/.test(text))
			? text
			: undefined;
	return path !== undefined && IMAGE_FILE.test(path) ? [{ path, label: "" }] : [];
}

function fromFileUrl(url: string): string | undefined {
	try {
		return fileUrlPath(new URL(url));
	} catch {
		return undefined;
	}
}

/** A destination as Markdown means it: its escapes read, without a query or fragment. */
function unescaped(destination: string): string | undefined {
	if (destination.startsWith("//")) return undefined;
	const path = destination.replace(/[?#].*$/, "");
	try {
		return decodeURI(path);
	} catch {
		return path;
	}
}

function wordsOf(nodes: readonly InlineNode[]): string {
	return nodes
		.map((node) =>
			node.type === "text"
				? node.value
				: node.type === "inlineCode"
					? node.code
					: "children" in node
						? wordsOf(node.children as readonly InlineNode[])
						: "",
		)
		.join("")
		.trim();
}
