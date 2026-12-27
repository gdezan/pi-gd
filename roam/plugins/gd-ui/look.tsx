// The look on the page: which pieces show and the text sizes, on the page's root for the style sheets and in a
// context-free store for the components. A page starts with what this browser saw last, so it never draws one look and
// then another.
import { idOf, PI_WORKSPACE } from "@earendil-works/pi-roam/v1";
import {
	useMessages,
	usePageSlot,
	useRegistry,
	useThing,
	useThings,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { appleDevice, bindingsOf, Commands, KeyRules, keyLabel } from "@earendil-works/pi-roam/v1/web/kit";
import { useEffect, useLayoutEffect, useSyncExternalStore } from "react";
import { cell } from "./cell.ts";
import { GdUiKind, type Snooze } from "./contract.ts";
import { RailFootShown } from "./contract.web.ts";
import { messages } from "./messages.ts";
import { type Look, lookOf, PIECE_NAMES, type Piece, shows } from "./pieces.ts";
import { AREAS, type ChosenSizes, DEVICES, SIZES, type Sizes, sizesOf } from "./sizes.ts";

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
const REMEMBERED_SIZES = "gdezan.gd-ui.sizes";

function kept(key: string): object {
	try {
		return JSON.parse(localStorage.getItem(key) ?? "{}") ?? {};
	} catch {
		return {};
	}
}

function remembered(): Look {
	const known = Object.entries(kept(REMEMBERED)).filter(
		([piece, on]) => piece in lookOf({}) && typeof on === "boolean",
	);
	return lookOf(Object.fromEntries(known));
}

function keep(key: string, value: unknown): void {
	try {
		localStorage.setItem(key, JSON.stringify(value));
	} catch {
		// Storage refused: the next page starts with the design until the settings answer.
	}
}

let look = remembered();
let sizes = sizesOf(kept(REMEMBERED_SIZES) as ChosenSizes);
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
	keep(REMEMBERED, next);
	for (const changed of watchers) changed();
}

/** For `text.module.css`: each size as a factor of the design's. A size left as designed is not set. */
function markSizes(chosen: Sizes): void {
	const { style } = document.documentElement;
	for (const area of AREAS)
		for (const device of DEVICES) {
			const factor = chosen[area][device] / SIZES[area][device];
			if (factor === 1) style.removeProperty(`--gd-${area}-${device}`);
			else style.setProperty(`--gd-${area}-${device}`, String(factor));
		}
}

function mark(): void {
	document.documentElement.dataset.gdUi = PIECE_NAMES.filter((piece) => shows(look, piece)).join(" ");
	markSizes(sizes);
}
if (typeof document !== "undefined") mark();

const INFO = ["info"] as const;
const LOOK = ["look", "sizes", "snoozes", "host"] as const;

/** gd-ui's thing, which is Pi's, from wherever the page is. */
export function usePiLook(): HeldThing | undefined {
	const pi = useWorkspace(PI_WORKSPACE, INFO);
	const at = pi.kind === "ready" ? pi.held.data.info.workspace : undefined;
	const listed = useThings(PI_WORKSPACE, { kind: GdUiKind, from: "here" });
	const row = listed.kind === "ready" ? listed.rows[0] : undefined;
	const thing = at === undefined || row === undefined ? undefined : idOf(GdUiKind, row);
	const hold = useThing(GdUiKind, at ?? PI_WORKSPACE, thing, LOOK);
	return hold.kind === "ready" ? hold.held : undefined;
}

export function useShortcut(command: string): string | undefined {
	const declared = useRegistry(Commands);
	const rules = useRegistry(KeyRules);
	const apple = appleDevice();
	const first = bindingsOf(declared, rules, apple).byCommand.get(command)?.[0];
	return first === undefined ? undefined : keyLabel(first.steps, apple);
}

/** Follows the settings for the page's life. */
export function FollowLook() {
	const { t } = useMessages(messages);
	const held = usePiLook();
	const next = held?.data.look;
	const nextSizes = held?.data.sizes;
	const snoozes = held?.data.snoozes;
	const edit = held?.can.edit;
	const host = held?.data.host;
	const sidebarOn = useShows("sidebar");
	const [, setFootShown] = usePageSlot(RailFootShown);
	useEffect(() => {
		setFootShown(sidebarOn);
		return () => setFootShown(false);
	}, [sidebarOn, setFootShown]);
	const stopKey = useShortcut("pi.transcript.stop");
	const attach = JSON.stringify(t("attach"));
	const workedFor = JSON.stringify(`${t("workedFor")} `);
	useLayoutEffect(() => {
		if (next === undefined || nextSizes === undefined) return;
		setLook(next);
		sizes = nextSizes;
		keep(REMEMBERED_SIZES, nextSizes);
		mark();
	}, [next, nextSizes]);
	useLayoutEffect(() => {
		snoozing.set({ snoozes: snoozes ?? {}, edit });
	}, [snoozes, edit]);
	useLayoutEffect(() => hostName.set(host), [host]);
	useEffect(() => {
		const root = document.documentElement;
		mark();
		root.style.setProperty("--gd-worked-for", workedFor);
		root.style.setProperty("--gd-attach", attach);
		root.style.setProperty("--gd-stop-key", JSON.stringify(stopKey) ?? "none");
		return () => {
			root.style.removeProperty("--gd-worked-for");
			root.style.removeProperty("--gd-attach");
			root.style.removeProperty("--gd-stop-key");
			delete root.dataset.gdUi;
			markSizes(sizesOf({}));
		};
	}, [attach, stopKey, workedFor]);
	return null;
}
