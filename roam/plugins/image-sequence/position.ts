import { plugin } from "@earendil-works/pi-roam/v1/web";

/** The region in sight at full size, from 0 to 1 of what an image can scroll each way. */
export type Pan = { readonly x: number; readonly y: number };
export const START: Pan = { x: 0, y: 0 };

export type Position = {
	/** The two images: `at` is the chosen one, which stepping moves; `other` stays beside it in a pair. */
	readonly at: number;
	readonly other: number;
	/** Where the chosen one stands in a pair. */
	readonly side: "start" | "end";
	readonly layout: "one" | "pair";
	readonly size: "fit" | "full";
	/** Where the person was looking when they left for a source. */
	readonly pan: Pan;
	/** The person left the review for a source, so the card offers the way back. */
	readonly left: boolean;
};

/** Where a person is in a sequence, by its session and call: kept while they look at a source. */
export const PositionOf = plugin("gdezan.image-sequence").pageSlot<Position>("position", {
	initial: { at: 1, other: 0, side: "end", layout: "one", size: "fit", pan: START, left: false },
});

/** The position `by` images further; in a pair it passes over the other one. */
export function stepped(position: Position, by: 1 | -1, count: number): Position {
	let at = position.at + by;
	if (position.layout === "pair" && at === position.other) at += by;
	return at < 0 || at >= count ? position : { ...position, at };
}

/** The position with image `at` chosen; in a pair, choosing the other one makes it the side that moves. */
export function chosen(position: Position, at: number): Position {
	if (position.layout === "one" || at !== position.other) return { ...position, at };
	return { ...position, at, other: position.at, side: position.side === "start" ? "end" : "start" };
}

/** Beside the chosen image: the other one, unless both are the same. */
export function paired(position: Position): Position {
	const { at, other } = position;
	if (at !== other) return { ...position, layout: "pair" };
	return at === 0
		? { ...position, layout: "pair", other: 1, side: "start" }
		: { ...position, layout: "pair", other: at - 1, side: "end" };
}
