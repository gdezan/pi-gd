// The sequence in the transcript: its images in order, each with its label and the call it came from.
import { Button } from "@earendil-works/elanor-react";
import { checkValue, lastName, type SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { UndoIcon, useMessages, usePageSlot, useSheet } from "@earendil-works/pi-roam/v1/web";
import {
	type ItemCall,
	PathChip,
	StepsPane,
	TranscriptEntryLink,
	useSessionSide,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useRef, useState } from "react";
import { type Item, Sequence } from "./contract.ts";
import { messages } from "./messages.ts";
import { PictureLoad, type Shown, useReach } from "./pictures.ts";
import { type Pan, type Position, PositionOf, paired, START } from "./position.ts";
import { type Entry, Review, Thumb } from "./review.tsx";
import styles from "./sequence.module.css";

const REVIEW = "review";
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
	const sheet = useSheet();
	const reach = useReach(session, sequence);
	const [shown, setShown] = useState<ReadonlyMap<number, Shown>>(new Map());
	const [attempts, setAttempts] = useState<ReadonlyMap<number, number>>(new Map());
	const [position, setPosition] = usePageSlot(PositionOf, `${session}/${sequence.call}`);
	const closed = useRef(false);
	// Follows every scroll, so it is drawn from only when the review opens.
	const pan = useRef<Pan>(START);
	const open = (change: (now: Position) => Position, from = START) => {
		pan.current = from;
		setPosition((now) => ({ ...change(now), left: false }));
		closed.current = false;
		// A source opened from the review takes the page there, which ends the review without a press on Close.
		sheet.open(REVIEW, {
			ended: () => closed.current || setPosition((now) => ({ ...now, pan: pan.current, left: true })),
		});
	};
	const close = () => {
		closed.current = true;
		sheet.close();
	};

	const entries = items.map(
		(item, index): Entry => ({
			item,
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
					item={item}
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
				{entries.map(({ item, shown, provenance }, index) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: a sequence never changes once it is shown.
					<li className={styles.tile} data-image-sequence-item={shown.kind} key={index}>
						<button
							aria-label={t("openImage", index + 1, items.length, item.label)}
							className={styles.thumb}
							onClick={() => open((now) => ({ ...now, at: index, layout: "one" }))}
							type="button"
						>
							<Thumb shown={shown} />
						</button>
						<span className={styles.label} data-selectable="">
							<span className={styles.number}>{index + 1}</span>
							{item.label}
						</span>
						{provenance}
					</li>
				))}
			</ol>
			<Review
				entries={entries}
				onClose={close}
				onPosition={setPosition}
				open={sheet.isOpen(REVIEW)}
				pan={pan}
				position={position}
				title={title}
			/>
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
			{path === null ? null : (
				<span className={styles.file} data-image-sequence-file="" title={path}>
					<PathChip label={lastName(path)} path={path} />
				</span>
			)}
			{shown?.kind === "shown" && shown.changed ? <span className={styles.warm}>{t("fileChanged")}</span> : null}
		</span>
	);
}
