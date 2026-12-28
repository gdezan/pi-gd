// A design's working directions, opened from the question that waits on them: the thread's widget over the whole page.
// Which direction is shown, and the switch between them, is the widget's own.
import { Button, IconButton, Modal } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { WidgetId } from "@earendil-works/pi-roam/v1/html-widgets";
import { CloseIcon, HostedView, useMessages, useSheet } from "@earendil-works/pi-roam/v1/web";
import { CommandScopeProvider, useOverlayCommandScope } from "@earendil-works/pi-roam/v1/web/kit";
import { type RefObject, useCallback, useRef, useState } from "react";
import chief from "./chief.module.css";
import { messages } from "./messages.ts";
import styles from "./visuals.module.css";

const VIEWER = "prototype";

type Opened = {
	readonly session: SessionId;
	readonly widget: WidgetId;
	/** The one they are asked about: the widget can have a newer one by now. */
	readonly version: number | undefined;
	readonly title: string;
};

export function Prototype(props: Opened) {
	const { t } = useMessages(messages);
	// A sheet of the page's history, so that a phone's Back closes it.
	const sheet = useSheet();
	const opener = useRef<HTMLButtonElement>(null);
	return (
		<>
			<Button
				className={chief.solid}
				data-chief-prototype=""
				data-gd-solid=""
				density="compact"
				hierarchy="primary"
				onClick={() => sheet.open(VIEWER)}
				ref={opener}
			>
				{t("tryPrototype")}
			</Button>
			<Modal.Root onOpenChange={(next) => (next ? sheet.open(VIEWER) : sheet.close())} open={sheet.isOpen(VIEWER)}>
				<Modal.Portal>
					<Modal.Backdrop className={styles.backdrop} />
					<Modal.Viewport className={styles.viewport}>
						<Viewer {...props} key={`${props.widget}:${props.version}`} opener={opener} />
					</Modal.Viewport>
				</Modal.Portal>
			</Modal.Root>
		</>
	);
}

function Viewer({
	session,
	widget,
	version,
	title,
	opener,
}: Opened & { readonly opener: RefObject<HTMLElement | null> }) {
	const { t } = useMessages(messages);
	const scope = useOverlayCommandScope();
	const start = useRef<HTMLElement>(null);
	const [piece, setPiece] = useState<readonly string[]>(version === undefined ? [] : [String(version)]);
	/** The keys that switch directions are heard in the widget's frame, so it gets the focus once it is there. */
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
			data-chief-prototype-viewer={widget}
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
					<HostedView
						onPiece={setPiece}
						piece={piece}
						target={{ kind: "thing", workspace: session, thing: widget }}
					/>
				</div>
			</CommandScopeProvider>
		</Modal.Popup>
	);
}
