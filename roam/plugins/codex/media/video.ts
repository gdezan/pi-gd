import { basename } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { arr, bool, described, int, num, obj, oneOf, opt, type Static, str } from "@earendil-works/pi-roam/v1";
import { imageLimits } from "@earendil-works/pi-roam/v1/worker";
import { McpError } from "../codex-transport.ts";
import type { CodexVideoDetails } from "../contract.ts";
import { type Media, unwrap } from "../tools.ts";

const AUDIO_OMITTED = "Audio omitted: select GPT-6.3 Astra on OpenAI Codex with ChatGPT sign-in.";
export const VideoParams = obj({
	path: str({ min: 1 }),
	start: opt(num({ min: 0 })),
	end: opt(num({ min: 0 })),
	fps: opt(num({ min: 0, max: 60 })),
	resolution: opt(int({ min: 16, max: 2048 })),
	modalities: opt(arr(oneOf("frames", "audio"), { min: 1, max: 2 })),
	cursor: opt(str()),
	local: opt(described(bool(), "true keeps files offline using ffmpeg; false uploads MP4/WebM to ChatGPT.")),
});
type Args = Static<typeof VideoParams>;
type Part = { type: "image" | "audio"; bytes: Uint8Array; mimeType: string } | { type: "text"; text: string };
type View = { duration?: number; nextCursor?: string; parts: Part[] };
export interface VideoDecoder {
	decode(args: Args, media: Media): Promise<View>;
}
type Metadata = { source_ref: unknown; duration_seconds?: number };
export class HostedVideoDecoder implements VideoDecoder {
	readonly #sources = new Map<string, Metadata>();
	async decode({ path, local: _, ...args }: Args, { files, transport, signal, providerId, astra }: Media) {
		if (!/\.(mp4|webm)$/i.test(path)) throw new Error("Hosted inspection requires MP4 or WebM. Use local:true.");
		const info = unwrap(await files.env.fileInfo(path, files.ctx));
		const key = JSON.stringify([providerId, info.path ?? path, info.mtimeMs, info.size]);
		let metadata = this.#sources.get(key);
		if (!metadata) {
			const upload = await transport.uploadFile(basename(path), await files.read(path));
			const result = await transport.callMcp("video_understanding.get_metadata", { path: upload });
			if (!result.structuredContent?.source_ref) throw new Error("Missing video source reference.");
			metadata = result.structuredContent as Metadata;
			if (this.#sources.size >= 64) this.#sources.delete(this.#sources.keys().next().value!);
			this.#sources.set(key, metadata);
		}
		const view = async (retry = true): ReturnType<typeof transport.callMcp> => {
			try {
				return await transport.callMcp("video_understanding.video_view", {
					source_ref: metadata.source_ref,
					...args,
					modalities: args.modalities ?? (astra ? ["frames", "audio"] : ["frames"]),
				});
			} catch (error) {
				if (!(error instanceof McpError) || error.code !== "RATE_LIMITED") {
					if (this.#sources.get(key) === metadata) this.#sources.delete(key);
					throw error;
				}
				if (!retry || typeof error.retryAfter !== "number" || !(error.retryAfter > 0 && error.retryAfter <= 60))
					throw error;
				await wait(error.retryAfter * 1000, undefined, { signal });
				return view(false);
			}
		};
		const result = await view();
		const parts: Part[] = [];
		let duration = metadata.duration_seconds,
			nextCursor: string | undefined;
		for (const [i, item] of result.content.entries()) {
			if (item.type === "text" && item.text) {
				if (i === 0) {
					try {
						const meta = JSON.parse(item.text);
						duration = meta.video_duration_seconds ?? duration ?? meta.duration_seconds;
						nextCursor = meta.next_cursor;
					} catch {
						/* A plain frame label has no cursor. */
					}
				}
				parts.push({ type: "text", text: item.text });
			} else if ((item.type === "image" || item.type === "audio") && item.data && item.mimeType)
				parts.push({ type: item.type, mimeType: item.mimeType, bytes: Buffer.from(item.data, "base64") });
		}
		return { parts, duration, nextCursor };
	}
}
export class LocalFfmpegDecoder implements VideoDecoder {
	async decode(args: Args, { files, astra }: Media) {
		const { env, ctx } = files;
		const { path } = args;
		const run = async (command: string[], onOutput?: (text: string) => void) => {
			let output = "",
				error = "";
			const result = unwrap(
				await env.exec(
					command,
					{
						timeout: 60,
						onOutput: (text, _, info) => {
							if (info.stream !== "stdout") error = (error + text).slice(-512);
							else if (onOutput) onOutput(text);
							else output += text;
						},
					},
					ctx,
				),
			);
			if (result.exitCode) throw new Error(`${command[0]} failed: ${error}`);
			return output;
		};
		const ffprobe = ["ffprobe", "-v", "error", "-protocol_whitelist", "file,pipe", "-show_entries"];
		const probe: {
			format?: { duration?: string };
			streams: { codec_type: string; duration?: string; disposition?: { attached_pic?: number } }[];
		} = JSON.parse(
			await run([
				...ffprobe,
				"format=duration:stream=codec_type,duration:stream_disposition=attached_pic",
				"-of",
				"json",
				path,
			]),
		);
		let duration = [
			Number(probe.format?.duration),
			...probe.streams
				.filter((s) => s.codec_type === "video" || s.codec_type === "audio")
				.map((s) => Number(s.duration)),
		].find((n) => Number.isFinite(n) && n > 0);
		if (duration === undefined) {
			let lastEnd = 0;
			let pending = "";
			const packets = (chunk: string) => {
				const lines = (pending + chunk).split("\n");
				pending = lines.pop()!;
				for (const line of lines) {
					const [pts, length] = line.split(",", 2);
					if (!pts?.trim()) continue;
					const end = Number(pts) + (Number(length) || 0);
					if (Number.isFinite(end)) lastEnd = Math.max(lastEnd, end);
				}
			};
			await run([...ffprobe, "packet=pts_time,duration_time", "-of", "csv=p=0", path], packets);
			packets("\n");
			if (!lastEnd) throw new Error("Could not determine video duration from metadata or packet timestamps.");
			duration = lastEnd;
		}
		const start = Number(args.cursor ?? args.start ?? 0);
		const end = Math.min(args.end ?? duration, duration);
		if (!Number.isFinite(end) || !(start >= 0 && start < end))
			throw new Error("Invalid time window or local cursor.");
		const frames =
			probe.streams.some((s) => s.codec_type === "video" && !s.disposition?.attached_pic) &&
			(args.modalities?.includes("frames") ?? true) &&
			args.fps !== 0;
		const hasAudio =
			probe.streams.some((s) => s.codec_type === "audio") && (args.modalities?.includes("audio") ?? true);
		const audio = hasAudio && astra;
		const step = args.fps ? 1 / args.fps : (end - start) / 8;
		const stop = Math.min(end, start + (frames ? 12 * step : Infinity), start + (audio ? 60 : Infinity));
		const jobs: { at: number; audio: boolean; length: number }[] = [];
		if (frames)
			for (let i = 0; i < 12 && start + i * step < stop - 1e-7; i++)
				jobs.push({ at: start + i * step, audio: false, length: 0 });
		if (audio)
			for (let at = start; at < stop; at += 10) jobs.push({ at, audio: true, length: Math.min(10, stop - at) });
		jobs.sort((a, b) => a.at - b.at);
		const parts: Part[] = [];
		if (hasAudio && !astra)
			parts.push({
				type: "text",
				text: AUDIO_OMITTED,
			});
		else if (!jobs.length) parts.push({ type: "text", text: "No matching streams." });
		for (let i = 0; i < jobs.length; i += 3) {
			const batch = await Promise.all(
				jobs.slice(i, i + 3).map(async (job) => {
					const tmp = unwrap(await env.createTempFile({ suffix: job.audio ? ".wav" : ".jpg" }, ctx));
					const size = args.resolution ?? 360;
					try {
						const opts = job.audio
							? ["-vn", "-t", String(job.length), "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le"]
							: [
									"-an",
									"-frames:v",
									"1",
									"-vf",
									`scale=if(gt(iw\\,ih)\\,-2\\,${size}):if(gt(iw\\,ih)\\,${size}\\,-2)`,
									"-q:v",
									"3",
								];
						await run([
							"ffmpeg",
							"-nostdin",
							"-v",
							"error",
							"-y",
							"-threads",
							"1",
							"-filter_threads",
							"1",
							"-protocol_whitelist",
							"file,pipe",
							"-ss",
							String(job.at),
							"-i",
							path,
							...opts,
							"-threads",
							"1",
							tmp,
						]);
						const bytes = await files.read(tmp, 16 * 1024 * 1024);
						if (!bytes.length) return [];
						return [
							{ type: "text", text: `${job.audio ? "Audio" : "Frame"} at ${job.at.toFixed(3)} s` },
							{ type: job.audio ? "audio" : "image", bytes, mimeType: job.audio ? "audio/wav" : "image/jpeg" },
						] as Part[];
					} finally {
						await env.remove(tmp, { force: true }, ctx);
					}
				}),
			);
			parts.push(...batch.flat());
		}
		return { duration, parts, nextCursor: stop < end ? String(stop) : undefined };
	}
}
export async function video(args: Args, media: Media, decoders: Record<"hosted" | "local", VideoDecoder>) {
	if (args.end !== undefined && args.end <= (args.start ?? 0)) throw new Error("end must follow start.");
	const setting = media.settings.videoBackend;
	const local =
		args.local ??
		(setting === "local" || (setting === "auto" && (!media.providerId || !/\.(webm|mp4)$/i.test(args.path))));
	const backend = local ? "local" : "hosted";
	const path = await media.files.absolute(args.path);
	const { duration, parts, nextCursor } = await decoders[backend].decode({ ...args, path }, media);
	const details: CodexVideoDetails = {
		backend,
		path,
		frames: 0,
		audio: [],
		...(duration !== undefined ? { duration } : {}),
		...(nextCursor ? { nextCursor } : {}),
	};
	const output: ({ type: "image"; data: string; mimeType: string } | { type: "text"; text: string })[] = [];
	for (const part of parts) {
		if (part.type === "text") {
			output.push(part);
			continue;
		}
		if (part.type === "audio") {
			if (media.astra) details.audio.push(await media.cache.put(part.bytes, part.mimeType));
			else details.note = AUDIO_OMITTED;
			continue;
		}
		const frame = await media.images.prepare(part.bytes, part.mimeType, imageLimits(undefined));
		if (frame) {
			output.push({ type: "image", data: frame.data, mimeType: frame.mimeType });
			details.frames++;
		}
	}
	output.unshift({ type: "text", text: JSON.stringify({ ...details, audio: details.audio.length }) });
	return { details, output };
}
