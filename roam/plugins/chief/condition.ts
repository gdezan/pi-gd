// Why a ticket's work goes on or doesn't: what the board says of it, over what holds up its thread.
import type { EpochMs } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { type Condition, NO_CONDITION, type SessionNow, wholeOf } from "../orchestrate/condition.ts";
import { holdersOf } from "./claims.ts";
import type { Board, Rules, Ticket } from "./contract.ts";
import { awaitedBy } from "./failures.ts";
import { blockersOf, deployBefore, isAtWork, isHeld } from "./queue.ts";
import { cooldownOf } from "./rules.ts";
import { awaitsMergeCheck, isBlocked, isStalled, openQuestions, waitsForYou } from "./standing.ts";
import type { Thread } from "./thread.ts";

export type Known = {
	readonly now: number;
	/** `undefined` until they are read. */
	readonly rules: Rules | undefined;
	/** When the usage limit of a provider resets. */
	readonly providers: Readonly<Record<string, EpochMs>>;
	readonly providerNames: Readonly<Record<string, string>>;
	/** Its thread as it was last read; `undefined` while it can't be. */
	readonly thread: Thread | undefined;
	readonly session: SessionNow | null | undefined;
	/** Its thread goes on by itself when a usage limit resets. */
	readonly limited: boolean;
};

/** Whether a thread rests, all that could explain it was read, and nothing does. Only then may it be reminded. */
export const isUnexplained = (condition: Condition | undefined): boolean =>
	condition?.kind === "stalled" || (condition?.kind === "unknown" && condition.of === "report");

/** `undefined` for a closed ticket. */
export function conditionOf(board: Board, ticket: Ticket, known: Known): Condition | undefined {
	const outage = offline(board, ticket);
	switch (ticket.workState) {
		case "resolved":
		case "cancelled":
			return undefined;
		case "queued":
			return queued(board, ticket, known);
		case "launching":
			return outage ?? deployFirst(board, ticket) ?? { kind: "active" };
		case "shipping":
			return outage ?? { kind: "active" };
		case "needs_you":
			return { kind: "waiting", on: openQuestions(ticket)[0]?.waitsFor ?? "person" };
		case "failed":
			return { kind: "waiting", on: "person" };
		case "ready":
			if (awaitsMergeCheck(ticket)) return outage ?? { kind: "active" };
			if (waitsForYou(ticket)) return { kind: "waiting", on: "person" };
			return (isBlocked(ticket) ? outage : undefined) ?? { kind: "waiting", on: "chief" };
		case "working":
			return working(board, ticket, known, outage);
	}
}

/** What the board keeps of the machine that the ticket's next step needs, while that is out. */
function offline({ outages = {} }: Board, { id }: Ticket): Condition | undefined {
	const [machine, outage] = Object.entries(outages).find(([, { waiting }]) => waiting.includes(id)) ?? [];
	if (outage === undefined) return undefined;
	return { kind: "offline", machine: { id: machine as MachineId, name: outage.name } };
}

function cooling(ticket: Ticket, { now, rules, providers, providerNames }: Known): Condition | undefined {
	const cooldown = rules && cooldownOf(ticket, rules, providers, now);
	if (cooldown === undefined) return undefined;
	const { provider, until } = cooldown;
	return { kind: "waiting", on: "provider", name: providerNames[provider] ?? provider, until };
}

function queued(board: Board, ticket: Ticket, known: Known): Condition {
	const blockers = blockersOf(board, ticket);
	if (blockers.length > 0)
		return {
			kind: "waiting",
			on: "tickets",
			tickets: blockers.map((id) => ({ id, title: board.tasks[id]?.title ?? id })),
			cancelled: blockers.some((id) => board.tasks[id]?.workState === "cancelled"),
		};
	const first = deployFirst(board, ticket);
	if (first !== undefined) return first;
	if (isHeld(ticket) || known.rules?.start === "hand") return { kind: "waiting", on: "start" };
	return cooling(ticket, known) ?? offline(board, ticket) ?? { kind: "queued" };
}

/** The deployment that has to be over before this one starts. */
function deployFirst(board: Board, ticket: Ticket): Condition | undefined {
	const before = deployBefore(board, ticket);
	if (before === undefined) return undefined;
	const { target, other } = before;
	if (other === undefined) return { kind: "waiting", on: "target", name: target };
	return { kind: "waiting", on: "tickets", tickets: [{ id: other.id, title: other.title }], cancelled: false };
}

/**
 * Its thread did what it could. It rests until its turn to change what it claimed, and then as a queued ticket does, or
 * until another ticket repaired a failure that both hit.
 */
function parked(board: Board, ticket: Ticket, thread: Thread, known: Known): Condition | undefined {
	const isIdle = thread.execution === "idle";
	const repairer = isIdle ? board.tasks[awaitedBy(board, ticket)?.owner ?? ""] : undefined;
	const holders = isIdle ? holdersOf(board, ticket) : [];
	const before = [...new Set(repairer === undefined ? holders : [...holders, repairer])];
	if (before.length > 0)
		return {
			kind: "waiting",
			on: "tickets",
			tickets: before.map(({ id, title }) => ({ id, title })),
			cancelled: false,
		};
	if (ticket.resumes === undefined || isAtWork(thread)) return undefined;
	return cooling(ticket, known) ?? { kind: "queued" };
}

function working(board: Board, ticket: Ticket, known: Known, outage: Condition | undefined): Condition {
	const { thread, session, limited } = known;
	if (thread?.execution === "archived") return { kind: "stalled", why: "archived" };
	if (thread?.asks) return { kind: "waiting", on: "person" };
	if (outage !== undefined) return outage;
	if (thread === undefined) return NO_CONDITION;
	const held = session == null ? NO_CONDITION : wholeOf(session);
	if (held !== undefined && held.kind !== "unknown") return held;
	const rests = parked(board, ticket, thread, known);
	if (rests !== undefined) return rests;
	if (session == null) return NO_CONDITION;
	switch (thread.execution) {
		case "failed":
			// One of the two that read the usage limits knows of a reset, and the other does not yet.
			return limited ? { kind: "unknown", of: "limits" } : { kind: "stalled", why: "failed" };
		case "stopped":
			return { kind: "stalled", why: "stopped" };
		case "busy":
		case "subagents_working":
			return { kind: "active" };
		case "idle":
			// Only an unanswered reminder tells a stall from a pause.
			return isStalled(ticket) ? { kind: "stalled", why: "silent" } : { kind: "unknown", of: "report" };
	}
}

/** Whether it says what holds work up, in place of what its thread did last. A question or a review says so itself. */
export const isHeldUp = (condition: Condition): boolean =>
	condition.kind !== "active" &&
	!(
		condition.kind === "waiting" &&
		condition.on !== "provider" &&
		condition.on !== "tickets" &&
		condition.on !== "target"
	);

/**
 * What a thread does now beside its condition: nothing where that says what holds it up, or the two could disagree. The
 * words of a failure say more than that it stalled.
 */
export const lineBeside = (line: string | undefined, condition: Condition | undefined): string | undefined =>
	condition !== undefined && condition.kind !== "stalled" && isHeldUp(condition) ? undefined : line;

/** What a thread does now, as its ticket's readers see it. */
export type Activity = Pick<Ticket, "activityLine" | "subagentCount">;

/** The board as its readers see it: each ticket with its condition, by its id, and with what its thread, by session, does now. */
export const withLive = (
	board: Board,
	conditions: Readonly<Record<string, Condition>>,
	activities: Readonly<Record<string, Activity>>,
): Board => ({
	...board,
	tasks: Object.fromEntries(
		Object.entries(board.tasks).map(([id, ticket]) => {
			const condition = conditions[id];
			const { activityLine, ...activity } = activities[ticket.childSession ?? ""] ?? {};
			const line = lineBeside(activityLine, condition);
			return [
				id,
				{
					...ticket,
					...activity,
					...(condition === undefined ? {} : { condition }),
					...(line === undefined ? {} : { activityLine: line }),
				},
			];
		}),
	),
});
