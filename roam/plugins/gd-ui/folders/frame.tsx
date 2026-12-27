// The two folder dialogs' panel, the Commit dialog's, and the folder page they open over it.
import { Modal } from "@earendil-works/elanor-react";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { fromHome } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { Files } from "@earendil-works/pi-roam/v1/files";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import { CloseIcon, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useOpenCommandMenu } from "@earendil-works/pi-roam/v1/web/commands";
import { CommandScopeProvider, useOverlayCommandScope } from "@earendil-works/pi-roam/v1/web/kit";
import { type ReactNode, useEffect, useEffectEvent, useRef, useState } from "react";
import { cell, put } from "../cell.ts";
import { FolderPage } from "../folder-page.tsx";
import { messages } from "../messages.ts";
import type { MachineSeen } from "../session-feeds.tsx";
import styles from "./folders.module.css";
import panel from "./panel.module.css";
import { cx, Tool } from "./parts.tsx";

type FrameProps = {
	readonly title: string;
	readonly data?: Readonly<Record<`data-${string}`, string>>;
	/** Out of sight, with what it holds kept: the folder page is over it. */
	readonly hidden: boolean;
	/** The focus goes back to it. */
	readonly opener: HTMLElement | null;
	readonly onClose: () => void;
	readonly children: (close: () => void) => ReactNode;
};

export function Frame({ title, data, hidden, opener, onClose, children }: FrameProps) {
	const [open, setOpen] = useState(true);
	const close = () => setOpen(false);
	const { t } = useMessages(messages);
	const scope = useOverlayCommandScope();
	const start = useRef<HTMLDivElement>(null);
	const gone = useEffectEvent(onClose);
	// A pick on the folder page can close the dialog while it is out of sight, with no closing to wait for.
	useEffect(() => {
		if (!open && hidden) gone();
	}, [open, hidden]);
	return (
		<Modal.Root
			onOpenChange={setOpen}
			onOpenChangeComplete={(now) => {
				if (!now && !open) onClose();
			}}
			open={open && !hidden}
		>
			{/* Kept while out of sight: what was typed and chosen in it stays. */}
			<Modal.Portal keepMounted>
				<Modal.Backdrop className={panel.backdrop} />
				<Modal.Viewport className={cx(panel.viewport, styles.sheet)}>
					<Modal.Popup
						className={cx(panel.dialog, styles.dialog)}
						{...(data ?? { "data-gd-folders-dialog": "" })}
						finalFocus={() => (hidden ? false : opener?.isConnected ? opener : true)}
						// The first field, else the dialog itself: Close would open its tooltip.
						initialFocus={() => start.current?.querySelector<HTMLElement>("[data-first]") ?? start.current}
						ref={scope.ref}
					>
						<CommandScopeProvider scope={scope}>
							<div className={panel.start} ref={start} tabIndex={-1}>
								<header className={panel.head}>
									<Modal.Title className={panel.title}>{title}</Modal.Title>
									<Tool label={t("closeIt")} onClick={close}>
										<CloseIcon />
									</Tool>
								</header>
								{children(close)}
							</div>
						</CommandScopeProvider>
					</Modal.Popup>
				</Modal.Viewport>
			</Modal.Portal>
		</Modal.Root>
	);
}

/** gd-ui's page of the command menu that asks for a folder on a machine; `undefined` `choose` where there is none. */
export function useFolderPage(place: WorkspaceId) {
	const { t } = useMessages(messages);
	const open = useOpenCommandMenu();
	const [choosing, setChoosing] = useState(false);
	const choose =
		open &&
		((machine: MachineSeen, name: string, onPick: (at: Location) => void) => {
			setChoosing(true);
			const page = (
				<Leaving onLeave={() => setChoosing(false)}>
					<FolderPage machine={machine} name={name} onPick={onPick} workspace={place} />
				</Leaving>
			);
			open({ title: t("folderOn", machine.name), page });
		});
	return { choosing, choose };
}

/** A pick closes the menu before it answers: the dialog waits this long for it before it comes back. */
const PICK_MS = 250;

function Leaving({ onLeave, children }: { readonly onLeave: () => void; readonly children: ReactNode }) {
	const leave = useRef(onLeave);
	const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
	useEffect(() => {
		clearTimeout(timer.current);
		return () => {
			timer.current = setTimeout(leave.current, PICK_MS);
		};
	}, []);
	return children;
}

/** Each machine's home as last heard: one that is off still shows its paths from `~`. */
const homes = cell<ReadonlyMap<string, string>>(new Map());

/** `~`-relative on `machine`, once its home is known. */
export function useShort(place: WorkspaceId, machine: MachineId | undefined): (folder: string) => string {
	const hold = useHeld(Files, machine === undefined ? undefined : { workspace: place, machine }, HOME);
	const read = hold.kind === "ready" ? hold.held.data.home : undefined;
	const heard = read?.kind === "found" ? read.home : undefined;
	useEffect(() => {
		if (machine !== undefined && heard !== undefined) put(homes, machine, heard);
	}, [machine, heard]);
	const known = homes.use().get(machine ?? "");
	const home = heard ?? known;
	return (folder) => (home === undefined ? undefined : fromHome(folder, home)) ?? folder;
}
const HOME = ["home"] as const;
