// The three text sizes, each with a value for a computer and one for a phone (below 48rem). A value is the px of that
// part's main text; the rest of the part keeps its proportion to it. The defaults are the design's own, and the limits
// and the step of 1 px are T3 Code's.

export const SIZES = {
	interface: { computer: 14, phone: 15, min: 12, max: 20 },
	conversation: { computer: 15, phone: 16, min: 12, max: 20 },
	code: { computer: 14, phone: 14, min: 10, max: 18 },
} as const;

export const DEVICES = ["computer", "phone"] as const;
export type Device = (typeof DEVICES)[number];
export type Area = keyof typeof SIZES;
export const AREAS = Object.keys(SIZES) as Area[];

export type Sizes = Readonly<Record<Area, Readonly<Record<Device, number>>>>;
/** What a person set: a size left out is the design's. */
export type ChosenSizes = Readonly<Record<string, Readonly<Record<string, number>>>>;

const allowed = (area: Area, value: unknown): value is number =>
	Number.isInteger(value) && (value as number) >= SIZES[area].min && (value as number) <= SIZES[area].max;

/** Every size: those chosen, the others as the design has them. */
export function sizesOf(chosen: ChosenSizes): Sizes {
	return Object.fromEntries(
		AREAS.map((area) => [
			area,
			Object.fromEntries(
				DEVICES.map((device) => {
					const value = chosen[area]?.[device];
					return [device, allowed(area, value) ? value : SIZES[area][device]];
				}),
			),
		]),
	) as Sizes;
}

/** `chosen` with `change` over it, holding only what differs from the design. */
export function resized(
	chosen: ChosenSizes,
	change: Partial<Record<Area, Partial<Record<Device, number>>>>,
): ChosenSizes {
	const now = sizesOf(chosen);
	return Object.fromEntries(
		AREAS.map((area) => {
			const next = { ...now[area], ...change[area] };
			return [area, Object.fromEntries(DEVICES.flatMap((d) => (next[d] === SIZES[area][d] ? [] : [[d, next[d]]])))];
		}),
	);
}
