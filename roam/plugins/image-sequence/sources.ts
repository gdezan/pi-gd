// Finds a conversation's images in its committed entries: the image parts of results and messages, and the calls that
// named an image's file. Nothing is guessed: an image without such an entry has no source.
import { posix, win32 } from "node:path";
import type { JsonValue } from "@earendil-works/pi-roam/v1";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/worker";
import type { Picture, Source } from "./contract.ts";

const IMAGE_FILE = /\.(?:png|jpe?g|webp|gif|avif|bmp|svg)$/i;

export type ImagePart = Extract<Picture, { readonly kind: "entry" }>;

/** One finished call, or a message the person sent with images. */
export type Found = {
	readonly source: Source;
	readonly at: number;
	/** When the last call of its message ended: calls of one message may end in any order. */
	readonly round: number;
	/** The image parts its entry holds. */
	readonly images: readonly ImagePart[];
	/** The image files it names in an argument or a result field, as it wrote them. */
	readonly files: readonly string[];
	/** The file its images are: a read's, whose result is that one file. */
	readonly file: string | undefined;
	/** Its arguments and its output as text, for a file named inside a command, a script or what they print. */
	readonly text: string;
};

type Result = Omit<Found, "round" | "file"> & { readonly details: JsonValue | undefined };

/** Reads entries newest first: a call's result comes before the message that made the call. */
export class EntryReader {
	readonly #results = new Map<string, Result>();

	/** What `entry` completes. */
	take(entry: EntryRecord): readonly Found[] {
		const found: Found[] = [];
		for (const [index, message] of (entry.model ?? []).entries()) {
			if (message.role === "toolResult")
				this.#results.set(message.toolCallId, {
					source: { kind: "call", entry: entry.id, call: message.toolCallId, tool: message.toolName },
					at: message.timestamp,
					images: imagesOf(entry.id, index, message.content),
					files: nestedFiles(message.details as JsonValue | undefined),
					text: message.content.map((part) => (part.type === "text" ? part.text : "")).join("\n"),
					details: message.details as JsonValue | undefined,
				});
			else if (message.role === "assistant") {
				const round = Math.max(
					...message.content.map((part) => (part.type === "toolCall" ? (this.#results.get(part.id)?.at ?? 0) : 0)),
				);
				for (const part of message.content.toReversed()) {
					if (part.type !== "toolCall") continue;
					const result = this.#results.get(part.id);
					if (result === undefined) continue;
					this.#results.delete(part.id);
					const { details: _, ...rest } = result;
					const named = part.arguments.path;
					const own = typeof named === "string" && IMAGE_FILE.test(named) ? named : undefined;
					found.push({
						...rest,
						round,
						files: own === undefined ? result.files : [own, ...result.files],
						file: own,
						text: [
							result.text,
							...Object.values(part.arguments).filter((value) => typeof value === "string"),
						].join("\n"),
					});
				}
			} else if (message.role === "user" && typeof message.content !== "string") {
				const images = imagesOf(entry.id, index, message.content);
				if (images.length > 0)
					found.push({
						source: { kind: "message", entry: entry.id },
						at: message.timestamp,
						round: message.timestamp,
						images,
						files: [],
						file: undefined,
						text: "",
					});
			}
		}
		return found;
	}
}

function imagesOf(
	entry: number,
	message: number,
	content: readonly { readonly type: string; readonly mimeType?: string }[],
): readonly ImagePart[] {
	return content.flatMap(({ type, mimeType }, part) =>
		type === "image" ? [{ kind: "entry" as const, entry, message, part, mimeType: mimeType ?? "" }] : [],
	);
}

/** The image files a script's calls acted on: a file tool's path, and what `generate_images` wrote. */
function nestedFiles(details: JsonValue | undefined): readonly string[] {
	const calls = field(details, "calls");
	if (!Array.isArray(calls)) return [];
	return calls.flatMap((call) => {
		const subject = field(call, "subject");
		const images = field(subject, "images");
		return [subject ?? parsed(field(call, "args")), ...(Array.isArray(images) ? images : [])]
			.map((holder) => field(holder, "path"))
			.filter((path) => typeof path === "string")
			.filter((path) => IMAGE_FILE.test(path));
	});
}

/** A script's call keeps its arguments as JSON text, cut when long. */
function parsed(args: JsonValue | undefined): JsonValue | undefined {
	if (typeof args !== "string") return undefined;
	try {
		return JSON.parse(args) as JsonValue;
	} catch {
		return undefined;
	}
}

const field = (value: JsonValue | undefined, name: string): JsonValue | undefined =>
	typeof value === "object" && value !== null && !Array.isArray(value)
		? (value as Record<string, JsonValue>)[name]
		: undefined;

/** `path` in full, from the folder the conversation works in. */
export function fullPath(cwd: string, path: string): string {
	return systemOf(cwd).resolve(cwd, path);
}
const systemOf = (cwd: string) => (/^(?:[a-z]:[\\/]|\\\\)/i.test(cwd) ? win32 : posix);

/** One file being looked for among a conversation's calls. */
export class FileSearch {
	readonly path: string;
	readonly #cwd: string;
	/** The ways a command may write the path. */
	readonly #names: ReadonlySet<string>;
	/** When the file changed last; none for a file that isn't there. */
	readonly #modified: number | undefined;
	#read: Found | undefined;
	#maker: Found | undefined;
	#done = false;

	constructor(written: string, cwd: string, modified: number | undefined) {
		this.#cwd = cwd;
		this.path = fullPath(cwd, written);
		const inside = systemOf(cwd).relative(cwd, this.path);
		this.#names = new Set([this.path, written.replace(/^\.\//, ""), ...(inside.startsWith("..") ? [] : [inside])]);
		this.#modified = modified;
	}

	get done(): boolean {
		return this.#done;
	}

	/** Takes the next call, newest first. */
	take(found: Found): void {
		if (this.#done) return;
		// Older than the file as it is now: it neither made it nor saw it.
		if (this.#modified !== undefined && found.at < this.#modified) {
			this.#done = found.round < this.#modified;
			return;
		}
		if (found.file !== undefined && this.#same(found.file) && found.images.length === 1) {
			this.#read = found;
			this.#done = true;
		} else if (found.files.some((file) => this.#same(file)) || this.#named(found.text)) this.#maker = found;
	}

	/** The bytes a read kept in the conversation, else the file itself with the first call that named it as it is now. */
	answer(): { readonly picture: Picture; readonly source: Source | null } {
		if (this.#read !== undefined) return { picture: this.#read.images[0]!, source: this.#read.source };
		return {
			picture: this.#modified === undefined ? { kind: "missing" } : { kind: "file", modified: this.#modified },
			source: this.#maker?.source ?? null,
		};
	}

	#same(path: string): boolean {
		return fullPath(this.#cwd, path) === this.path;
	}

	#named(text: string): boolean {
		return [...this.#names].some((path) => {
			for (let at = text.indexOf(path); at !== -1; at = text.indexOf(path, at + 1)) {
				const before = text.slice(0, at).replace(/(?<![\w.])\.\/$/, "");
				if (!/[\w./-]$/.test(before) && !/^(?:[\w/-]|\.\w)/.test(text.slice(at + path.length))) return true;
			}
			return false;
		});
	}
}

/** An image part's name for the agent. */
export const imageId = ({ entry, message, part }: ImagePart) => `${entry}.${message}.${part}`;
