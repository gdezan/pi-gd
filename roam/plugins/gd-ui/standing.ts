// Where a session stands in the sidebar: what it needs, and so its place in its project. No React, no Pi Roam objects.

import type { EpochMs, SelectionRow } from "@earendil-works/pi-roam/v1";
import type { SessionSummary } from "@earendil-works/pi-roam/v1/sessions";
import { markOf } from "@earendil-works/pi-roam/v1/web/sessions";
import type { PausedSession } from "../provider-usage/contract.web.ts";
import type { Snooze } from "./contract.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

/** What a session's row, in a list or below its place, says of it. */
export type Facts = Pick<SelectionRow, "touchedAt" | "attention" | "summary" | "marks">;

/** A question open in a session: its words, and when it was asked. */
export type Ask = { readonly text: string; readonly raisedAt: number };

/**
 * What of an armed usage-limit wait decides whether a stopped session needs you or resumes by itself. A blocked wait
 * needs you; any other resumes at its reset, soon or days away.
 */
export type LimitWait = Pick<PausedSession, "resetAt" | "longWait" | "blocked">;

/** `asks`, `failed`, `woke`: it waits for you. `waiting`: a limit stopped it and it resumes alone. */
export type Standing = "asks" | "failed" | "woke" | "unread" | "recent" | "working" | "waiting" | "quiet" | "snoozed";

export const RANK: Record<Standing, number> = {
	asks: 0,
	failed: 0,
	woke: 0,
	unread: 1,
	recent: 2,
	working: 3,
	waiting: 3,
	quiet: 4,
	snoozed: 5,
};

export const calls = (standing: Standing) => RANK[standing] === 0;

/** Whether a standing draws a sign on its row and on a folded project. */
export const hasSign = (standing: Standing) => standing !== "recent" && standing !== "quiet" && standing !== "snoozed";

/**
 * Only a question or a failure that needs you ends a snooze early: a run that finishes is what the person put off, and
 * so is a limit-stopped session that resumes by itself. A failure nobody did anything about for a day is quiet, or it
 * would ask for them forever; an armed wait stays visible until it resumes, however far off its reset is.
 */
export function standingOf(
	facts: Facts,
	ask: Ask | undefined,
	snooze: Snooze | undefined,
	now: number,
	limitWait?: LimitWait,
): Standing {
	const status = markOf(facts);
	const fresh = now - facts.touchedAt < DAY;
	const waiting = status === "failed" && limitWait !== undefined && !limitWait.blocked;
	if (snooze !== undefined && snooze.until > now) {
		const asked = ask !== undefined && ask.raisedAt > snooze.at;
		const failed = status === "failed" && !waiting && facts.touchedAt > snooze.at;
		if (!asked && !failed) return "snoozed";
	}
	if (ask !== undefined) return "asks";
	if (status === "failed" && limitWait !== undefined) return limitWait.blocked ? "failed" : "waiting";
	if (status === "failed" && fresh) return "failed";
	if (status === "working") return "working";
	if (snooze !== undefined && snooze.until <= now) return "woke";
	if (status === "unread") return "unread";
	return fresh ? "recent" : "quiet";
}

export type Preset = {
	readonly label: "inAnHour" | "inThreeHours" | "thisMorning" | "thisEvening" | "tomorrow" | "monday";
	readonly until: EpochMs;
};

/** When a snooze may end, soonest first, those already past left out and no time twice. */
export function presets(now: number): readonly Preset[] {
	const at = (days: number, hour: number) => {
		const date = new Date(now);
		date.setDate(date.getDate() + days);
		return date.setHours(hour, 0, 0, 0);
	};
	const toMonday = (8 - new Date(now).getDay()) % 7 || 7;
	const all = [
		{ label: "inAnHour", until: now + HOUR },
		{ label: "inThreeHours", until: now + 3 * HOUR },
		...(new Date(now).getHours() < 5 ? [{ label: "thisMorning", until: at(0, 9) } as const] : []),
		{ label: "thisEvening", until: at(0, 18) },
		{ label: "tomorrow", until: at(1, 9) },
		{ label: "monday", until: at(toMonday, 9) },
	] as const;
	return all
		.filter(({ until }, index) => until > now && all.findIndex((each) => each.until === until) === index)
		.map(({ label, until }) => ({ label, until: until as EpochMs }))
		.sort((a, b) => a.until - b.until);
}

/** When a snooze ends, as short as it can be told: a time today, a day and a time this week, else the date. */
export function whenOf(until: number, now: number, locale: string | undefined): string {
	const date = new Date(until);
	const time = date.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
	if (date.toDateString() === new Date(now).toDateString()) return time;
	if (until - now < 6 * DAY) return `${date.toLocaleDateString(locale, { weekday: "short" })} ${time}`;
	return date.toLocaleDateString(locale, { month: "short", day: "numeric" });
}

/** How many subagents of a session work now. */
export function subagentsAtWork({ summary }: Pick<Facts, "summary">): number {
	const { run, busy = 0 } = (summary ?? {}) as Partial<SessionSummary>;
	return busy - (run === "busy" ? 1 : 0);
}
