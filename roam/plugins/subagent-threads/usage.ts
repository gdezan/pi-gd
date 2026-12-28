// Usage-limit waiting for subagents: helpers shared by the pill and the transcript line, and tested without a page.
import { type MessageData, NO_TIME } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { SubagentRow } from "@earendil-works/pi-roam/v1/sessions";
import type { UsageRecoverySnapshot } from "../provider-usage/contract.web.ts";
import type { Line } from "./contract.ts";

export type ArmedWait = UsageRecoverySnapshot["armed"][string];
/** What a subagent waits for: a reset, or, once its provider's limit has reset (`null`), a place among those at work. */
export type Wait = {
	readonly resetAt: number | null;
	readonly longWait?: boolean;
	/** What else holds it up, such as a queue for a machine or a machine out of reach: said in place of a reset. */
	readonly words?: MessageData;
};
export type State = "asks" | "failed" | "working" | "waiting" | "done";
export const ORDER: readonly State[] = ["asks", "failed", "working", "waiting", "done"];

export const armedKeyOf = (session: string, conversation: ConversationKey) => `${session}:${conversation}`;

export const waitingOf = (armed: ArmedWait | undefined): ArmedWait | undefined =>
	armed !== undefined && armed.blocked !== true ? armed : undefined;

/** A reset time as short as it can be told: a time today, else the day and time. */
export function resetTimeOf(at: number, locale: string | undefined, longWait = false): string {
	const date = new Date(at);
	const time = date.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
	if (!longWait && date.toDateString() === new Date().toDateString()) return time;
	return `${date.toLocaleDateString(locale, { weekday: "short" })} ${time}`;
}

export function stateOf(row: SubagentRow, line: Line | undefined, armed: ArmedWait | undefined, paused?: Wait): State {
	switch (row.run.kind) {
		case "failed":
			return paused !== undefined || waitingOf(armed) !== undefined ? "waiting" : "failed";
		case "stopped":
			return paused !== undefined ? "waiting" : "done";
		case "busy":
			return line?.state === "asks" ? "asks" : paused !== undefined ? "waiting" : "working";
		case "idle":
			// One that waits for its turn on a machine rests until a message wakes it.
			return paused !== undefined ? "waiting" : row.lastActivityAt === NO_TIME ? "working" : "done";
	}
}
