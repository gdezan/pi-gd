// What gd-ui changes, piece by piece, each a switch in Settings and in the agents' tools. A piece that is on by default
// is the design; one that is off brings back something of Pi Roam's the design leaves out.

export const PIECES = {
	sheets: { group: "look", on: true },
	corners: { group: "look", on: true },
	motion: { group: "look", on: true },
	settings: { group: "look", on: true },

	sidebar: { group: "sidebar", on: true },
	home: { group: "sidebar", on: true, needs: "sidebar" },
	search: { group: "sidebar", on: true, needs: "sidebar" },
	account: { group: "sidebar", on: true, needs: "sidebar" },
	inbox: { group: "sidebar", on: true, needs: "sidebar" },
	usage: { group: "sidebar", on: true, needs: "sidebar" },
	newMenu: { group: "sidebar", on: false, needs: "sidebar" },
	archive: { group: "sidebar", on: false, needs: "sidebar" },
	things: { group: "sidebar", on: false, needs: "sidebar" },
	activity: { group: "sidebar", on: true, needs: "sidebar" },

	header: { group: "header", on: true },
	changes: { group: "header", on: true, needs: "header" },
	machine: { group: "header", on: true, needs: "header" },
	addView: { group: "header", on: true, needs: "header" },

	box: { group: "box", on: true },
	context: { group: "box", on: true, needs: "box" },
	cost: { group: "box", on: true, needs: "box" },
	provider: { group: "box", on: false, needs: "box" },
	folder: { group: "box", on: false, needs: "box" },
	share: { group: "box", on: false, needs: "box" },
	tour: { group: "box", on: false, needs: "box" },
	favorites: { group: "box", on: true },

	chat: { group: "chat", on: true },
	worked: { group: "chat", on: true },
	steps: { group: "chat", on: true },
	times: { group: "chat", on: false, needs: "chat" },
	start: { group: "chat", on: false, needs: "chat" },
	cite: { group: "chat", on: true },

	menu: { group: "menu", on: true },
	recent: { group: "menu", on: true, needs: "menu" },
} as const satisfies Record<string, { group: string; on: boolean; needs?: string }>;

export type Piece = keyof typeof PIECES;
export type Group = (typeof PIECES)[Piece]["group"];
export type Look = Readonly<Record<Piece, boolean>>;

export const PIECE_NAMES = Object.keys(PIECES) as Piece[];
export const GROUPS = [...new Set(PIECE_NAMES.map((piece) => PIECES[piece].group))];
export const needOf = (piece: Piece): Piece | undefined => {
	const each = PIECES[piece];
	return "needs" in each ? each.needs : undefined;
};

/** Every switch: those chosen, the others as the design has them. */
export function lookOf(chosen: Partial<Look>): Look {
	return Object.fromEntries(PIECE_NAMES.map((piece) => [piece, chosen[piece] ?? PIECES[piece].on])) as Look;
}

/** Whether a piece shows: its own switch, and that of the piece it is a part of. */
export function shows(look: Look, piece: Piece): boolean {
	const need = needOf(piece);
	return look[piece] && (need === undefined || look[need]);
}
