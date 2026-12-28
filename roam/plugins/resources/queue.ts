// The rules of the queue, on the list of reservations alone.
import type { EpochMs } from "@earendil-works/pi-roam/v1";
import { type Limits, type LimitsChange, type Reservation, type Resource, STARTING_LIMITS } from "./contract.ts";

const MINUTE = 60_000;

type Slot = Resource | "heavy";
type AllLimits = Readonly<Record<string, LimitsChange>>;

/**
 * `heavy` has one slot, for an Android build or a device session. Its own `run` queues, times and cleans up the build, so
 * only the session is reserved here; other builds take no slot of it.
 */
export const takesHeavy = (resources: readonly Resource[]) => resources.includes("emulator");

export const limitsOf = (limits: AllLimits, machine: string): Limits => ({ ...STARTING_LIMITS, ...limits[machine] });

function slotsOf({ resources, heavy, state, releasing }: Reservation): ReadonlySet<Slot> {
	if (state === "ended") return new Set(releasing ? ["heavy"] : []);
	return new Set(resources.map((each) => (heavy && each === "emulator" ? "heavy" : each)));
}

/**
 * The waiting reservations whose turn it is. One that has to wait keeps its place in every slot it asked for, so none
 * that came later can pass it there.
 */
export function nextOf(list: readonly Reservation[], limits: AllLimits): readonly Reservation[] {
	const taken = new Map<string, number>();
	const take = (each: Reservation) => {
		const max: Readonly<Record<Slot, number>> = { ...limitsOf(limits, each.machine), heavy: 1 };
		let fits = true;
		for (const slot of slotsOf(each)) {
			const key = `${each.machine} ${slot}`;
			const count = taken.get(key) ?? 0;
			if (count >= max[slot]) fits = false;
			taken.set(key, count + 1);
		}
		return fits;
	};
	for (const each of list) if (each.state !== "waiting") take(each);
	return list.filter((each) => each.state === "waiting" && take(each));
}

export const heldFrom = (now: number, each: Reservation): Reservation => ({
	...each,
	state: "held",
	heldAt: now as EpochMs,
	until: (now + each.minutes * MINUTE) as EpochMs,
});

/** How many stand before a waiting reservation for something it asked for, holders included. */
export function aheadOf(list: readonly Reservation[], mine: Reservation): number {
	const slots = slotsOf(mine);
	const at = list.indexOf(mine);
	return list.filter(
		(each, index) =>
			each !== mine &&
			each.machine === mine.machine &&
			each.state !== "ended" &&
			(each.state !== "waiting" || index < at) &&
			[...slotsOf(each)].some((slot) => slots.has(slot)),
	).length;
}
