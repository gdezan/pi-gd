import { IconButton, ImageViewer, type ImageViewerItem } from "@earendil-works/elanor-react";
import { type JsonValue, lastName, type SessionId, withAbortSignal } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation, type ImageReference } from "@earendil-works/pi-roam/v1/sessions";
import {
	type ConversationView,
	createPortal,
	DownloadIcon,
	type EntryRecord,
	type Held,
	useAction,
	useHeld,
	useMessages,
	useSheet,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import styles from "./filmstrip.module.css";
import { messages } from "./messages.ts";

type Feed = NonNullable<Held<typeof AgentConversation>["can"]["read"]>;
type Frame = {
	image: ImageReference;
	caption?: string;
	filename?: string;
	error?: string;
	saveFailed?: boolean;
	failed?: boolean;
};

// Pi's steps expose the call id, but not an image renderer slot or the viewer handle. Keep the grid (and its
// blob URLs) mounted. Only a complete strip in the same section takes its place.
export function ResultFilmstrips({
	host,
	session,
	conversation,
}: {
	host: HTMLElement;
	session: SessionId;
	conversation: ConversationKey;
}) {
	const [grids, setGrids] = useState<HTMLElement[]>([]);
	useEffect(() => {
		const scan = () => {
			const found = Array.from(
				host.querySelectorAll<HTMLElement>("[data-step] section > [data-transcript-images]"),
			).filter((grid) => grid.childElementCount > 1 && grid.querySelector("button [data-transcript-image=loaded]"));
			setGrids((old) => (old.length === found.length && old.every((grid, i) => grid === found[i]) ? old : found));
		};
		const observer = new MutationObserver(scan);
		observer.observe(host, { childList: true, subtree: true });
		scan();
		return () => observer.disconnect();
	}, [host]);
	const held = useHeld(AgentConversation, grids.length ? { session, conversation } : undefined, ["view"]);
	if (held.kind !== "ready") return null;
	const feed = held.held.can.read;
	const view = held.held.data.view as ConversationView | null;
	if (!feed || !view) return null;
	return grids.map((grid) => {
		const step = grid.closest<HTMLElement>("[data-step]")?.dataset;
		const parent = grid.parentElement;
		if (!step || !parent) return null;
		return createPortal(<GridResult grid={grid} feed={feed} view={view} />, parent, step.step);
	});
}

type Result = Extract<NonNullable<EntryRecord["model"]>[number], { role: "toolResult" }>;

function resultOf(grid: HTMLElement, entries: readonly EntryRecord[]): Result | undefined {
	const step = grid.closest<HTMLElement>("[data-step]")?.dataset;
	if (!step) return undefined;
	for (const { model } of entries) {
		const message = model?.[0];
		if (
			message?.role === "toolResult" &&
			message.toolCallId === step.step &&
			message.toolName === step.transcriptStep
		)
			return message;
	}
	return undefined;
}

function adjacentEntry(grid: HTMLElement, direction: "nextElementSibling" | "previousElementSibling") {
	let row = grid.closest("[data-row-key]")?.[direction];
	while (row && !row.matches("[data-scroll-anchor^='entry:']")) row = row[direction];
	return Number(row?.getAttribute("data-scroll-anchor")?.slice(6)) || undefined;
}

// Only the latest entries travel with the live view. For an older run, start at the message just after it,
// not the end of a possibly very long session. Keep the committed result even when the live window moves on.
function GridResult({ grid, feed, view }: { grid: HTMLElement; feed: Feed; view: ConversationView }) {
	const [result, setResult] = useState(() => resultOf(grid, view.entries));
	const { overlap } = useAction(feed);
	const before = view.before;
	useEffect(() => {
		if (result || !before) return;
		const first = adjacentEntry(grid, "previousElementSibling") ?? 1;
		const last = adjacentEntry(grid, "nextElementSibling") ?? before;
		const abort = new AbortController();
		void overlap(async (ctx) => {
			let max = Math.min(before, last);
			while (max >= first && !abort.signal.aborted) {
				const page = await feed.entries(
					{ minEntry: first as EntryRecord["id"], maxEntry: max as EntryRecord["id"], limit: 100 },
					withAbortSignal(abort.signal, ctx),
				);
				const entries = page.items as readonly EntryRecord[];
				const found = resultOf(grid, entries);
				if (found || !page.more || !entries.length) return found;
				max = entries[0]!.id - 1;
			}
		}).then((reply) => {
			if (!abort.signal.aborted && reply.kind === "done") setResult(reply.value);
		});
		return () => abort.abort();
	}, [before, feed, grid, overlap, result]);
	return result ? <Filmstrip grid={grid} feed={feed} result={result} /> : null;
}

function metadata(value: JsonValue | undefined) {
	if (!value || typeof value !== "object" || Array.isArray(value)) return {};
	const { caption, filename, path, error, isError, status } = value;
	const file = typeof filename === "string" ? filename : typeof path === "string" ? path : "";
	return {
		caption: typeof caption === "string" ? caption.trim() : "",
		filename: lastName(file),
		error: typeof error === "string" ? error.trim() : "",
		failed: isError === true || error === true || status === "error",
	};
}

function framesOf(result: Result): Frame[] {
	const details = result.details;
	const listed = details && typeof details === "object" && "images" in details ? details.images : undefined;
	// The web feed replaces pi-ai's image bytes with ImageReference, leaving text in place.
	const parts = result.content as unknown as readonly (ImageReference | { type: "text"; text: string })[];
	const images = parts.filter((part) => part.type === "image");
	return images.map((image, i) => {
		const fields = Array.isArray(listed) && listed.length === images.length ? metadata(listed[i]) : {};
		if (result.toolName !== "codemode" || image.ref.kind !== "entry") return { image, ...fields };
		// Durable's saveImages always appends its record immediately before this image, even for duplicates.
		const before = parts[image.ref.part - 1];
		const line = before?.type === "text" ? before.text.split("\n").at(-1) : undefined;
		const saved = line?.match(/^\[Image saved to (.+) \(image\/[^,]+, \d+ bytes\)\]$/);
		const failed = line?.match(/^\[Image \(image\/[^,]+, \d+ bytes\) could not be saved: (.*)\]$/);
		if (saved) return { image, filename: lastName(saved[1]!) };
		if (failed) return { image, saveFailed: true, error: failed[1]! };
		return { image, ...fields };
	});
}

type Picture = ImageViewerItem & { caption: string; failure: string };

function Filmstrip({ grid, feed, result }: { grid: HTMLElement; feed: Feed; result: Result }) {
	const { t } = useMessages(messages);
	const sheet = useSheet();
	const [viewer] = useState(() => ImageViewer.createHandle<Picture>());
	const { overlap } = useAction(feed);
	const [pictures, setPictures] = useState<Picture[]>();
	const [frames] = useState(() => framesOf(result));
	useEffect(() => {
		if (frames.length < 2) return;
		const abort = new AbortController();
		const owned: string[] = [];
		const shown = grid.querySelectorAll<HTMLImageElement>("[data-transcript-image]");
		const load = async (frame: Frame, index: number): Promise<Picture | undefined> => {
			const { image } = frame;
			let src = shown[index]?.src;
			if (!src) {
				const bytes = await overlap((ctx) => feed.image(image.ref, withAbortSignal(abort.signal, ctx)));
				if (abort.signal.aborted || bytes.kind !== "done") return;
				src = URL.createObjectURL(new Blob([bytes.value as Uint8Array<ArrayBuffer>], { type: image.mimeType }));
				owned.push(src);
			}
			let { width, height } = image;
			if (!width || !height) {
				const measured = new Image();
				measured.src = src;
				try {
					await measured.decode();
				} catch {
					return;
				}
				width = measured.naturalWidth;
				height = measured.naturalHeight;
			}
			const caption = frame.caption || frame.filename || "";
			const failure = frame.saveFailed ? t("imageSaveError") : frame.error || frame.failed ? t("imageError") : "";
			return {
				src,
				width,
				height,
				caption,
				failure,
				alt: caption || t("imageOf", index + 1, frames.length),
				filename: frame.filename || `image-${index + 1}.${image.mimeType.split("/")[1]}`,
			};
		};
		void Promise.all(frames.map(load)).then((loaded) => {
			if (!abort.signal.aborted && loaded.every((pic) => pic !== undefined)) setPictures(loaded);
		});
		return () => {
			abort.abort();
			for (const url of owned) URL.revokeObjectURL(url);
		};
	}, [grid, feed, overlap, frames, t]);
	if (!pictures) return null;
	return (
		<ImageViewer.Root
			handle={viewer}
			open={sheet.isOpen("gallery")}
			onOpenChange={(show) => (show ? sheet.open("gallery") : sheet.close())}
		>
			<div className={styles.strip} data-gd-filmstrip="">
				{pictures.map((picture, index) => (
					<ImageViewer.Trigger
						key={picture.src}
						handle={viewer}
						pictures={pictures}
						index={index}
						className={styles.frame}
						data-gd-image-error={picture.failure || undefined}
						aria-description={frames[index]?.error || undefined}
						title={[picture.caption, frames[index]?.error].filter(Boolean).join(" · ")}
					>
						<img src={picture.src} alt={picture.caption ? "" : picture.alt} draggable={false} />
						{picture.caption || picture.failure ? (
							<span>{[picture.failure, picture.caption].filter(Boolean).join(" · ")}</span>
						) : null}
					</ImageViewer.Trigger>
				))}
			</div>
			<ImageViewer.Popup data-gd-picture="" label={(index, count) => t("imageOf", index + 1, count)}>
				<ImageViewer.Picture />
				<ImageViewer.Count />
				<ImageViewer.Actions aria-label={t("imageActions")}>
					<Download />
				</ImageViewer.Actions>
				<ImageViewer.Close aria-label={t("imageClose")} />
				<ImageViewer.Previous aria-label={t("imagePrevious")} />
				<ImageViewer.Next aria-label={t("imageNext")} />
			</ImageViewer.Popup>
		</ImageViewer.Root>
	);
}

function Download() {
	const { picture } = ImageViewer.usePicture<Picture>();
	const { t } = useMessages(messages);
	// Pi's CSP blocks fetch of blob URLs, so give the browser the URL directly.
	return (
		<IconButton
			nativeButton={false}
			aria-label={t("imageDownload")}
			render={
				<a href={picture.src} download={picture.filename}>
					<DownloadIcon />
				</a>
			}
		/>
	);
}
