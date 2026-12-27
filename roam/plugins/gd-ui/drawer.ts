// A phone's sidebar: Pi Roam's drawer, drawn as a page of its own that slides beside the chat (pushed-chat.ts).
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { homePath, redirect, useLocate, useSheet } from "@earendil-works/pi-roam/v1/web";
import { commandsAt, useModalRouteView, useRoute } from "@earendil-works/pi-roam/v1/web/kit";
import { createElement, type RefObject, useLayoutEffect, useRef, useState } from "react";
import { cell } from "./cell.ts";
import { LIST_PAGE, usePushedChat } from "./pushed-chat.ts";

/** Closes the drawer, while a phone shows one. Pi Roam tells only the sidebar's foot (rail-foot.tsx). */
export const drawer = cell<(() => void) | undefined>(undefined);

/** What Back closes before it leaves a chat: the drawer and any other sheet or dialog. */
const LAYER = "[role=dialog][data-open], [role=alertdialog][data-open]";
/** Keeps the list still and in sight while the history moves under it (phone.module.css). */
const HOLD = "data-gd-hold";
/** The `info` of the traversal that leaves Coding. */
const LEAVING = "gdezan.gd-ui.leaving";

const isOpen = (page: Element) => page.hasAttribute("data-coding-drawer");

function show(): void {
	commandsAt(null)
		.find(({ command }) => command === "pi.coding.show-sidebar")
		?.handler.run(undefined);
}

/**
 * Leaves the list for what was before Coding. With nothing before it that the page can see, Coding's start screen
 * stays, with no history of ours over it: the next Back is the browser's own.
 */
async function leaveCoding(): Promise<void> {
	const entries = navigation.entries();
	const inCoding = ({ url }: NavigationHistoryEntry) =>
		url !== null && new URL(url).searchParams.get("app") === CodingApp;
	let first = navigation.currentEntry!.index;
	while (first > 0 && inCoding(entries[first - 1]!)) first -= 1;
	const to = entries[Math.max(first - 1, 0)]!;
	if (to.key !== navigation.currentEntry!.key)
		await navigation.traverseTo(to.key, { info: LEAVING }).finished?.catch(() => undefined);
	if (first > 0) return;
	redirect(homePath([], CodingApp));
	history.back();
}

/**
 * Back on a phone: from a chat it opens the sessions list over that chat, and from the list it leaves Coding. Coding's
 * home opens on the list, and so does Back to a chat that was left through the list.
 */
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
	const home = modal.kind === "none" && route.kind === "home" && route.piece.length === 0;
	const over = useRef({ chat: false, home: false });
	// A sheet of its own under all others: its history entry has the chat's address, for Back to spend.
	const sheet = useSheet();
	const here = useRef<HTMLSpanElement>(null);
	const listOpen = useDrawerOpen(here);
	usePushedChat(here);
	const back = useRef<"show" | "leave">(undefined);
	const leaving = useRef(false);
	/** Android asked the list to close. The drawer may answer first, with a traversal of Pi Roam's. */
	const asked = useRef(false);
	const [landings, landed] = useState(0);
	useLayoutEffect(() => {
		// A window made narrower draws this in the sidebar once more, before the drawer.
		const page = here.current?.closest(LIST_PAGE);
		if (!page) return;
		/** The entries left through the list. */
		const left = new Set<string>();
		const navigated = ({ navigationType, info, destination }: NavigateEvent) => {
			const { index } = navigation.currentEntry!;
			const stays = destination.url === location.href;
			const open = asked.current || isOpen(page);
			if (open && !stays && navigationType !== "traverse") {
				const under = navigation.entries()[index - 1];
				if (under) left.add(under.key);
			}
			if (info !== LEAVING && navigationType !== "replace") leaving.current = false;
			// Pi Roam's own traversals, which close its sheets, carry an `info`.
			if (info !== undefined && !asked.current) return;
			asked.current = false;
			back.current = undefined;
			if (navigationType !== "traverse" || destination.index >= index) return;
			if (!stays) {
				if (left.has(destination.key)) back.current = "show";
				return;
			}
			const layered = [...document.querySelectorAll(LAYER)].some((layer) => layer !== page);
			if (open) {
				back.current = layered ? "show" : "leave";
				page.setAttribute(HOLD, "");
			} else if (!layered && over.current.chat) back.current = "show";
		};
		// A step within one address draws nothing anew by itself.
		const arrived = () => {
			if (back.current !== undefined) landed((times) => times + 1);
		};
		navigation.addEventListener("navigate", navigated);
		navigation.addEventListener("currententrychange", arrived);
		return () => {
			navigation.removeEventListener("navigate", navigated);
			navigation.removeEventListener("currententrychange", arrived);
		};
	}, []);
	// biome-ignore lint/correctness/useExhaustiveDependencies: `landings` is Back's landing, which this answers.
	useLayoutEffect(() => {
		const page = here.current?.closest(LIST_PAGE);
		if (!page) return;
		const cameHome = home && !over.current.home;
		over.current = { chat, home };
		if (leaving.current) return;
		// Read first: opening pushes an entry, which is a navigation too.
		const to = back.current;
		back.current = undefined;
		if (to === "leave") {
			leaving.current = true;
			void leaveCoding().finally(() => page.removeAttribute(HOLD));
			return;
		}
		if (chat) sheet.open("chat");
		else sheet.close();
		if (cameHome) page.setAttribute(HOLD, "");
		if (cameHome || to === "show") show();
	}, [chat, home, sheet, landings]);
	// biome-ignore lint/correctness/useExhaustiveDependencies: held again at each landing and at home.
	useLayoutEffect(() => {
		// A list that is open again is drawn held first, so that it doesn't slide in.
		const page = here.current?.closest(LIST_PAGE);
		if (!page) return;
		let frame = requestAnimationFrame(() => {
			frame = requestAnimationFrame(() => {
				if (!leaving.current) page.removeAttribute(HOLD);
			});
		});
		return () => cancelAnimationFrame(frame);
	}, [listOpen, landings, home]);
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
	// biome-ignore lint/correctness/useExhaustiveDependencies: a watcher takes one request, so each landing needs a new one.
	useLayoutEffect(() => {
		// Android's Chrome can skip a scripted entry on Back, so take its close request too: before the drawer's own.
		if (!(listOpen || sheet.isOpen("chat")) || !/Android/.test(navigator.userAgent) || !("CloseWatcher" in window))
			return;
		const page = here.current?.closest(LIST_PAGE);
		if (!page) return;
		const watcher = new CloseWatcher();
		watcher.onclose = () => {
			if (listOpen) {
				asked.current = true;
				// With no touch since the page opened, the browser asks the drawer too. Closed, that goes back itself, but not
				// over a chat, whose own sheet keeps the entry.
				setTimeout(() => {
					if (asked.current && (isOpen(page) || over.current.chat)) history.back();
				});
			}
			// A dialog that takes no close request of its own closes with the sheets, as by Back through the history.
			else if (document.querySelector(LAYER)) sheet.close();
			else show();
		};
		return () => watcher.destroy();
	}, [sheet, listOpen, landings]);
	return createElement("span", { hidden: true, ref: here });
}

/** Whether the drawer that `within` is in is open: closed, it stays on the page, hidden. */
export function useDrawerOpen(within: RefObject<Element | null>): boolean {
	const [open, setOpen] = useState(false);
	useLayoutEffect(() => {
		const popup = within.current?.closest(LIST_PAGE);
		if (!popup) return;
		const look = () => setOpen(popup.hasAttribute("data-coding-drawer"));
		look();
		const watch = new MutationObserver(look);
		watch.observe(popup, { attributeFilter: ["data-coding-drawer"] });
		return () => watch.disconnect();
	}, [within]);
	return open;
}
