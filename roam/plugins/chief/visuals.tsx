// The pictures and videos a report shows its work with: frames on a ticket's card, and a viewer over the whole page.
import { IconButton, Modal, SegmentedControl } from "@earendil-works/elanor-react";
import {
	ChevronLeftIcon,
	ChevronRightIcon,
	CloseIcon,
	useAction,
	useMessages,
	useNarrowViewport,
	useSheet,
} from "@earendil-works/pi-roam/v1/web";
import { CommandScopeProvider, useOverlayCommandScope } from "@earendil-works/pi-roam/v1/web/kit";
import { type KeyboardEvent, type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import chief from "./chief.module.css";
import type { DesignRound, ProofFile, ReportVisual, Ticket } from "./contract.ts";
import { answerOf, approvedRounds, mediaOf } from "./design-rounds.ts";
import { messages } from "./messages.ts";
import type { HeldChief } from "./page-state.ts";
import styles from "./visuals.module.css";

/** How many visuals a card shows before the rest is left to the viewer. */
const ON_CARD = 4;
const VIEWER = "viewer";

type Side = "before" | "after";
type Sides = Side | "both";
export type Proof = {
	readonly urls?: Readonly<Record<string, string>>;
	readonly error?: string;
	/** Asks for new addresses: each one lasts a day. */
	readonly renew: () => void;
};

/** Whether a viewer over the page is open. */
export function useViewer(name: string, inPopup: boolean) {
	// A sheet of the page's history, so that a phone's Back closes it.
	const sheet = useSheet();
	const [overPopup, setOverPopup] = useState(false);
	const setOpen = (next: boolean) => {
		if (inPopup) setOverPopup(next);
		else if (next) sheet.open(name);
		else sheet.close();
	};
	return [inPopup ? overPopup : sheet.isOpen(name), setOpen] as const;
}

export function useProof(held: HeldChief, ticket: Ticket): Proof {
	const { overlap } = useAction(held);
	const { read } = held.can;
	const { id } = ticket;
	const files = mediaOf(ticket)
		.map((file) => file.id)
		.join();
	const [asked, setAsked] = useState(0);
	const [answer, setAnswer] = useState<Omit<Proof, "renew">>({});
	// biome-ignore lint/correctness/useExhaustiveDependencies: new files need addresses too, and `asked` asks again.
	useEffect(() => {
		let current = true;
		void overlap((ctx) => read!.proofUrls({ taskId: id }, ctx)).then((result) => {
			if (current) setAnswer(result.kind === "done" ? { urls: result.value } : { error: result.error });
		});
		return () => {
			current = false;
		};
	}, [read, overlap, id, files, asked]);
	return {
		...answer,
		renew: () => {
			setAnswer({});
			setAsked((now) => now + 1);
		},
	};
}

type MediaProps = {
	readonly file: ProofFile;
	readonly proof: Proof;
	/** `play`: with controls, and playing from the start. */
	readonly video: "still" | "controls" | "play";
	readonly label?: string;
	/** Around the picture or video, once there is an address to load it from. */
	readonly around: (media: ReactNode) => ReactNode;
};

/** One file in a box that keeps its size, which says so while it loads and why where it can't be shown. */
function Media(props: MediaProps) {
	const src = props.proof.urls?.[props.file.id];
	return <Loaded {...props} key={src} src={src} />;
}

function Loaded({ file, proof, video, label, around, src }: MediaProps & { readonly src: string | undefined }) {
	const { t } = useMessages(messages);
	const [state, setState] = useState<"loading" | "shown" | "broken" | "unplayable">("loading");
	const shown = () => setState("shown");
	/** A video whose bytes arrive is one this browser can't play; else its address no longer answers. */
	const videoFailed = () =>
		void fetch(src!, { headers: { range: "bytes=0-0" } })
			.then(
				({ ok }) => ok,
				() => false,
			)
			.then((reached) => setState(reached ? "unplayable" : "broken"));
	const failure =
		proof.error ??
		(state === "broken"
			? t(file.kind === "video" ? "videoBroken" : "pictureBroken")
			: state === "unplayable"
				? t("videoUnplayable")
				: undefined);
	if (failure !== undefined)
		return (
			<div aria-live="polite" className={styles.told} data-chief-media="failed">
				<span>{failure}</span>
				{state === "unplayable" ? null : (
					<button
						className={chief.act}
						data-chief-proof-retry=""
						data-look="line"
						onClick={proof.renew}
						type="button"
					>
						{t("retry")}
					</button>
				)}
			</div>
		);
	return (
		<>
			{state === "loading" ? (
				<span className={styles.told} data-chief-media="loading">
					{t("loading")}
				</span>
			) : null}
			{src === undefined
				? null
				: around(
						file.kind === "picture" ? (
							<img
								alt={label ?? ""}
								draggable={false}
								onError={() => setState("broken")}
								onLoad={shown}
								src={src}
							/>
						) : (
							<video
								aria-label={label}
								autoPlay={video === "play"}
								controls={video !== "still"}
								muted
								onError={videoFailed}
								onLoadedMetadata={shown}
								playsInline
								preload={video === "still" ? "metadata" : "auto"}
								src={video === "still" ? `${src}#t=0.1` : src}
								tabIndex={video === "still" ? -1 : undefined}
							/>
						),
					)}
		</>
	);
}

/** What stands beside the work, and what the two are called: it before the work, or the design it was built by. */
const besideOf = ({ before, design }: ReportVisual) =>
	design === undefined
		? ({
				other: before,
				words: { before: "before", after: "after" },
				opens: { before: "openBefore", after: "openAfter" },
			} as const)
		: ({
				other: design.file,
				words: { before: "theDesign", after: "built" },
				opens: { before: "openDesign", after: "openBuilt" },
			} as const);

/** How both sides of a comparison with the design were taken. */
function View({ design, designs }: Pick<ReportVisual, "design"> & Pick<GalleryProps, "designs">) {
	const { t } = useMessages(messages);
	if (design === undefined) return null;
	const view = t("viewOf", design.width, design.height, design.state);
	const of = designs?.get(design.round);
	return (
		<>
			{of === undefined ? null : (
				<span className={styles.view} data-chief-view-of={design.round}>
					{t("besideDesignOf", answerOf(of)!.choice, of.question)}
				</span>
			)}
			<span className={styles.view} data-chief-view="">
				{design.steps === undefined ? view : t("viewAfter", view, design.steps)}
			</span>
		</>
	);
}

type VisualsProps = {
	readonly held: HeldChief;
	readonly ticket: Ticket;
	/** Inside a popup, which closes when the page goes back: the viewer must not add to the page's history there. */
	readonly inPopup?: boolean;
};

/** What a report shows of the work; nothing where it shows nothing. */
export function Visuals(props: VisualsProps) {
	const visuals = props.ticket.latestReport?.visuals;
	return visuals === undefined || visuals.length === 0 ? null : <WithProof {...props} visuals={visuals} />;
}

function WithProof({ held, ticket, ...shown }: VisualsProps & Pick<GalleryProps, "visuals">) {
	const approved = approvedRounds(ticket);
	const designs = approved.length > 1 ? new Map(approved.map((round) => [round.id, round])) : undefined;
	return <Gallery {...shown} designs={designs} proof={useProof(held, ticket)} />;
}

type GalleryProps = {
	readonly visuals: readonly ReportVisual[];
	/** The approved designs by their rounds, where a view has to say which of several it stands beside. */
	readonly designs?: ReadonlyMap<string, DesignRound> | undefined;
	readonly proof: Proof;
	readonly inPopup?: boolean;
};

export function Gallery({ visuals, designs, proof, inPopup = false }: GalleryProps) {
	const { t } = useMessages(messages);
	const [viewing, setViewing] = useViewer(VIEWER, inPopup);
	const narrow = useNarrowViewport();
	const opener = useRef<HTMLElement>(null);
	const [at, setAt] = useState(0);
	const [sides, setSides] = useState<Sides>("both");
	const open = (index: number, button: HTMLElement, side: Side = "after") => {
		opener.current = button;
		setAt(index);
		setSides(narrow ? side : "both");
		setViewing(true);
	};
	const shown = visuals.slice(0, ON_CARD);
	const oneSingle = shown.filter((visual) => besideOf(visual).other === undefined).length === 1;
	const frame = (
		index: number,
		file: ProofFile,
		caption: string,
		side?: Side,
		opens = besideOf(shown[index]!).opens,
	) => (
		<div className={styles.frame} data-chief-frame={side ?? "only"}>
			<Media
				around={(media) => (
					<button
						aria-label={t(side === undefined ? "openVisual" : opens[side], caption)}
						className={styles.open}
						onClick={(event) => open(index, event.currentTarget, side)}
						type="button"
					>
						{media}
						{file.kind === "video" ? <PlaySign /> : null}
					</button>
				)}
				file={file}
				proof={proof}
				video="still"
			/>
		</div>
	);
	return (
		<div className={styles.visuals} data-chief-visuals="">
			<div className={styles.grid}>
				{shown.map((visual, index) => {
					const { caption, file, design } = visual;
					const { other, words } = besideOf(visual);
					return (
						<figure
							className={styles.figure}
							data-chief-beside={design === undefined ? undefined : "design"}
							data-chief-visual={other === undefined ? "single" : "pair"}
							data-wide={other !== undefined || oneSingle ? "" : undefined}
							key={file.id}
						>
							{other === undefined ? (
								frame(index, file, caption)
							) : (
								<div className={styles.sides}>
									<div className={styles.side}>
										<span className={styles.tag}>{t(words.before)}</span>
										{frame(index, other, caption, "before")}
									</div>
									<div className={styles.side}>
										<span className={styles.tag}>{t(words.after)}</span>
										{frame(index, file, caption, "after")}
									</div>
								</div>
							)}
							<figcaption data-selectable="">
								{caption}
								<View design={design} designs={designs} />
							</figcaption>
						</figure>
					);
				})}
			</div>
			{visuals.length > ON_CARD ? (
				<button
					className={chief.act}
					data-chief-all=""
					data-look="line"
					onClick={(event) => open(ON_CARD, event.currentTarget)}
					type="button"
				>
					{t("allVisuals", visuals.length)}
				</button>
			) : null}
			<Modal.Root onOpenChange={setViewing} open={viewing}>
				<Modal.Portal>
					<Modal.Backdrop className={styles.backdrop} />
					<Modal.Viewport className={styles.viewport}>
						<Viewer
							at={Math.min(at, visuals.length - 1)}
							designs={designs}
							onAt={setAt}
							onSides={setSides}
							opener={opener}
							proof={proof}
							sides={sides}
							visuals={visuals}
						/>
					</Modal.Viewport>
				</Modal.Portal>
			</Modal.Root>
		</div>
	);
}

const PlaySign = () => (
	<svg aria-hidden="true" className={styles.play} viewBox="0 0 36 36">
		<circle cx="18" cy="18" r="17.5" />
		<path d="m14.5 11.5 10 6.5-10 6.5z" />
	</svg>
);

function Viewer({
	visuals,
	designs,
	proof,
	at,
	sides,
	onAt,
	onSides,
	opener,
}: Pick<GalleryProps, "designs"> & {
	readonly visuals: readonly ReportVisual[];
	readonly proof: Proof;
	readonly at: number;
	readonly sides: Sides;
	readonly onAt: (at: number) => void;
	readonly onSides: (sides: Sides) => void;
	readonly opener: RefObject<HTMLElement | null>;
}) {
	const { t } = useMessages(messages);
	const scope = useOverlayCommandScope();
	const start = useRef<HTMLElement>(null);
	const stage = useRef<HTMLDivElement>(null);
	/** The picture at its own pixel size, by the file that is in sight. */
	const [full, setFull] = useState<string>();
	const visual = visuals[at]!;
	const { caption, file, design } = visual;
	const { other: before, words } = besideOf(visual);
	const own = full === file.id;
	const step = (by: 1 | -1) => onAt((at + by + visuals.length) % visuals.length);
	const panes: readonly (readonly [Side, ProofFile])[] =
		before === undefined
			? [["after", file]]
			: [
					["before", before],
					["after", file],
				];
	const seen = before === undefined ? "after" : sides;

	// A video out of sight must not go on playing.
	useEffect(() => {
		if (seen === "both") return;
		for (const video of stage.current?.querySelectorAll("video") ?? [])
			if (video.closest("[data-chief-pane]")?.getAttribute("data-chief-pane") !== seen) video.pause();
	}, [seen]);

	const keys = (event: KeyboardEvent) => {
		if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
		// Arrows seek a video, scroll a picture at its own size and move between the choices of a control.
		if ((event.target as Element).closest("video, [role=group], [role=radiogroup]")) return;
		if (own && stage.current?.contains(event.target as Node)) return;
		event.preventDefault();
		step(event.key === "ArrowLeft" ? -1 : 1);
	};

	return (
		<Modal.Popup
			className={styles.viewer}
			data-chief-viewer={at + 1}
			finalFocus={opener}
			initialFocus={start}
			onKeyDown={keys}
			ref={scope.ref}
		>
			<CommandScopeProvider scope={scope}>
				<header className={styles.bar} ref={start} tabIndex={-1}>
					<Modal.Title className={styles.caption} data-selectable="">
						{caption}
						<View design={design} designs={designs} />
					</Modal.Title>
					{before === undefined ? null : (
						<SegmentedControl.Root<Sides>
							aria-label={t("compareSides")}
							className={styles.segments}
							density="compact"
							onValueChange={([next]) => {
								if (next !== undefined) onSides(next);
							}}
							value={[sides]}
						>
							<SegmentedControl.Item data-chief-sides="before" value="before">
								{t(words.before)}
							</SegmentedControl.Item>
							<SegmentedControl.Item data-chief-sides="after" value="after">
								{t(words.after)}
							</SegmentedControl.Item>
							<SegmentedControl.Item data-chief-sides="both" value="both">
								{t("bothSides")}
							</SegmentedControl.Item>
						</SegmentedControl.Root>
					)}
					<Modal.Close
						render={
							<IconButton aria-label={t("close")} className={styles.icon} density="compact" hierarchy="tertiary">
								<CloseIcon />
							</IconButton>
						}
					/>
				</header>
				<div className={styles.stage} data-sides={seen} key={at} ref={stage}>
					{panes.map(([side, shown]) => (
						<div
							className={styles.pane}
							data-chief-pane={side}
							data-off={seen !== "both" && seen !== side ? "" : undefined}
							key={side}
						>
							{seen === "both" ? <span className={styles.tag}>{t(words[side])}</span> : null}
							<div
								className={own ? styles.scroll : styles.fit}
								onScroll={(event) => {
									const from = event.currentTarget;
									for (const other of stage.current!.querySelectorAll<HTMLElement>(`.${styles.scroll}`))
										if (other !== from) other.scrollTo(from.scrollLeft, from.scrollTop);
								}}
							>
								<Media
									around={(media) =>
										shown.kind === "video" ? (
											media
										) : (
											<button
												aria-label={t(own ? "fitScreen" : "fullSize")}
												aria-pressed={own}
												className={styles.zoom}
												onClick={() => setFull(own ? undefined : file.id)}
												type="button"
											>
												{media}
											</button>
										)
									}
									file={shown}
									label={before === undefined ? caption : `${t(words[side])}: ${caption}`}
									proof={proof}
									video={before === undefined ? "play" : "controls"}
								/>
							</div>
						</div>
					))}
				</div>
				{visuals.length === 1 ? null : (
					<footer className={styles.foot}>
						<IconButton
							aria-label={t("previousVisual")}
							className={styles.icon}
							data-chief-previous=""
							density="compact"
							hierarchy="tertiary"
							onClick={() => step(-1)}
						>
							<ChevronLeftIcon />
						</IconButton>
						<span aria-live="polite" data-chief-position="">
							{t("visualAt", at + 1, visuals.length)}
						</span>
						<IconButton
							aria-label={t("nextVisual")}
							className={styles.icon}
							data-chief-next=""
							density="compact"
							hierarchy="tertiary"
							onClick={() => step(1)}
						>
							<ChevronRightIcon />
						</IconButton>
					</footer>
				)}
			</CommandScopeProvider>
		</Modal.Popup>
	);
}
