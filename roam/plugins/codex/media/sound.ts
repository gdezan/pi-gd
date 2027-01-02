import { basename } from "node:path";
import { arr, bool, described, int, num, obj, oneOf, opt, type Static, str } from "@earendil-works/pi-roam/v1";
import type { CodexSoundDetails } from "../contract.ts";
import { type Media, unwrap } from "../tools.ts";
import { pcm, stitch } from "./wav.ts";

const voicePageSize = 20;
const string = str({ min: 1 }),
	time = { start: opt(num({ min: 0 })), end: opt(num({ min: 0 })), throughout: opt(bool()) };
export const SoundParams = obj({
	action: described(
		oneOf("generate", "extend", "result", "list", "voices", "voice", "create_voice"),
		"generate/extend require caption and seconds. result recovers a task_id. voice needs voice_id. create_voice permanently saves description and script_hint.",
	),
	caption: opt(
		obj({
			description: string,
			genres: opt(arr(string)),
			instruments: opt(arr(string)),
			keywords: opt(arr(string)),
			language: opt(string),
		}),
	),
	seconds: opt(num({ min: 0.1, max: 180 })),
	sections: opt(arr(obj({ description: string, label: opt(string), ...time }))),
	transcript: opt(
		described(
			arr(obj({ text: string, ...time })),
			"Each spoken line needs start and end in seconds, not throughout.",
		),
	),
	transcript_mode: opt(oneOf("transcript", "description")),
	seed: opt(int()),
	sampling: opt(
		obj({
			n_steps: opt(int()),
			audio_guidance: opt(num()),
			s_churn: opt(num()),
			cfg_keep_transcript_schedule: opt(bool()),
		}),
	),
	caption_only_speech: opt(bool()),
	retry_task_id: opt(string),
	voice_id: opt(string),
	source_state_path: opt(
		described(
			string,
			"For extend give a local .dat file OR voice_id. The sibling .wav will be stitched when present.",
		),
	),
	append_to_wav: opt(string),
	output_path: opt(described(string, "Destination WAV path; associated .dat saves beside it.")),
	task_id: opt(string),
	limit: opt(
		described(
			int({ min: 1, max: voicePageSize }),
			"For voices, the default and maximum are 10 for personal and 20 for VoiceCaster.",
		),
	),
	after: opt(string),
	source: opt(oneOf("personal", "voicecaster")),
	query: opt(string),
	include_preview: opt(bool()),
	description: opt(string),
	script_hint: opt(string),
	confirmed: opt(described(bool(), "Only true with explicit user confirmation: saved voices cannot be deleted.")),
});
type Args = Static<typeof SoundParams>;
async function request(a: Args, { files, transport }: Media) {
	const { task_id, voice_id, source, after, limit, description, script_hint, source_state_path } = a;
	switch (a.action) {
		case "voices":
			return transport.callMcp(
				"sound.list_voices",
				source === "voicecaster" ? { source } : { source, after, limit: Math.min(limit ?? 10, 10) },
			);
		case "voice":
			if (!voice_id) throw new Error("voice requires voice_id.");
			return transport.callMcp("sound.get_voice", { voice_id, include_preview: a.include_preview });
		case "list":
			return transport.callMcp("sound.list_generations", { after, limit });
		case "result":
			if (!task_id) throw new Error("result requires task_id.");
			return transport.callMcp("sound.get_audio_result", { task_id });
		case "create_voice":
			if (!a.confirmed || !description || !script_hint)
				throw new Error(
					"create_voice needs description, script_hint and confirmed: true. Saved voices cannot be deleted.",
				);
			return transport.callMcp("sound.create_voice", { description, script_hint });
	}
	if (!a.caption || !a.seconds) throw new Error("Supply caption and seconds.");
	if (
		a.transcript_mode !== "description" &&
		a.transcript?.some(
			(line) => line.start === undefined || line.end === undefined || line.end <= line.start || line.throughout,
		)
	)
		throw new Error("Spoken transcript lines require numeric start and end, not throughout.");
	const body = {
		caption: a.caption,
		seconds: Math.round(a.seconds * 10) / 10,
		sections: a.sections,
		transcript: a.transcript,
		transcript_mode: a.transcript_mode,
		seed: a.seed,
		sampling: a.sampling,
		retry_task_id: a.retry_task_id,
	};
	if (a.action === "generate")
		return transport.callMcp("sound.generate_audio", { ...body, caption_only_speech: a.caption_only_speech });
	if (Boolean(voice_id) === Boolean(source_state_path))
		throw new Error("extend requires exactly one voice_id or source_state_path.");
	if (source_state_path && !/\.dat$/i.test(source_state_path)) throw new Error("Use the .dat latents for extend.");
	const source_state = source_state_path
		? await transport.uploadFile(basename(source_state_path), await files.read(source_state_path))
		: undefined;
	return transport.callMcp("sound.extend_audio", { ...body, voice_id, source_state });
}
function voicePage(voices: { voice_id: string }[], { query, source, limit = voicePageSize, after }: Args) {
	if (query) {
		const needle = query.toLowerCase();
		voices = voices.filter((v) => JSON.stringify(v).toLowerCase().includes(needle));
	}
	const matched = voices.length;
	if (source !== "voicecaster") return { matched, voices: voices.slice(0, limit) };

	const start = after ? voices.findIndex((v) => v.voice_id === after) + 1 : 0;
	if (after && !start) throw new Error("Invalid VoiceCaster after: use next_after from the same query.");
	const page = voices.slice(start, start + limit);
	return { matched, voices: page, next_after: start + limit < matched ? page.at(-1)!.voice_id : null };
}
export async function sound(args: Args, media: Media) {
	const { files, transport, cache, astra } = media;
	if (args.output_path && !/\.wav$/i.test(args.output_path)) throw new Error("output_path must end in .wav.");
	let base: Buffer | undefined;
	if (args.action === "extend") {
		const path = args.append_to_wav ?? args.source_state_path?.replace(/\.dat$/i, ".wav");
		if (path && (args.append_to_wav || unwrap(await files.env.exists(path, files.ctx))))
			base = pcm(await files.read(path));
	}
	const result = await request(args, media);
	const text = result.content
		.filter((b) => b.type === "text")
		.map((b) => b.text)
		.join("\n");
	const taskId = args.task_id ?? text.match(/\b((?:ag|audiogen)_[a-f0-9]{32})\b/i)?.[1];
	const details: CodexSoundDetails = { action: args.action, audio: [], ...(taskId ? { taskId } : {}) };
	let summary = result.structuredContent;
	if (!summary && args.action === "voices") {
		try {
			summary = JSON.parse(text);
		} catch {
			throw new Error("Invalid voice list.");
		}
	}
	if (args.action === "voices" && Array.isArray(summary?.voices))
		summary = { ...summary, ...voicePage(summary.voices, args) };
	let wav: Buffer | undefined;
	const path = args.output_path ?? files.path("sound", "wav");
	for (const block of result.content) {
		if (block.type === "audio" && block.data) wav = Buffer.from(block.data, "base64");
		const url = block._meta?.["openai/downloadUrl"];
		if (block.type !== "resource_link" || !url) continue;
		if (block.name?.endsWith(".dat")) {
			details.latents = await files.save(path.replace(/\.wav$/i, ".dat"), await transport.downloadAsset(url));
		} else if (block.name?.endsWith(".wav") || block.mimeType?.includes("wav"))
			wav = await transport.downloadAsset(url);
	}
	if (wav) {
		if (base) {
			details.extension = await files.save(path.replace(/\.wav$/i, ".extension.wav"), wav);
			try {
				wav = stitch(base, pcm(wav));
				details.duration = (wav.length - 44) / 192000;
			} catch (error) {
				details.path = details.extension;
				details.status = `Stitching failed. Saved the extension separately. ${String(error)}`;
			}
		}
		details.path ??= await files.save(path, wav);
		if (astra && wav.length <= 256 * 1024 * 1024) details.audio.push(await cache.put(wav, "audio/wav"));
		if (!details.audio.length)
			details.status ??=
				"Saved without inline audio. Use codex_video on the saved file with a question. With OpenAI Codex sign-in, Astra can listen without changing models.";
	}
	return {
		details,
		output: [
			{
				type: "text" as const,
				text: JSON.stringify({ ...details, audio: details.audio.length, result: summary ?? text }),
			},
		],
	};
}
