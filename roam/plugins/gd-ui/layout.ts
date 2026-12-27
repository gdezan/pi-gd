// Which list of sessions the page shows, for its components (`useTouch`) and its style sheets (`data-gd-touch` on the
// root): the one for a finger on every phone, and beside the chat where a finger is the main pointer.
import { useLayoutEffect, useSyncExternalStore } from "react";
import { lookNow, watchLook } from "./look.tsx";
import { shows } from "./pieces.ts";

const PHONE = "(width < 48rem)";
const FINGER = "(pointer: coarse)";
/** A phone's list this wide has two columns of projects. */
const TWO_COLUMNS = "(width >= 600px)";

const matches = (query: string) => matchMedia(query).matches;

export function watchScreen(changed: () => void): () => void {
	const lists = [PHONE, FINGER, TWO_COLUMNS].map((query) => matchMedia(query));
	for (const list of lists) list.addEventListener("change", changed);
	const unwatch = watchLook(changed);
	return () => {
		for (const list of lists) list.removeEventListener("change", changed);
		unwatch();
	};
}

export const touchNow = () => matches(PHONE) || (matches(FINGER) && shows(lookNow(), "activity"));

export const useTouch = (): boolean => useSyncExternalStore(watchScreen, touchNow);

const twoColumnsNow = () => matches(PHONE) && matches(TWO_COLUMNS) && shows(lookNow(), "activity");

export const useTwoColumns = (): boolean => useSyncExternalStore(watchScreen, twoColumnsNow);

const mark = (touch: boolean): void => {
	document.documentElement.toggleAttribute("data-gd-touch", touch);
};
if (typeof document !== "undefined") mark(touchNow());

/** Keeps the root's mark for the page's life, set with what `useTouch` redraws. */
export function FollowLayout() {
	const touch = useTouch();
	useLayoutEffect(() => {
		mark(touch);
		return () => mark(false);
	}, [touch]);
	return null;
}
