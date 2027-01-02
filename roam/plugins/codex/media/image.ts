import { extname } from "node:path";
import { arr, described, int, obj, oneOf, opt, type Static, str } from "@earendil-works/pi-roam/v1";
import { imageLimits } from "@earendil-works/pi-roam/v1/worker";
import { type CodexImageDetails, Complexity, ImageModel, Quality } from "../contract.ts";
import type { Media } from "../tools.ts";
export const ImageParams = obj({
	prompt: str({ min: 1 }),
	references: opt(
		described(
			arr(str({ min: 1 }), { min: 1, max: 5 }),
			"File paths or recent conversation image IDs (entry.message.part).",
		),
	),
	output_path: opt(str({ min: 1 })),
	model: opt(ImageModel),
	background: opt(oneOf("transparent", "opaque")),
	quality: opt(Quality),
	complexity: opt(Complexity),
	size: opt(str()),
	output_format: opt(oneOf("png", "jpeg", "webp", "gif", "svg")),
	frame_count: opt(int({ min: 1 })),
	frame_duration_ms: opt(int({ min: 1 })),
});
type Picture = { data: string; mimeType: string };
export async function image(
	args: Static<typeof ImageParams>,
	{ files, settings, transport, images }: Media,
	callId: string,
	recent: (id: string) => Promise<Picture | undefined>,
) {
	const access = settings.imageAccess,
		api = access === "api",
		format = args.output_format ?? "png",
		size = args.size ?? "auto",
		refs = args.references ?? [];
	const model = api ? (args.model ?? settings.imageApiModel) : "gpt-image-2";
	if (!api && (args.model || args.complexity || format !== "png" || size !== "auto"))
		throw new Error(
			"Subscription images require PNG and auto size. Describe the aspect ratio in the prompt or explicitly change image access to API.",
		);
	if (format !== "gif" && (args.frame_count || args.frame_duration_ms)) throw new Error("Frame controls require GIF.");
	if (args.background === "transparent" && !["png", "webp"].includes(format))
		throw new Error("Transparency requires PNG or WebP.");
	if (refs.length && ["gif", "svg"].includes(format)) throw new Error("GIF and SVG do not support edits.");
	if (size !== "auto") {
		const [w = 0, h = 0] = size.split("x").map(Number);
		if (
			!/^\d+x\d+$/.test(size) ||
			!w ||
			!h ||
			w % 16 ||
			h % 16 ||
			Math.max(w, h) > 3840 ||
			w > 3 * h ||
			h > 3 * w ||
			(!["gif", "svg"].includes(format) && (w * h < 655360 || w * h > 8294400))
		)
			throw new Error(
				"Invalid image size: use auto or WIDTHxHEIGHT in multiples of 16, edges ≤3840, ratio ≤3:1, stills 655360–8294400 pixels.",
			);
	}
	const sources = [];
	for (const ref of refs) {
		const photo = /^\d+\.\d+\.\d+$/.test(ref)
			? await recent(ref)
			: {
					mimeType: `image/${extname(ref).slice(1).toLowerCase().replace(/^jpg$/, "jpeg")}`,
					data: Buffer.from(await files.read(ref, 15_000_000)).toString("base64"),
				};
		if (!photo || !["image/png", "image/webp", "image/jpeg"].includes(photo.mimeType))
			throw new Error(`Use a recent PNG, JPEG or WebP image: ${ref}`);
		const image_url = `data:${photo.mimeType};base64,${photo.data}`;
		if (image_url.length > 20_000_000) throw new Error("Edit input exceeds 20 MB.");
		sources.push({ image_url });
	}
	const body = {
		prompt: args.prompt,
		model,
		background: args.background ?? "opaque",
		quality: args.quality ?? (api ? settings.imageApiQuality : "auto"),
		size,
		...(api
			? {
					n: 1,
					complexity: args.complexity ?? settings.imageApiComplexity,
					output_format: format,
					frame_count: args.frame_count,
					frame_duration_ms: args.frame_duration_ms,
				}
			: {}),
		...(sources.length ? { images: sources } : {}),
	};
	const response = await transport.postJson<{ data: { b64_json: string }[]; size?: string }>(
		`${api ? "" : "/codex"}/images/${sources.length ? "edits" : "generations"}`,
		body,
		access,
		callId,
	);
	const encoded = response.data?.[0]?.b64_json;
	if (!encoded) throw new Error("No image returned.");
	const bytes = Buffer.from(encoded, "base64"),
		path = args.output_path ?? files.path("images", format);
	if (!bytes.length) throw new Error("Empty image.");

	const details: CodexImageDetails = {
		path: await files.save(path, bytes),
		model,
		access,
		format,
		bytes: bytes.length,
		size: response.size ?? size,
		references: refs.length,
	};
	const preview = await images
		.prepare(bytes, format === "svg" ? "image/svg+xml" : `image/${format}`, imageLimits(undefined))
		.catch(() => undefined);
	return {
		details,
		output: [
			{ type: "text" as const, text: JSON.stringify(details) },
			...(preview ? [{ type: "image" as const, data: preview.data, mimeType: preview.mimeType }] : []),
		],
	};
}
