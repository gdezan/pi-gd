// The sequence in the transcript: its images in order, each with its label and the call it came from.
import { Button } from "@earendil-works/elanor-react";
import { checkValue, lastName, type SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { UndoIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import {
	type ItemCall,
	PathChip,
	StepsPane,
	TranscriptEntryLink,
	useSessionSide,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useState } from "react";
import { type Item, Sequence } from "./contract.ts";
import { messages } from "./messages.ts";
import { type Bytes, PictureLoad, type Shown, useReach } from "./pictures.ts";
import { paired } from "./position.ts";
import { type Entry, Review, Thumb, useReview } from "./review.tsx";
import styles from "./sequence.module.css";

const LOADING: Shown = { kind: "loading" };

export function SequenceCard({ call }: { readonly call: ItemCall }) {
	const { details } = call;
	// Details an earlier version of the plugin kept draw nothing.
	if (details === undefined || checkValue(Sequence, details) !== undefined) return null;
	return <Card sequence={details as Sequence} session={call.session} />;
}

function Card({ sequence, session }: { readonly sequence: Sequence; readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const { title, items } = sequence;
	const reach = useReach(session, sequence.conversation as ConversationKey);
	const [shown, setShown] = useState<ReadonlyMap<number, Shown>>(new Map());
	const [attempts, setAttempts] = useState<ReadonlyMap<number, number>>(new Map());
	const { position, open, review } = useReview(`${session}/${sequence.call}`);

	const entries = items.map(
		(item, index): Entry => ({
			label: item.label,
			shown: shown.get(index) ?? LOADING,
			retry: () => setAttempts((now) => new Map(now).set(index, (now.get(index) ?? 0) + 1)),
			provenance: (
				<Provenance conversation={sequence.conversation as ConversationKey} item={item} session={session}>
					{shown.get(index)}
				</Provenance>
			),
		}),
	);
	return (
		<section aria-label={title} className={styles.card} data-image-sequence="">
			{items.map((item, index) => (
				<PictureLoad
					attempt={attempts.get(index) ?? 0}
					bytes={bytesOf(item)}
					// biome-ignore lint/suspicious/noArrayIndexKey: a sequence never changes once it is shown.
					key={index}
					onShown={(next) => setShown((now) => new Map(now).set(index, next))}
					reach={reach}
				/>
			))}
			<header className={styles.head}>
				<h3 className={styles.title}>{title}</h3>
				<span className={styles.quiet}>{t("count", items.length)}</span>
				<span className={styles.gap} />
				{position.left ? (
					<Button
						className={styles.back}
						data-image-sequence-back=""
						density="compact"
						hierarchy="tertiary"
						iconStart={<UndoIcon />}
						onClick={() => open((now) => now, position.pan)}
					>
						{t("backTo", items[position.at]?.label ?? title)}
					</Button>
				) : null}
				<Button
					className={styles.outlined}
					data-image-sequence-compare=""
					density="compact"
					hierarchy="secondary"
					onClick={() => open((now) => paired(now))}
				>
					{t("compare")}
				</Button>
			</header>
			<ol className={styles.strip}>
				{entries.map(({ label, shown, provenance }, index) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: a sequence never changes once it is shown.
					<li className={styles.tile} data-image-sequence-item={shown.kind} key={index}>
						<button
							aria-label={t("openImage", index + 1, items.length, label)}
							className={styles.thumb}
							onClick={() => open((now) => ({ ...now, at: index, layout: "one" }))}
							type="button"
						>
							<Thumb shown={shown} />
						</button>
						<span className={styles.label} data-selectable="">
							<span className={styles.number}>{index + 1}</span>
							{label}
						</span>
						{provenance}
					</li>
				))}
			</ol>
			<Review {...review} entries={entries} title={title} />
		</section>
	);
}

/** Where an image came from: its call or message, and its file. */
function Provenance(props: {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	readonly item: Item;
	readonly children: Shown | undefined;
}) {
	const { t } = useMessages(messages);
	const side = useSessionSide();
	const { session, conversation, item, children: shown } = props;
	const { source, path } = item;
	return (
		<span className={styles.from}>
			{source === null ? (
				<span>{t("noSource")}</span>
			) : source.kind === "message" ? (
				<TranscriptEntryLink conversation={conversation} entry={source.entry as never} session={session}>
					{(href) => (
						<a aria-label={t("openMessage")} className={styles.link} data-image-sequence-source="" href={href}>
							{t("sourceMessage")}
						</a>
					)}
				</TranscriptEntryLink>
			) : side === undefined ? (
				<span>{t("sourceCall", source.tool)}</span>
			) : (
				<button
					aria-label={t("openCall", source.tool)}
					className={styles.link}
					data-image-sequence-source=""
					onClick={() => side.open(StepsPane, { conversation, run: source.call, step: source.call })}
					type="button"
				>
					{t("sourceCall", source.tool)}
				</button>
			)}
			{path === null ? null : <FileChip path={path} />}
			{shown?.kind === "shown" && item.picture.kind === "file" && shown.modified !== item.picture.modified ? (
				<span className={styles.warm}>{t("fileChanged")}</span>
			) : null}
		</span>
	);
}

/** The file an image is, opening beside the conversation. */
export function FileChip({ path }: { readonly path: string }) {
	return (
		<span className={styles.file} data-image-sequence-file="" title={path}>
			<PathChip label={lastName(path)} path={path} />
		</span>
	);
}

function bytesOf({ picture, path }: Item): Bytes {
	if (picture.kind !== "file") return picture;
	return path === null ? { kind: "missing" } : { kind: "file", path };
}
