// The look on the page: which pieces show, on the page's root for the style sheets and in a context-free store for the
// components. A page starts with what this browser saw last, so it never draws one look and then another.
import { idOf, PI_WORKSPACE } from "@earendil-works/pi-roam/v1";
import { useMessages, useThing, useThings, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useLayoutEffect, useSyncExternalStore } from "react";
import { GdUiKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { type Look, lookOf, PIECE_NAMES, type Piece, shows } from "./pieces.ts";

const REMEMBERED = "gdezan.gd-ui.look";

function remembered(): Look {
	try {
		const kept: unknown = JSON.parse(localStorage.getItem(REMEMBERED) ?? "{}");
		const known = Object.entries(kept ?? {}).filter(([piece, on]) => piece in lookOf({}) && typeof on === "boolean");
		return lookOf(Object.fromEntries(known));
	} catch {
		return lookOf({});
	}
}

let look = remembered();
const watchers = new Set<() => void>();
/** Calls `changed` at each change of the look, until the answer is called. */
export function watchLook(changed: () => void): () => void {
	watchers.add(changed);
	return () => {
		watchers.delete(changed);
	};
}

export const lookNow = (): Look => look;
export const useShows = (piece: Piece): boolean => useSyncExternalStore(watchLook, () => shows(look, piece));

function setLook(next: Look): void {
	if (PIECE_NAMES.every((piece) => next[piece] === look[piece])) return;
	look = next;
	try {
		localStorage.setItem(REMEMBERED, JSON.stringify(next));
	} catch {
		// Storage refused: the next page starts with the design until the settings answer.
	}
	for (const changed of watchers) changed();
}

function mark(): void {
	document.documentElement.dataset.gdUi = PIECE_NAMES.filter((piece) => shows(look, piece)).join(" ");
}
if (typeof document !== "undefined") mark();

const INFO = ["info"] as const;
const LOOK = ["look"] as const;

/** Follows the settings for the page's life. */
export function FollowLook() {
	const { t } = useMessages(messages);
	const pi = useWorkspace(PI_WORKSPACE, INFO);
	const at = pi.kind === "ready" ? pi.held.data.info.workspace : undefined;
	const listed = useThings(PI_WORKSPACE, { kind: GdUiKind, from: "here" });
	const row = listed.kind === "ready" ? listed.rows[0] : undefined;
	const thing = at === undefined || row === undefined ? undefined : idOf(GdUiKind, row);
	const hold = useThing(GdUiKind, at ?? PI_WORKSPACE, thing, LOOK);
	const next = hold.kind === "ready" ? hold.held.data.look : undefined;
	const workedFor = JSON.stringify(`${t("workedFor")} `);
	useLayoutEffect(() => {
		if (next === undefined) return;
		setLook(next);
		mark();
	}, [next]);
	useEffect(() => {
		const root = document.documentElement;
		mark();
		root.style.setProperty("--gd-worked-for", workedFor);
		return () => {
			root.style.removeProperty("--gd-worked-for");
			delete root.dataset.gdUi;
		};
	}, [workedFor]);
	return null;
}
