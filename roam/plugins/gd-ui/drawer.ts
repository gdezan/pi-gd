// A phone's sidebar: the drawer Pi Roam draws it in.
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { homePath, navigate, redirect, useLocate } from "@earendil-works/pi-roam/v1/web";
import { commandsAt, useModalRouteView, useRoute } from "@earendil-works/pi-roam/v1/web/kit";
import { type RefObject, useLayoutEffect, useState } from "react";
import { cell } from "./cell.ts";

/** Closes the drawer, while a phone shows one. Pi Roam tells only the sidebar's foot (rail-foot.tsx). */
export const drawer = cell<(() => void) | undefined>(undefined);

/** Back from a chat shows Coding's list over the page the person came from. */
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
	useLayoutEffect(() => {
		if (!chat) return;
		const home = homePath([], CodingApp);
		const show = () =>
			commandsAt(null)
				.find(({ command }) => command === "pi.coding.show-sidebar")
				?.handler.run(undefined);
		let watcher: CloseWatcher | undefined;
		// A session opened directly has no Coding entry to go back to.
		const below = navigation.entries()[navigation.currentEntry!.index - 1];
		if (!below?.sameDocument) {
			const address = location.pathname + location.search;
			redirect(home);
			navigate(address);
			// Chrome can skip a scripted entry on hardware Back before the first touch. On Android only,
			// take that close request directly until another layer or page opens. That spends the request, so go to
			// Coding's home under the list: a later Back must not have to leave this chat a second time.
			if (/Android/.test(navigator.userAgent) && "CloseWatcher" in window) {
				watcher = new CloseWatcher();
				watcher.onclose = () => {
					redirect(home);
					show();
				};
			}
		}
		const changed = ({ navigationType, from }: NavigationCurrentEntryChangeEvent) => {
			watcher?.destroy();
			if (navigationType !== "traverse" || navigation.currentEntry!.index >= from.index) return;
			// Pi Roam's sheets (including the drawer) share their page's address. Back closes them first.
			if (from.url !== location.href) show();
		};
		navigation.addEventListener("currententrychange", changed);
		return () => {
			watcher?.destroy();
			navigation.removeEventListener("currententrychange", changed);
		};
	}, [chat]);
	return null;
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
