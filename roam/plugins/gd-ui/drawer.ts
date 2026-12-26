// A phone's sidebar: the drawer Pi Roam draws it in.
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { redirect, useLocate, useSheet } from "@earendil-works/pi-roam/v1/web";
import { commandsAt, useModalRouteView, useRoute } from "@earendil-works/pi-roam/v1/web/kit";
import { createElement, type RefObject, useLayoutEffect, useRef, useState } from "react";
import { cell } from "./cell.ts";

/** Closes the drawer, while a phone shows one. Pi Roam tells only the sidebar's foot (rail-foot.tsx). */
export const drawer = cell<(() => void) | undefined>(undefined);

/** What Back closes before it leaves a chat: the drawer and any other sheet or dialog. */
const LAYER = "[role=dialog][data-open], [role=alertdialog][data-open]";

function show(): void {
	commandsAt(null)
		.find(({ command }) => command === "pi.coding.show-sidebar")
		?.handler.run(undefined);
}

/** Back from a chat opens the sessions list over that chat, and leaves the history where it is. */
export function PhoneBack() {
	const route = useRoute();
	const modal = useModalRouteView();
	const target = route.kind === "target" && route.piece.length === 0 ? route.target : undefined;
	const located = useLocate(target);
	const chat =
		modal.kind === "none" &&
		target?.kind === "workspace" &&
		located.kind === "ready" &&
		located.path.at(-1)?.kind === SessionWorkspace.name;
	// A sheet of its own under all others: its history entry has the chat's address, for Back to spend.
	const sheet = useSheet();
	const here = useRef<HTMLSpanElement>(null);
	const drawerOpen = useDrawerOpen(here);
	const wentBack = useRef(false);
	useLayoutEffect(() => {
		const navigated = ({ navigationType, info, destination }: NavigateEvent) => {
			// Pi Roam's own traversals, which close its sheets, carry an `info`.
			wentBack.current =
				navigationType === "traverse" &&
				info === undefined &&
				destination.index < navigation.currentEntry!.index &&
				destination.url === location.href &&
				!document.querySelector(LAYER);
		};
		navigation.addEventListener("navigate", navigated);
		return () => navigation.removeEventListener("navigate", navigated);
	}, []);
	useLayoutEffect(() => {
		if (!chat) {
			sheet.close();
			return;
		}
		// Read first: opening pushes an entry, which is a navigation too.
		const back = wentBack.current;
		sheet.open("chat");
		if (back) show();
	}, [chat, sheet]);
	useLayoutEffect(() => {
		// A replace over the sheet (Archive, Delete, Undo) leaves the old address under it, where Back would go.
		const replaced = ({ navigationType, from }: NavigationCurrentEntryChangeEvent) => {
			if (navigationType !== "replace" || from.url === location.href || !sheet.isOpen("chat")) return;
			const address = location.pathname + location.search;
			sheet.close();
			// Waits until the page is on the entry under the sheet.
			redirect(address);
		};
		navigation.addEventListener("currententrychange", replaced);
		return () => navigation.removeEventListener("currententrychange", replaced);
	}, [sheet]);
	useLayoutEffect(() => {
		// Android's Chrome can skip a scripted entry on Back, so take its close request too. The drawer takes its own.
		if (!sheet.isOpen("chat") || drawerOpen || !/Android/.test(navigator.userAgent) || !("CloseWatcher" in window))
			return;
		const watcher = new CloseWatcher();
		watcher.onclose = () => {
			// A dialog that takes no close request of its own closes with the sheets, as by Back through the history.
			if (document.querySelector(LAYER)) sheet.close();
			else show();
		};
		return () => watcher.destroy();
	}, [sheet, drawerOpen]);
	return createElement("span", { hidden: true, ref: here });
}

/** Whether the drawer that `within` is in is open: closed, it stays on the page, hidden. */
export function useDrawerOpen(within: RefObject<Element | null>): boolean {
	const [open, setOpen] = useState(false);
	useLayoutEffect(() => {
		const popup = within.current?.closest("[data-coding-drawer-kept]");
		if (!popup) return;
		const look = () => setOpen(popup.hasAttribute("data-coding-drawer"));
		look();
		const watch = new MutationObserver(look);
		watch.observe(popup, { attributeFilter: ["data-coding-drawer"] });
		return () => watch.disconnect();
	}, [within]);
	return open;
}
