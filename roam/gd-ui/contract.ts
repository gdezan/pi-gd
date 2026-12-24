import { bool, editor, method, obj, opt, participant, type Static, viewer } from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { PIECE_NAMES, type Piece } from "./pieces.ts";
import { gdUiPlugin } from "./plugin.ts";

const each = <T>(value: () => T) =>
	Object.fromEntries(PIECE_NAMES.map((piece) => [piece, value()])) as Record<Piece, T>;

export const LookValue = obj(each(() => bool()));

/** Switches turned by hand. Only these are kept, so a piece added later starts as the design has it. */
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
