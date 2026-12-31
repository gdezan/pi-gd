// The bytes of images as blob URLs. Each is read as the person looking: from the conversation, or from the file through
// Pi Roam's own access check. One that can't be read says why and leaves the others alone.
import { type Context, type SessionId, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { Files } from "@earendil-works/pi-roam/v1/files";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation, type ImageRef } from "@earendil-works/pi-roam/v1/sessions";
import { type PlainAccess, useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useConversationLocation } from "@earendil-works/pi-roam/v1/web/sessions";
import { useEffect, useEffectEvent } from "react";
import type { Picture } from "./contract.ts";

export type Why = "whyMissing" | "whyRefused" | "whyNoMachine" | "whyBroken";
export type Shown =
	| { readonly kind: "loading" }
	| { readonly kind: "failed"; readonly why: Why }
	| {
			readonly kind: "shown";
			readonly src: string;
			readonly width: number;
			readonly height: number;
			/** When its file was last changed; `null` for an image kept in the conversation. */
			readonly modified: number | null;
	  };

/** Where an image's bytes are: in a committed entry of the conversation, in a file by its full path, or not found. */
export type Bytes =
	| Extract<Picture, { readonly kind: "entry" | "missing" }>
	| { readonly kind: "file"; readonly path: string };

type Reach = {
	readonly image: ((ref: ImageRef, ctx: Context) => Promise<Uint8Array>) | undefined;
	readonly files: Pick<PlainAccess<typeof Files>, "info" | "download"> | undefined;
	/** The conversation's folder, which a relative path is read in. */
	readonly folder: string | undefined;
	/** Neither will come: no Read here, or no machine. */
	readonly refused: { readonly entry: boolean; readonly file: boolean };
};

const NOTHING = [] as const;
const LOADING: Shown = { kind: "loading" };
const failed = (why: Why): Shown => ({ kind: "failed", why });

/** What the reader reaches of the conversation and its machine. */
export function useReach(session: SessionId, conversation: ConversationKey): Reach {
	const feed = useHeld(AgentConversation, { session, conversation }, NOTHING);
	const where = useConversationLocation(session, conversation);
	const chosen = where.kind === "ready" ? where.chosen : undefined;
	const machine = chosen?.machine;
	const files = useHeld(Files, machine === undefined ? undefined : { workspace: session, machine }, NOTHING);
	const image = feed.kind === "ready" ? feed.held.can.read?.image : undefined;
	return {
		image,
		files: files.kind === "ready" ? files.held.plain : undefined,
		folder: chosen?.folder,
		refused: {
			entry: feed.kind !== "loading" && image === undefined,
			file:
				(where.kind === "ready" ? machine === undefined : where.kind !== "loading") ||
				files.kind === "failed" ||
				files.kind === "unavailable",
		},
	};
}

/** Loads one image for as long as it is drawn, telling `onShown` each state; another `attempt` reads it again. */
export function PictureLoad(props: {
	readonly bytes: Bytes;
	readonly reach: Reach;
	readonly attempt: number;
	readonly onShown: (shown: Shown) => void;
}): null {
	const { bytes, reach, attempt } = props;
	const { overlap } = useAction();
	const tell = useEffectEvent(props.onShown);
	const load = useEffectEvent((signal: AbortSignal) =>
		overlap((ctx) => read(bytes, reach, withAbortSignal(signal, ctx))).then((result) =>
			result.kind === "done" ? result.value : failed("whyRefused"),
		),
	);
	const ready =
		bytes.kind === "missing" || (bytes.kind === "entry" ? reach.image : reach.files) !== undefined
			? "yes"
			: bytes.kind === "entry"
				? reach.refused.entry && "never"
				: reach.refused.file && "never";
	// biome-ignore lint/correctness/useExhaustiveDependencies: an attempt reads the same image again.
	useEffect(() => {
		tell(LOADING);
		if (ready === false) return;
		if (ready === "never") return tell(failed(bytes.kind === "entry" ? "whyRefused" : "whyNoMachine"));
		const abort = new AbortController();
		let src: string | undefined;
		void load(abort.signal).then((shown) => {
			if (shown.kind === "shown") src = shown.src;
			if (!abort.signal.aborted) return tell(shown);
			if (src !== undefined) URL.revokeObjectURL(src);
		});
		return () => {
			abort.abort();
			if (src !== undefined) URL.revokeObjectURL(src);
		};
	}, [ready, attempt, bytes.kind]);
	return null;
}

async function read(bytes: Bytes, { image, files }: Reach, ctx: Context): Promise<Shown> {
	if (bytes.kind === "missing") return failed("whyMissing");
	if (bytes.kind === "entry") {
		const { kind, entry, message, part, mimeType } = bytes;
		const kept = await image!({ kind, entry, message, part } as ImageRef, ctx);
		return drawn(new Blob([kept as Uint8Array<ArrayBuffer>], { type: mimeType }), null);
	}
	const { path } = bytes;
	const [info, { url }] = await Promise.all([
		files!.info({ path }, ctx),
		files!.download({ path, lasts: "once" }, ctx),
	]);
	const response = await fetch(url, { signal: ctx.abortSignal ?? null });
	if (!response.ok) return failed("whyRefused");
	const fetched = await response.blob();
	// A browser tells every other image type from its bytes.
	const type = /\.svg$/i.test(path) ? "image/svg+xml" : fetched.type;
	return drawn(new Blob([fetched], { type }), info.modified);
}

async function drawn(blob: Blob, modified: number | null): Promise<Shown> {
	const src = URL.createObjectURL(blob);
	const picture = new Image();
	picture.src = src;
	try {
		await picture.decode();
	} catch {
		URL.revokeObjectURL(src);
		return failed("whyBroken");
	}
	return { kind: "shown", src, width: picture.naturalWidth, height: picture.naturalHeight, modified };
}
