// The images an answer names, drawn inside the answer, each right after the line of text that names it. Pi Roam has no
// part inside an answer's text, so the answer's foot (`AnswerFoot`, under every finished answer) reads its Markdown and
// places the images into the page's HTML of the answer above it. React keeps its own nodes there and leaves the added
// ones alone; a watch puts them back whenever the transcript draws the answer again.
import { resolvedPath, type SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import type { AnswerFootProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { type AnswerImages, imagesNamed, type Named } from "./answer-images.ts";
import { FileChip } from "./card.tsx";
import { messages } from "./messages.ts";
import { PictureLoad, type Shown, useReach } from "./pictures.ts";
import { type Entry, Review, useReview } from "./review.tsx";
import styles from "./sequence.module.css";

/** The page's elements of an answer's lines, as `imagesNamed` counts them: a loose list item's are its paragraphs. */
const LINES = "p, h1, h2, h3, h4, h5, h6, th, td, li:not(:has(> p))";

/** The answer's foot, after the images its answer names are placed in it. */
export function ImagesFoot(props: AnswerFootProps) {
	const { BuiltIn, answer } = props;
	const named = useMemo(() => imagesNamed(answer.markdown), [answer.markdown]);
	const [answerAt, setAnswerAt] = useState<AnswerAt>();
	const marker = useCallback(
		(node: HTMLElement | null) => setAnswerAt(node === null ? undefined : answerOf(node)),
		[],
	);
	if (named.images.length === 0) return <BuiltIn {...props} />;
	return (
		<>
			<span hidden ref={marker} />
			{answerAt === undefined ? null : <Images at={answerAt} answer={answer.key} named={named} />}
			<BuiltIn {...props} />
		</>
	);
}

/** Where an answer is drawn: its session and conversation, and its text's element. */
type AnswerAt = { readonly session: SessionId; readonly conversation: ConversationKey; readonly text: HTMLElement };

function answerOf(node: HTMLElement): AnswerAt | undefined {
	const text = node.closest("[data-transcript-answer]")?.querySelector<HTMLElement>("[data-transcript-markdown]");
	const conversation = node.closest<HTMLElement>("[data-transcript]")?.dataset.transcript;
	const host = node.closest<HTMLElement>("[data-coding-session], [data-transcript-session]");
	const session = host?.dataset.codingSession ?? host?.dataset.transcriptSession;
	if (!text || conversation === undefined || session === undefined) return undefined;
	return { session: session as SessionId, conversation: conversation as ConversationKey, text };
}

function Images({
	at,
	answer,
	named,
}: {
	readonly at: AnswerAt;
	readonly answer: string;
	readonly named: AnswerImages;
}) {
	const { t } = useMessages(messages);
	const { session, conversation, text } = at;
	const reach = useReach(session, conversation);
	const { folder } = reach;
	const images = useMemo(() => {
		if (folder === undefined) return [];
		const byPath = new Map<string, Named>();
		for (const image of named.images) {
			const path = resolvedPath(folder, image.path);
			if (path !== undefined && !byPath.has(path)) byPath.set(path, { ...image, path });
		}
		return [...byPath.values()];
	}, [named, folder]);
	const [shown, setShown] = useState<ReadonlyMap<number, Shown>>(new Map());
	const { open, review } = useReview(`${session}/${conversation}/${answer}`);
	const boxes = useBoxes(
		text,
		named.lines,
		images.flatMap(({ line }, index) => (shown.get(index)?.kind === "failed" ? [] : [line])),
	);

	// Only images that load are drawn, so the review steps through those alone.
	const drawn = [...images.keys()].filter((index) => shown.get(index)?.kind === "shown");
	const entries = drawn.map(
		(index): Entry => ({
			label: images[index]!.label,
			shown: shown.get(index)!,
			retry: () => {},
			provenance: (
				<span className={styles.from}>
					<FileChip path={images[index]!.path} />
				</span>
			),
		}),
	);
	return (
		<>
			{images.map(({ path }, index) => (
				<PictureLoad
					attempt={0}
					bytes={{ kind: "file", path }}
					key={path}
					onShown={(next) => setShown((now) => new Map(now).set(index, next))}
					reach={reach}
				/>
			))}
			{boxes.map(([line, box]) =>
				createPortal(
					images.map(({ label, line: named }, index) => {
						const state = shown.get(index);
						if (named !== line || state?.kind === "failed") return null;
						const place = drawn.indexOf(index);
						return state?.kind === "shown" ? (
							<button
								aria-label={t("openImage", place + 1, drawn.length, label)}
								className={styles.inlineImage}
								data-image-sequence-inline-image=""
								// biome-ignore lint/suspicious/noArrayIndexKey: an answer's images never change.
								key={index}
								onClick={() => open((now) => ({ ...now, at: place, layout: "one" }))}
								type="button"
							>
								<img alt={label} draggable={false} height={state.height} src={state.src} width={state.width} />
							</button>
						) : (
							// biome-ignore lint/suspicious/noArrayIndexKey: an answer's images never change.
							<span aria-label={t("loading")} className={styles.inlineLoading} key={index} role="img" />
						);
					}),
					box,
					String(line),
				),
			)}
			<Review {...review} entries={entries} title={t("answerImages")} />
		</>
	);
}

/**
 * One element for each line of `named`, kept right after that line in `text` (in a list item, before its nested list; in
 * a table cell, at its end) for as long as the line is named. Should the page's lines not be the `lines` the Markdown
 * has, they all go after the text.
 */
function useBoxes(
	text: HTMLElement,
	lines: number,
	named: readonly number[],
): readonly (readonly [number, HTMLElement])[] {
	const made = useRef(new Map<number, HTMLElement>()).current;
	const boxes = [...new Set(named)].map((line) => {
		let box = made.get(line);
		if (box === undefined) {
			box = document.createElement("div");
			box.className = styles.inline!;
			box.dataset.imageSequenceInline = String(line);
			made.set(line, box);
		}
		return [line, box] as const;
	});
	const key = boxes.map(([line]) => line).join();
	// biome-ignore lint/correctness/useExhaustiveDependencies: `key` names the boxes.
	useLayoutEffect(() => {
		const place = () => {
			const found = text.querySelectorAll<HTMLElement>(LINES);
			for (const [line, box] of boxes) {
				const at = found.length === lines ? found[line] : undefined;
				if (at === undefined) {
					if (box.parentElement !== text) text.append(box);
				} else if (at.tagName === "LI") {
					const nested = at.querySelector(":scope > ul, :scope > ol");
					if (nested === null ? at.lastChild !== box : nested.previousSibling !== box)
						at.insertBefore(box, nested);
				} else if (at.tagName === "TD" || at.tagName === "TH") {
					if (at.lastChild !== box) at.append(box);
				} else if (at.nextSibling !== box) at.after(box);
			}
		};
		place();
		const watch = new MutationObserver(place);
		watch.observe(text, { childList: true, subtree: true });
		return () => {
			watch.disconnect();
			for (const [, box] of boxes) box.remove();
		};
	}, [text, lines, key]);
	return boxes;
}
