import { createHash } from "node:crypto";
import { appendedPath, BACKGROUND_CONTEXT, type Context, invalid, pathBelow } from "@earendil-works/pi-roam/v1";
import { rankLabel } from "@earendil-works/pi-roam/v1/mentions";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { fits, gifImage, iconFile, pngImage } from "./icon-formats.ts";
import { IMAGE_MAX, type Picture } from "./identity.ts";
import { staticSvg } from "./static-svg.ts";

type Project = { env: ExecutionEnv; folder: string };
const LIMIT = 200;
const EXCLUDE = [".git", "node_modules"];
const types = new Map<string, Picture["mime"]>([
	["png", "image/png"],
	["jpg", "image/jpeg"],
	["jpeg", "image/jpeg"],
	["jfif", "image/jpeg"],
	["webp", "image/webp"],
	["gif", "image/gif"],
	["ico", "image/x-icon"],
	["svg", "image/svg+xml"],
]);

function imageType(path: string) {
	if (
		path.length > 4096 ||
		/[\\:\0]/.test(path) ||
		path.split("/").some((part) => !part || /[. ]$/.test(part) || EXCLUDE.includes(part.toLowerCase()))
	)
		return;
	const suffix = /\.([a-z]+)$/i.exec(path);
	return suffix && types.get(suffix[1]!.toLowerCase());
}

async function listing({ env, folder }: Project, ctx: Context) {
	const root = await env.canonicalPath(folder, ctx);
	if (!root.ok || pathBelow(folder, root.value)?.length !== 0)
		throw invalid("args", "Cannot list the project folder.");
	const options = { exclude: EXCLUDE, maxEntries: 50000, timeoutMs: 5000 };
	const result = await env.listFiles?.(folder, options, ctx);
	if (result?.ok) return result.value;
	if (result && result.error.code !== "not_supported") throw invalid("args", "Cannot list the project folder.");
	// Some ExecutionEnvs (including NodeExecutionEnv) have no recursive listing.
	const until = Date.now() + options.timeoutMs;
	const directories = [""];
	const entries: { path: string; kind: string }[] = [];
	let remaining = options.maxEntries;
	for (const dir of directories) {
		const opened = await env.openDirReader(appendedPath(folder, dir)!, ctx);
		if (!opened.ok) {
			if (!dir) throw invalid("args", "Cannot list the project folder.");
			continue;
		}
		try {
			for (;;) {
				if (Date.now() > until || remaining <= 0) return { entries, truncated: true };
				const batch = await opened.value.next(Math.min(remaining, 1000), ctx);
				if (!batch.ok) throw invalid("args", "Cannot list the project folder.");
				remaining -= batch.value.entries.length;
				for (const { name, kind } of batch.value.entries) {
					if (EXCLUDE.includes(name)) continue;
					const path = dir ? `${dir}/${name}` : name;
					if (kind === "directory") directories.push(path);
					else if (kind === "file") entries.push({ path, kind });
				}
				if (batch.value.done) break;
			}
		} finally {
			await opened.value.close(BACKGROUND_CONTEXT);
		}
	}
	return { entries, truncated: false };
}

export async function listImages(project: Project, query: string, ctx: Context) {
	const list = await listing(project, ctx);
	const matches = [];
	for (const { kind, path } of list.entries) {
		if (kind !== "file" || !imageType(path)) continue;
		const name = path.slice(path.lastIndexOf("/") + 1);
		const score = query.trim()
			? Math.max(rankLabel(query, name), rankLabel(query, path))
			: /^(?:favicon|icon|logo|appicon|apple-touch-icon)[.-]/i.test(name)
				? 2
				: 1;
		if (score) matches.push({ path, score });
	}
	matches.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
	return {
		paths: matches.slice(0, LIMIT).map(({ path }) => path),
		truncated: list.truncated || matches.length > LIMIT,
	};
}

// JPEG keeps its dimensions in the first Start of Frame segment, after any metadata.
function jpegFits(bytes: Buffer) {
	let at = 2;
	while (at + 9 < bytes.length && bytes[at] === 0xff) {
		while (bytes[at] === 0xff) at++;
		if (at + 8 > bytes.length) return false;
		const marker = bytes[at++]!;
		const length = bytes.readUInt16BE(at);
		if (length < 2 || at + length > bytes.length || marker === 0xda) return false;
		if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc)
			return length >= 8 && fits(bytes.readUInt16BE(at + 5), bytes.readUInt16BE(at + 3));
		at += length;
	}
	return false;
}

// Only sent to <img> as a typed, base64 data URL, never mounted as markup or offered as a document.
function matchesType(bytes: Buffer, mime: Picture["mime"]) {
	const header = bytes.toString("latin1", 0, 12);
	switch (mime) {
		case "image/png":
			return pngImage(bytes);
		case "image/jpeg":
			return header.startsWith("\xff\xd8\xff") && jpegFits(bytes);
		case "image/gif":
			return gifImage(bytes);
		case "image/webp":
			if (!header.startsWith("RIFF") || !header.endsWith("WEBP") || bytes.length < 30) return false;
			switch (bytes.toString("latin1", 12, 16)) {
				case "VP8 ":
					return fits(bytes.readUInt16LE(26) & 0x3fff, bytes.readUInt16LE(28) & 0x3fff);
				case "VP8X":
					return fits(1 + bytes.readUIntLE(24, 3), 1 + bytes.readUIntLE(27, 3));
				case "VP8L":
					return fits(1 + (bytes.readUInt16LE(21) & 0x3fff), 1 + ((bytes.readUInt32LE(21) >>> 14) & 0x3fff));
				default:
					return false;
			}
		case "image/x-icon":
			return iconFile(bytes);
		case "image/svg+xml":
			return staticSvg(bytes);
	}
}

export async function projectImage({ env, folder }: Project, path: string, ctx: Context) {
	const mime = imageType(path);
	const refused = () => invalid("args", "Choose a regular image file inside this project, without symbolic links.");
	if (!mime) throw refused();
	const full = await env.canonicalPath(appendedPath(folder, path)!, ctx);
	if (!full.ok || pathBelow(folder, full.value)?.join("/") !== path) throw refused();
	const opened = await env.openBinaryReader(full.value, { noFollow: true }, ctx);
	if (!opened.ok) throw refused();
	const reader = opened.value;
	try {
		const info = await reader.info(ctx);
		if (!info.ok || info.value.kind !== "file") throw refused();
		const { size } = info.value;
		if (size > IMAGE_MAX) throw invalid("args", "Choose an image of 256 KiB or less.");
		const read = await reader.read(0, size, ctx);
		if (!read.ok || read.value.length !== size) throw refused();
		const bytes = Buffer.from(read.value);
		if (!matchesType(bytes, mime)) throw invalid("args", "Not a supported project image.");
		return {
			picture: { path, mime, data: bytes.toString("base64") },
			revision: createHash("sha256").update(bytes).digest("hex"),
		};
	} finally {
		await reader.close(BACKGROUND_CONTEXT);
	}
}
