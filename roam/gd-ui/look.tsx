// The look on the page: which pieces show, on the page's root for the style sheets and in a context-free store for the
// components. A page starts with what this browser saw last, so it never draws one look and then another.
import { idOf, PI_WORKSPACE } from "@earendil-works/pi-roam/v1";
import { useMessages, useThing, useThings, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useLayoutEffect, useSyncExternalStore } from "react";
import { cell } from "./cell.ts";
import { GdUiKind, type Snooze } from "./contract.ts";
import { messages } from "./messages.ts";
import { type Look, lookOf, PIECE_NAMES, type Piece, shows } from "./pieces.ts";

type Edit = HeldThing["can"]["edit"];
type HeldThing = Extract<ReturnType<typeof useThing<typeof GdUiKind, typeof LOOK>>, { kind: "ready" }>["held"];

/** The snoozed sessions, and the calls that change them where the person may. */
export const snoozing = cell<{ readonly snoozes: Readonly<Record<string, Snooze>>; readonly edit: Edit }>({
	snoozes: {},
	edit: undefined,
});

/** The name of the computer Pi runs on, which Pi Roam calls "This device". */
export const hostName = cell<string | undefined>(undefined);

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
const LOOK = ["look", "snoozes", "host"] as const;

/** Follows the settings for the page's life. */
export function FollowLook() {
	const { t } = useMessages(messages);
	const pi = useWorkspace(PI_WORKSPACE, INFO);
	const at = pi.kind === "ready" ? pi.held.data.info.workspace : undefined;
	const listed = useThings(PI_WORKSPACE, { kind: GdUiKind, from: "here" });
	const row = listed.kind === "ready" ? listed.rows[0] : undefined;
	const thing = at === undefined || row === undefined ? undefined : idOf(GdUiKind, row);
	const hold = useThing(GdUiKind, at ?? PI_WORKSPACE, thing, LOOK);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const next = held?.data.look;
	const snoozes = held?.data.snoozes;
	const edit = held?.can.edit;
	const host = held?.data.host;
	const workedFor = JSON.stringify(`${t("workedFor")} `);
	useLayoutEffect(() => {
		if (next === undefined) return;
		setLook(next);
		mark();
	}, [next]);
	useLayoutEffect(() => {
		snoozing.set({ snoozes: snoozes ?? {}, edit });
	}, [snoozes, edit]);
	useLayoutEffect(() => hostName.set(host), [host]);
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
