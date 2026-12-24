// A phone's sidebar: the drawer Pi Roam draws it in.
import { type RefObject, useLayoutEffect, useState } from "react";
import { cell } from "./cell.ts";

/** Closes the drawer, while a phone shows one. Pi Roam tells only the sidebar's foot (rail-foot.tsx). */
export const drawer = cell<(() => void) | undefined>(undefined);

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
