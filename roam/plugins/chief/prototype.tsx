// A design's working directions over the whole page: the thread's widget from the question that waits on them, and the
// server's own copy of a round once it was asked about. Which direction is shown, and the switch between them, is the
// prototype's own.
import { Button, IconButton, Modal } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { WidgetId } from "@earendil-works/pi-roam/v1/html-widgets";
import { CloseIcon, ErrorLine, HostedView, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { CommandScopeProvider, useOverlayCommandScope } from "@earendil-works/pi-roam/v1/web/kit";
import { type ReactNode, type RefObject, useCallback, useEffect, useRef, useState } from "react";
import chief from "./chief.module.css";
import type { DesignRound, Ticket } from "./contract.ts";
import { PAGE_FRAME, PAGE_READY } from "./design-page.ts";
import { messages } from "./messages.ts";
import type { HeldChief } from "./page-state.ts";
import styles from "./visuals.module.css";
import { useViewer } from "./visuals.tsx";

const VIEWER = "prototype";

type Opened = {
	readonly session: SessionId;
	readonly widget: WidgetId;
	/** The one they are asked about: the widget can have a newer one by now. */
	readonly version: number | undefined;
	readonly title: string;
};

export function Prototype({ title, ...props }: Opened) {
	const { t } = useMessages(messages);
	const [open, setOpen] = useViewer(VIEWER, false);
	const opener = useRef<HTMLButtonElement>(null);
	return (
		<>
			<Button
				className={chief.solid}
				data-chief-prototype=""
				data-gd-solid=""
				density="compact"
				hierarchy="primary"
				onClick={() => setOpen(true)}
				ref={opener}
			>
				{t("tryPrototype")}
			</Button>
			<Viewer name={props.widget} onOpen={setOpen} open={open} opener={opener} title={title}>
				<Live {...props} key={`${props.widget}:${props.version}`} />
			</Viewer>
		</>
	);
}

function Live({ session, widget, version }: Omit<Opened, "title">) {
	const [piece, setPiece] = useState<readonly string[]>(version === undefined ? [] : [String(version)]);
	return <HostedView onPiece={setPiece} piece={piece} target={{ kind: "thing", workspace: session, thing: widget }} />;
}

type SavedProps = {
	readonly held: HeldChief;
	readonly ticket: Ticket;
	readonly page: NonNullable<DesignRound["page"]>;
	/** The place, from 1, of the direction it opens on; none: the first. */
	readonly place?: number | undefined;
	readonly label: string;
	/** What a screen reader says of the button, where its label alone does not tell which one it is. */
	readonly name?: string | undefined;
	readonly inPopup?: boolean | undefined;
};

/** The button that opens what a person was shown, whatever became of the thread's widget. */
export function SavedPrototype({ page, label, name, inPopup = false, ...props }: SavedProps) {
	const [open, setOpen] = useViewer(VIEWER, inPopup);
	const opener = useRef<HTMLButtonElement>(null);
	return (
		<>
			<button
				aria-label={name}
				className={chief.act}
				data-chief-saved-prototype={page.id}
				data-look="line"
				onClick={() => setOpen(true)}
				ref={opener}
				type="button"
			>
				{label}
			</button>
			<Viewer name={page.id} onOpen={setOpen} open={open} opener={opener} title={props.ticket.title}>
				<Saved {...props} page={page} />
			</Viewer>
		</>
	);
}

function Saved({ held, ticket, page, place }: Pick<SavedProps, "held" | "ticket" | "page" | "place">) {
	const { t } = useMessages(messages);
	const { overlap } = useAction(held);
	const { read } = held.can;
	const frame = useRef<HTMLIFrameElement>(null);
	const [error, setError] = useState<string>();
	const { id: taskId } = ticket;
	const { id: file } = page;
	useEffect(() => {
		let current = true;
		const html = overlap((ctx) => read!.proofFile({ taskId, file }, ctx)).then((result) => {
			if (result.kind === "done") return new TextDecoder().decode(result.value.data);
			if (current) setError(result.error);
			return undefined;
		});
		const heard = async ({ source, data }: MessageEvent) => {
			const to = frame.current?.contentWindow;
			if (data !== PAGE_READY || !to || source !== to) return;
			const text = await html;
			// Its origin is its own, which no address names.
			if (current && text !== undefined) to.postMessage({ html: text }, "*");
		};
		addEventListener("message", heard);
		return () => {
			current = false;
			removeEventListener("message", heard);
		};
	}, [read, overlap, taskId, file]);
	if (error !== undefined) return <ErrorLine text={error} />;
	return (
		<iframe
			className={styles.page}
			ref={frame}
			referrerPolicy="no-referrer"
			// The server's answer sandboxes it too.
			sandbox="allow-scripts allow-modals"
			src={place === undefined ? PAGE_FRAME : `${PAGE_FRAME}?v=${place}`}
			title={t("savedPage")}
		/>
	);
}

function Viewer({
	open,
	onOpen,
	children,
	...shown
}: {
	readonly open: boolean;
	readonly onOpen: (open: boolean) => void;
	readonly name: string;
	readonly title: string;
	readonly opener: RefObject<HTMLElement | null>;
	readonly children: ReactNode;
}) {
	return (
		<Modal.Root onOpenChange={onOpen} open={open}>
			<Modal.Portal>
				<Modal.Backdrop className={styles.backdrop} />
				<Modal.Viewport className={styles.viewport}>
					<Stage {...shown}>{children}</Stage>
				</Modal.Viewport>
			</Modal.Portal>
		</Modal.Root>
	);
}

function Stage({
	name,
	title,
	opener,
	children,
}: {
	readonly name: string;
	readonly title: string;
	readonly opener: RefObject<HTMLElement | null>;
	readonly children: ReactNode;
}) {
	const { t } = useMessages(messages);
	const scope = useOverlayCommandScope();
	const start = useRef<HTMLElement>(null);
	/** The keys that switch directions are heard in the prototype's frame, so it gets the focus once it is there. */
	const stage = useCallback((at: HTMLElement | null) => {
		if (at === null) return undefined;
		const loaded = ({ target }: Event) => {
			if (target instanceof HTMLIFrameElement && document.activeElement === start.current) target.focus();
		};
		at.addEventListener("load", loaded, true);
		return () => at.removeEventListener("load", loaded, true);
	}, []);
	return (
		<Modal.Popup
			className={styles.viewer}
			data-chief-prototype-viewer={name}
			finalFocus={opener}
			initialFocus={start}
			ref={scope.ref}
		>
			<CommandScopeProvider scope={scope}>
				<header className={styles.bar} ref={start} tabIndex={-1}>
					<Modal.Title className={styles.caption} data-selectable="">
						{title}
					</Modal.Title>
					<Modal.Close
						render={
							<IconButton aria-label={t("close")} className={styles.icon} density="compact" hierarchy="tertiary">
								<CloseIcon />
							</IconButton>
						}
					/>
				</header>
				<div className={styles.hosted} ref={stage}>
					{children}
				</div>
			</CommandScopeProvider>
		</Modal.Popup>
	);
}
