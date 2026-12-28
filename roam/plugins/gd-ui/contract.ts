import {
	bool,
	EpochMs,
	editor,
	int,
	map,
	marked,
	method,
	nul,
	obj,
	opt,
	participant,
	Server,
	SessionId,
	type Static,
	str,
	union,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { messages } from "./messages.ts";
import { PIECE_NAMES, type Piece } from "./pieces.ts";
import { gdUiPlugin } from "./plugin.ts";
import { AREAS, type Area, SIZES } from "./sizes.ts";

const each = <T>(value: () => T) =>
	Object.fromEntries(PIECE_NAMES.map((piece) => [piece, value()])) as Record<Piece, T>;

const eachArea = <T>(value: (area: Area) => T) =>
	Object.fromEntries(AREAS.map((area) => [area, value(area)])) as Record<Area, T>;

const pieces = each(() => bool());
export const LookValue = obj(pieces);

const SizesValue = obj(eachArea(() => obj({ computer: int(), phone: int() })));
/** What an agent reads: every switch and size. */
export const LookConfig = obj({ ...pieces, sizes: SizesValue });

const size = (area: Area) => opt(int({ min: SIZES[area].min, max: SIZES[area].max }));

/** Switches to turn and sizes to set, in px; those left out stay. */
export const LookChange = obj({
	...each(() => opt(bool())),
	sizes: opt(obj(eachArea((area) => opt(obj({ computer: size(area), phone: size(area) }))))),
});
export type LookChange = Static<typeof LookChange>;

/** When a session comes back to the list, and when it was put away. */
export const Snooze = obj({ until: EpochMs, at: EpochMs });
export type Snooze = Static<typeof Snooze>;

export const GdUiKind = gdUiPlugin.thing("look", {
	version: 1,
	/**
	 * `host`: the name of the computer Pi runs on. `snoozes`: by session. One whose time has come stays, as a sign that it is back, until someone opens it.
	 */
	state: { look: LookValue, sizes: SizesValue, snoozes: map(Snooze), host: str() },
	methods: {
		change: method(LookChange),
		snooze: method(obj({ session: SessionId, until: EpochMs })),
		wake: method(obj({ session: SessionId })),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["look", "sizes", "snoozes", "host"], atLeast: viewer },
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

/** The person's own pin on a session, which Pi Roam's menus set. */
export const PINNED = "pi.coding.pinned";
export const PinnedSessions = gdUiPlugin.selection("pinned-sessions", {
	kinds: [SessionWorkspace],
	depth: "below",
	where: marked({ name: PINNED }, true),
	sort: [{ by: "touchedAt", dir: "desc" }],
});

const Line = str({ max: 200 });
export const AnswerLine = obj({ at: EpochMs, words: Line });
export type AnswerLine = Static<typeof AnswerLine>;
export const Preview = { words: union([Line, nul()]), answer: union([AnswerLine, nul()]) };

/** The last words of a session's main conversation, on one line. They quote it: only those who may read it get them. */
export const SessionWords = gdUiPlugin.remote("session-words", {
	version: 2,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: Preview,
	methods: { tell: method(obj(Preview)) },
	ticks: { read: { gives: ["words", "answer"] }, report: { gives: ["tell"] } },
});
