import { bool, editor, method, obj, opt, participant, type Static, viewer } from "@earendil-works/pi-roam/v1";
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

export const GdUiKind = gdUiPlugin.thing("look", {
	version: 1,
	state: { look: LookValue },
	methods: { change: method(LookChange) },
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["look"], atLeast: viewer },
		edit: {
			label: messages.message("tickEdit"),
			gives: ["read", "change"],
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
