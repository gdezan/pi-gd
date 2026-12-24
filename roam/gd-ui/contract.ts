import {
	bool,
	EpochMs,
	editor,
	map,
	method,
	obj,
	opt,
	participant,
	SessionId,
	type Static,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { messages } from "./messages.ts";
import { PIECE_NAMES, type Piece } from "./pieces.ts";
import { gdUiPlugin } from "./plugin.ts";

const each = <T>(value: () => T) =>
	Object.fromEntries(PIECE_NAMES.map((piece) => [piece, value()])) as Record<Piece, T>;

export const LookValue = obj(each(() => bool()));

/** Switches to turn; those left out stay. */
export const LookChange = obj(each(() => opt(bool())));
export type LookChange = Static<typeof LookChange>;

/** When a session comes back to the list, and when it was put away. */
export const Snooze = obj({ until: EpochMs, at: EpochMs });
export type Snooze = Static<typeof Snooze>;

export const GdUiKind = gdUiPlugin.thing("look", {
	version: 1,
	/**
	 * `host`: the name of the computer Pi runs on. `snoozes`: by session. One whose time has come stays, as a sign that it is back, until someone opens it.
	 */
	state: { look: LookValue, snoozes: map(Snooze), host: str() },
	methods: {
		change: method(LookChange),
		snooze: method(obj({ session: SessionId, until: EpochMs })),
		wake: method(obj({ session: SessionId })),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["look", "snoozes", "host"], atLeast: viewer },
		edit: {
			label: messages.message("tickEdit"),
			gives: ["read", "change", "snooze", "wake"],
			// A session's agents are Participants of what lives in Pi.
			atLeast: { people: editor, agents: participant },
		},
	},
	seed: { name: "gd-ui", input: {} },
});

/** Every session a person may see, the one last worked in first. */
export const RecentSessions = gdUiPlugin.selection("recent-sessions", {
	kinds: [SessionWorkspace],
	depth: "below",
	sort: [{ by: "touchedAt", dir: "desc" }],
});
