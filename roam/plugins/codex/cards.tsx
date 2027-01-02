import { lastName, resolvedPath, type SessionId, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { Files } from "@earendil-works/pi-roam/v1/files";
import { useAction, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useConversationLocation } from "@earendil-works/pi-roam/v1/web/sessions";
import { type CardCall, type ItemCall, PathChip, type ToolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ReactNode, useEffect, useEffectEvent, useState } from "react";
import styles from "./cards.module.css";
import { type CodexImageDetails, type CodexSoundDetails, type CodexVideoDetails, messages } from "./contract.ts";

const verbs = {
	image: ["generatingImage", "generatedImage"],
	edit: ["editingImage", "editedImage"],
	video: ["inspecting", "inspected"],
	generate: ["generating", "generated"],
	extend: ["extending", "extended"],
	result: ["recovering", "recovered"],
	list: ["listing", "listed"],
	voices: ["voices", "voicesDone"],
	voice: ["voice", "voiceDone"],
	create_voice: ["creating", "created"],
} as const;
function card(action: (call: CardCall) => keyof typeof verbs, item: NonNullable<ToolCard["item"]>): ToolCard {
	return {
		standalone: true,
		item,
		describe: (call) => ({ kind: "tool", verb: messages.message(verbs[action(call)][1]) }),
		running: (call) => ({ kind: "tool", verb: messages.message(verbs[action(call)][0]) }),
	};
}
function imageAction({ args }: CardCall) {
	return args.kind === "object" && Array.isArray(args.value.references) && args.value.references.length
		? "edit"
		: "image";
}
function soundAction({ args }: CardCall) {
	const key = args.kind === "object" ? args.value.action : null;
	return typeof key === "string" && Object.hasOwn(verbs, key) ? (key as keyof typeof verbs) : "generate";
}
export const imageCard = card(imageAction, ImageItem);
export const soundCard = card(soundAction, SoundItem);
export const videoCard = card(() => "video", VideoItem);

function Media({
	title,
	paths,
	facts,
	children,
}: {
	title: string;
	paths: (string | undefined)[];
	facts: ReactNode;
	children?: ReactNode;
}) {
	return (
		<div className={styles.card} data-codex-media="" data-selectable="">
			<div className={styles.line}>
				<strong>{title}</strong>
				{facts}
			</div>
			{children}
			<div className={styles.line}>
				{paths.map((path) => (path ? <PathChip key={path} path={path} label={lastName(path)} /> : null))}
			</div>
		</div>
	);
}
function ImageItem({ call }: { call: ItemCall }) {
	const { t } = useMessages(messages);
	const d = call.details as CodexImageDetails | undefined;
	if (!d?.path) return <span data-selectable="">{call.output}</span>;
	return (
		<Media
			title={t(verbs[d.references ? "edit" : "image"][1])}
			facts={[d.size, d.format.toUpperCase(), t(d.access)].join(" · ")}
			paths={[d.path]}
		>
			<Preview session={call.session} file={d.path} audio={false} />
		</Media>
	);
}
function duration(seconds?: number) {
	return seconds === undefined ? undefined : `${Number(seconds.toFixed(2))} s`;
}
function SoundItem({ call }: { call: ItemCall }) {
	const { t } = useMessages(messages);
	const d = call.details as CodexSoundDetails | undefined;
	return (
		<Media
			title={t(verbs[soundAction(call)][1])}
			facts={[duration(d?.duration), d?.taskId].filter(Boolean).join(" · ")}
			paths={[d?.path, d?.extension !== d?.path ? d?.extension : undefined, d?.latents]}
		>
			{d?.path ? <Preview session={call.session} file={d.path} audio /> : <pre>{call.output}</pre>}
			{d?.status}
		</Media>
	);
}
function VideoItem({ call }: { call: ItemCall }) {
	const { t } = useMessages(messages);
	const d = call.details as CodexVideoDetails | undefined;
	if (!d?.path) return <span data-selectable="">{call.output}</span>;
	return (
		<Media
			title={t("inspected")}
			facts={
				<>
					<span className={styles.badge}>{t(d.backend === "hosted" ? "hostedBadge" : "localBadge")}</span>
					{[
						t("frames", d.frames),
						duration(d.duration),
						t(d.analysis?.audioClips ? "audioAnalyzed" : d.audio.length ? "audioYes" : "audioNo"),
					]
						.filter(Boolean)
						.join(" · ")}
				</>
			}
			paths={[d.path]}
		>
			{d.note}
		</Media>
	);
}
const NOTHING = [] as const;
function Preview({ session, file, audio }: { session: SessionId; file: string; audio: boolean }) {
	const { t } = useMessages(messages);
	const where = useConversationLocation(session, undefined);
	const location = where.kind === "ready" ? where.chosen : undefined;
	const path = location ? resolvedPath(location.folder, file) : undefined;
	const machine = location?.machine;
	const hold = useHeld(Files, machine ? { workspace: session, machine } : undefined, NOTHING);
	const files = hold.kind === "ready" ? hold.held.plain : undefined;
	const { overlap } = useAction();
	const [src, setSrc] = useState<string | null>();
	const load = useEffectEvent((path: string, signal: AbortSignal) =>
		overlap(async (ctx) => {
			const { url } = await files!.download({ path, lasts: "once" }, withAbortSignal(signal, ctx));
			const response = await fetch(url, { signal });
			if (!response.ok) return null;
			const blob = await response.blob();
			return audio
				? new Blob([blob], { type: "audio/wav" })
				: /\.svg$/i.test(path)
					? new Blob([blob], { type: "image/svg+xml" })
					: blob;
		}),
	);
	const ready = !!files;
	useEffect(() => {
		setSrc(undefined);
		if (!ready || !path || !machine) return;
		const abort = new AbortController();
		let url: string | undefined;
		void load(path, abort.signal).then((result) => {
			if (abort.signal.aborted) return;
			if (result.kind === "done" && result.value) url = URL.createObjectURL(result.value);
			setSrc(url ?? null);
		});
		return () => {
			abort.abort();
			if (url) URL.revokeObjectURL(url);
		};
	}, [ready, path, machine]);
	if (where.kind === "loading" || (path && hold.kind === "loading")) return <span>{t("loading")}</span>;
	if (!path || !ready || src === null) return <span>{t("previewFailed")}</span>;
	if (!src) return <span>{t("loading")}</span>;
	const failed = () => setSrc(null);
	return audio ? (
		// biome-ignore lint/a11y/useMediaCaption: Generated WAV files have no caption track.
		<audio controls src={src} aria-label={lastName(file)} onError={failed} />
	) : (
		<img alt={lastName(file)} src={src} onError={failed} />
	);
}
