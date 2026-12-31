// The sequence over the whole page: one image or two beside each other, whole or at their own pixels, and all of them in
// a strip to step through.
import { Button, IconButton, Modal, SegmentedControl } from "@earendil-works/elanor-react";
import {
	ChevronLeftIcon,
	ChevronRightIcon,
	CloseIcon,
	useMessages,
	usePageSlot,
	useSheet,
} from "@earendil-works/pi-roam/v1/web";
import { CommandScopeProvider, useOverlayCommandScope } from "@earendil-works/pi-roam/v1/web/kit";
import { type KeyboardEvent, type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef } from "react";
import { messages } from "./messages.ts";
import type { Shown } from "./pictures.ts";
import { chosen, type Pan, type Position, PositionOf, paired, START, stepped } from "./position.ts";
import styles from "./sequence.module.css";

/** What is drawn of one image. */
export type Entry = {
	readonly label: string;
	readonly shown: Shown;
	readonly retry: () => void;
	readonly provenance: ReactNode;
};

type Props = {
	readonly title: string;
	readonly entries: readonly Entry[];
	readonly position: Position;
	/** The region in sight, which both images of a pair share. */
	readonly pan: RefObject<Pan>;
	readonly onPosition: (next: (now: Position) => Position) => void;
	readonly onClose: () => void;
};

const REVIEW = "review";

/**
 * A review over the page, its position kept under `key` while the person looks at a source: `open` it with a change of
 * position, from a region in sight; `left` says the person went to a source from it.
 */
export function useReview(key: string) {
	const sheet = useSheet();
	const [position, setPosition] = usePageSlot(PositionOf, key);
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
	const onClose = () => {
		closed.current = true;
		sheet.close();
	};
	return {
		position,
		open,
		/** What `Review` takes besides its title and entries. */
		review: { open: sheet.isOpen(REVIEW), position, pan, onPosition: setPosition, onClose },
	};
}

export function Review({ open, ...props }: Props & { readonly open: boolean }) {
	return (
		<Modal.Root onOpenChange={(next) => next || props.onClose()} open={open}>
			<Modal.Portal>
				<Modal.Backdrop className={styles.backdrop} />
				<Modal.Viewport className={styles.viewport}>
					<Popup {...props} />
				</Modal.Viewport>
			</Modal.Portal>
		</Modal.Root>
	);
}

function Popup({ title, entries, position, pan, onPosition }: Props) {
	const { t } = useMessages(messages);
	const scope = useOverlayCommandScope();
	const { at, other, side, layout, size } = position;
	const start = useRef<HTMLDivElement>(null);
	const panes = useRef<HTMLDivElement>(null);
	const strip = useRef<HTMLOListElement>(null);
	const drawn = layout === "one" ? [at] : side === "start" ? [at, other] : [other, at];
	const step = (by: 1 | -1) => onPosition((now) => stepped(now, by, entries.length));
	const can = (by: 1 | -1) => stepped(position, by, entries.length) !== position;

	useEffect(() => {
		strip.current?.children[at]?.scrollIntoView({ block: "nearest", inline: "nearest" });
	}, [at]);

	const keys = (event: KeyboardEvent) => {
		// Arrows scroll an image at its own pixels, and move between the choices of a control.
		if ((event.target as Element).closest(`[role=group], [role=radiogroup], .${styles.scroll}`)) return;
		if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
		event.preventDefault();
		step(event.key === "ArrowLeft" ? -1 : 1);
	};
	const sides = () => panes.current?.querySelectorAll<HTMLElement>(`.${styles.scroll}`) ?? [];
	const together = (from: HTMLElement) => {
		pan.current = panOf(from, pan.current);
		for (const pane of sides()) if (pane !== from) show(pane, pan.current);
	};
	// An image that comes into its side, also after it loaded, shows the region the person was looking at.
	const sight = drawn.map((index) => `${index}:${entries[index]!.shown.kind}`).join();
	// biome-ignore lint/correctness/useExhaustiveDependencies: the images in sight and their size say when.
	useLayoutEffect(() => {
		for (const pane of sides()) show(pane, pan.current);
	}, [sight, size]);

	return (
		<Modal.Popup
			className={styles.review}
			data-image-review={layout}
			initialFocus={start}
			onKeyDown={keys}
			ref={scope.ref}
		>
			<CommandScopeProvider scope={scope}>
				<header className={styles.bar} ref={start} tabIndex={-1}>
					<Modal.Title className={styles.title}>{title}</Modal.Title>
					<span aria-live="polite" className={styles.quiet} data-image-review-position="">
						{t("position", at + 1, entries.length)}
					</span>
					<span className={styles.gap} />
					{entries.length < 2 ? null : (
						<SegmentedControl.Root<Position["layout"]>
							aria-label={t("layout")}
							density="compact"
							onValueChange={([next]) => {
								if (next === "one") onPosition((now) => ({ ...now, layout: "one" }));
								else if (next === "pair") onPosition(paired);
							}}
							value={[layout]}
						>
							<SegmentedControl.Item data-image-review-one="" value="one">
								{t("one")}
							</SegmentedControl.Item>
							<SegmentedControl.Item data-image-review-pair="" value="pair">
								{t("compare")}
							</SegmentedControl.Item>
						</SegmentedControl.Root>
					)}
					<SegmentedControl.Root<Position["size"]>
						aria-label={t("size")}
						density="compact"
						onValueChange={([next]) => {
							if (next !== undefined) onPosition((now) => ({ ...now, size: next }));
						}}
						value={[size]}
					>
						<SegmentedControl.Item data-image-review-fit="" value="fit">
							{t("fit")}
						</SegmentedControl.Item>
						<SegmentedControl.Item data-image-review-full="" value="full">
							{t("full")}
						</SegmentedControl.Item>
					</SegmentedControl.Root>
					<Modal.Close
						render={
							<IconButton aria-label={t("close")} density="compact" hierarchy="tertiary">
								<CloseIcon />
							</IconButton>
						}
					/>
				</header>
				<div className={styles.panes} data-layout={layout} ref={panes}>
					{drawn.map((index, place) => {
						const { label, shown, retry, provenance } = entries[index]!;
						return (
							// biome-ignore lint/suspicious/noArrayIndexKey: a side keeps its scroll while its image changes.
							<figure className={styles.pane} data-active={layout === "pair" && index === at} key={place}>
								<figcaption className={styles.caption}>
									{layout === "pair" ? (
										<button
											aria-label={t("pick", label)}
											aria-pressed={index === at}
											className={styles.pick}
											onClick={() => onPosition((now) => chosen(now, index))}
											type="button"
										>
											<span className={styles.number}>{index + 1}</span>
											{label}
										</button>
									) : (
										<span className={styles.label} data-selectable="">
											<span className={styles.number}>{index + 1}</span>
											{label}
										</span>
									)}
									{provenance}
									{shown.kind === "shown" ? (
										<span className={styles.pixels}>{t("pixels", shown.width, shown.height)}</span>
									) : null}
								</figcaption>
								{shown.kind === "shown" ? (
									<div
										className={size === "full" ? styles.scroll : styles.fit}
										data-image-review-image={index}
										onScroll={size === "full" ? (event) => together(event.currentTarget) : undefined}
										tabIndex={size === "full" ? 0 : undefined}
									>
										<img alt={label} height={shown.height} src={shown.src} width={shown.width} />
									</div>
								) : (
									<div className={styles.empty} data-image-review-unavailable={index} aria-live="polite">
										<strong>{t(shown.kind === "loading" ? "loading" : "unavailable")}</strong>
										{shown.kind === "failed" ? (
											<>
												<span>{t(shown.why)}</span>
												{shown.why === "whyMissing" ? null : (
													<Button density="compact" hierarchy="secondary" onClick={retry}>
														{t("retry")}
													</Button>
												)}
											</>
										) : null}
									</div>
								)}
							</figure>
						);
					})}
				</div>
				<footer className={styles.foot}>
					<IconButton
						aria-label={t("previous")}
						data-image-review-previous=""
						density="compact"
						disabled={!can(-1)}
						hierarchy="tertiary"
						onClick={() => step(-1)}
					>
						<ChevronLeftIcon />
					</IconButton>
					<ol className={styles.film} ref={strip}>
						{entries.map(({ label, shown }, index) => (
							// biome-ignore lint/suspicious/noArrayIndexKey: a sequence never changes once it is shown.
							<li key={index}>
								<button
									aria-current={index === at}
									aria-label={t("showImage", index + 1, entries.length, label)}
									className={styles.frame}
									data-beside={layout === "pair" && index === other}
									data-image-review-frame={index}
									onClick={() => onPosition((now) => chosen(now, index))}
									type="button"
								>
									<Thumb shown={shown} />
								</button>
							</li>
						))}
					</ol>
					<IconButton
						aria-label={t("next")}
						data-image-review-next=""
						density="compact"
						disabled={!can(1)}
						hierarchy="tertiary"
						onClick={() => step(1)}
					>
						<ChevronRightIcon />
					</IconButton>
				</footer>
			</CommandScopeProvider>
		</Modal.Popup>
	);
}

/** How far `pane` can scroll each way. */
const rangeOf = (pane: HTMLElement) => ({
	x: pane.scrollWidth - pane.clientWidth,
	y: pane.scrollHeight - pane.clientHeight,
});
/** A browser rounds where a pane stands to its pixels: less than one is no move. */
const moved = (from: number, to: number) => Math.abs(from - to) >= 1;

/** The region `pane` shows; a way it cannot scroll stays as `now` has it. */
function panOf(pane: HTMLElement, now: Pan): Pan {
	const { x, y } = rangeOf(pane);
	return {
		x: x > 0 && moved(pane.scrollLeft, now.x * x) ? pane.scrollLeft / x : now.x,
		y: y > 0 && moved(pane.scrollTop, now.y * y) ? pane.scrollTop / y : now.y,
	};
}

function show(pane: HTMLElement, pan: Pan): void {
	const { x, y } = rangeOf(pane);
	if (moved(pane.scrollLeft, pan.x * x)) pane.scrollLeft = pan.x * x;
	if (moved(pane.scrollTop, pan.y * y)) pane.scrollTop = pan.y * y;
}

export function Thumb({ shown }: { readonly shown: Shown }) {
	const { t } = useMessages(messages);
	if (shown.kind === "shown") return <img alt="" draggable={false} src={shown.src} />;
	return <span className={styles.none}>{t(shown.kind === "loading" ? "loading" : "unavailable")}</span>;
}
