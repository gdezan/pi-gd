// What opens the two dialogs. They draw once per page (`dialogs.tsx`), from any part of it.
import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import { cell } from "../cell.ts";

export type AddFrom = "session" | "start" | "new" | "folders";

export type AddRequest = {
	readonly place: WorkspaceId;
	readonly from: AddFrom;
	/** The machine to add it to; one without the project when left out. */
	readonly machine?: MachineId | undefined;
	/** The session that asks: it gets the notice. */
	readonly asked: SessionId | null;
	/** A clone started. */
	readonly onStarted?: ((id: string) => void) | undefined;
	/** A folder that is there was chosen instead: what a press on it in the menu does. It is added already. */
	readonly onUse?: ((at: Location) => unknown) | undefined;
};

type Opened<T> = T & {
	/** The button the dialog came from, which gets the focus back. */
	readonly opener: HTMLElement | null;
};

// The button of the menu that is open, else what has the focus: a menu's item is gone once the dialog shows.
const opener = () =>
	document.querySelector<HTMLElement>("[data-popup-open]") ?? (document.activeElement as HTMLElement | null);

export const adding = cell<Opened<AddRequest> | undefined>(undefined);
export const openAdd = (request: AddRequest) => adding.set({ ...request, opener: opener() });

/** The project whose Folders dialog is open. */
export const foldersOpen = cell<WorkspaceId | undefined>(undefined);
export let foldersOpener: HTMLElement | null = null;
export const openFolders = (place: WorkspaceId) => {
	foldersOpener = opener();
	foldersOpen.set(place);
};
