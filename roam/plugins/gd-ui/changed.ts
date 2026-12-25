import { type Look, PIECE_NAMES, PIECES } from "./pieces.ts";
import { AREAS, DEVICES, SIZES, type Sizes } from "./sizes.ts";

/** The switches and text sizes that differ from the design's. */
export function changedOf(look: Look, sizes: Sizes) {
	return {
		pieces: PIECE_NAMES.filter((piece) => look[piece] !== PIECES[piece].on),
		sizes: AREAS.flatMap((area) =>
			DEVICES.filter((device) => sizes[area][device] !== SIZES[area][device]).map((device) => ({ area, device })),
		),
	};
}

export function changedCount(look: Look, sizes: Sizes): number {
	const changed = changedOf(look, sizes);
	return changed.pieces.length + changed.sizes.length;
}
