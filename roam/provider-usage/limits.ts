// T3 Code's arithmetic (`packages/shared/src/usageLimits.ts`): what is used, and what even spending would have used.
import type { Account, Limit } from "./contract.ts";

const MINUTE = 60_000;

/** A limit with this much used or more is nearly gone. */
export const HIGH = 85;

export const usedOf = ({ usedPercent }: Limit) => Math.round(usedPercent);

/** What would be used now with even spending; `null` where the limit's period isn't known. */
export function evenUsedOf({ resetsAt, minutes }: Limit, now: number): number | null {
	if (resetsAt === null || minutes === null || minutes <= 0) return null;
	const left = (resetsAt - now) / (minutes * MINUTE);
	return Math.round((1 - Math.max(0, Math.min(1, left))) * 100);
}

export const mostUsedOf = ({ limits }: Account): Limit | undefined =>
	limits.reduce<Limit | undefined>(
		(most, limit) => (most === undefined || usedOf(limit) > usedOf(most) ? limit : most),
		undefined,
	);

/** The month that ends at `end`, in minutes: calendar months differ in length. */
export function monthBefore(end: number): number {
	const start = new Date(end);
	const day = start.getUTCDate();
	start.setUTCDate(1);
	start.setUTCMonth(start.getUTCMonth() - 1);
	const days = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0)).getUTCDate();
	start.setUTCDate(Math.min(day, days));
	return (end - start.getTime()) / MINUTE;
}
